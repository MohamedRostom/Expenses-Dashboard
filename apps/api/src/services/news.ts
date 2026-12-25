import { groupByTopic, pickStories, type NewsItem } from '@desk/core';
import {
  MAX_NEWS_PER_TOPIC,
  NEWS_TOPICS,
  type NewsResponseT,
  type NewsTopicId,
} from '@desk/contracts';
import { SourcePaused, type NewsSource } from '@desk/connectors/guardian';
import type { Clock } from '../app.js';
import type { Logger } from '../adapters/logger.js';

const STALE_MS = 60 * 60_000;
/** The Guardian allows 24 hours; dropped well before that. */
const DROP_MS = 20 * 60 * 60_000;
const RETRY_MS = 15 * 60_000;
/** The Guardian's allowance is per day, so no wait it asks for needs to be longer. */
const MAX_WAIT_MS = 24 * 60 * 60_000;
const ALL_SECTIONS = NEWS_TOPICS.flatMap((t) => t.sections);

export interface NewsService {
  /** `refresh`, when set, is for the caller to run once its response is on the way. */
  read(
    chosen: readonly NewsTopicId[],
    perTopic: number,
  ): Promise<{ body: NewsResponseT; refresh: (() => Promise<void>) | null }>;
}

/** Keeps the newest stories in process memory, shared by everyone, never in the database.
 * Build it once per process: a new one starts empty and spends a call. */
export function createNewsService(deps: {
  source: NewsSource;
  clock: Clock;
  logger: Logger;
  /** False on Workers, where one request can't await another request's fetch.
   * ponytail: people arriving together there each spend a call; add a claim if it nears 500 a day. */
  shareInFlight?: boolean | undefined;
}): NewsService {
  const { source, clock, logger, shareInFlight = true } = deps;
  /** `ages`: when each topic's oldest stories were fetched; a topic can carry some over a refresh. */
  let held: {
    grouped: Map<string, NewsItem[]>;
    ages: Map<string, number>;
    fetchedAt: number;
  } | null = null;
  let failure: { retryAt: number; cause: NonNullable<NewsResponseT['cause']> } | null = null;
  let inFlight: Promise<void> | null = null;

  const now = () => clock.now().getTime();
  /** Forgets every topic fetched at `upTo` or before. */
  const drop = (upTo: number) => {
    if (!held) return;
    for (const [id, age] of held.ages)
      if (age <= upTo) {
        held.ages.delete(id);
        held.grouped.delete(id);
      }
    if (held.ages.size === 0) held = null;
  };
  // Checked on every read as well as by the timer, which may not survive on Workers.
  const current = () => {
    drop(now() - DROP_MS);
    return held;
  };
  const due = () => {
    if (failure && now() < failure.retryAt) return false;
    const c = current();
    return !c || now() - c.fetchedAt >= STALE_MS;
  };

  function logFailure(e: unknown) {
    const error = e instanceof Error ? e : new Error(String(e));
    // The connector's messages are its own and never hold the key.
    logger.log({
      requestId: '',
      hashedUserId: null,
      route: 'news: guardian',
      status: 502,
      durationMs: 0,
      error: error.name,
      message: error.message,
    });
  }

  async function load(): Promise<void> {
    let items: NewsItem[];
    try {
      items = await source.latest(ALL_SECTIONS, 200);
    } catch (e) {
      logFailure(e);
      // On Workers another request's call may have just succeeded: nothing to warn about then.
      if (held && now() - held.fetchedAt < STALE_MS) return;
      const paused = e instanceof SourcePaused;
      const wait = paused ? Math.max(RETRY_MS, Math.min(e.retryAfterMs, MAX_WAIT_MS)) : RETRY_MS;
      failure = {
        retryAt: now() + wait,
        cause: paused ? 'source_limit_reached' : 'source_unreachable',
      };
      return;
    }
    const fetchedAt = now();
    const grouped = groupByTopic(items, NEWS_TOPICS);
    const ages = new Map<string, number>(NEWS_TOPICS.map((t) => [t.id, fetchedAt]));

    // One after another, unpaced: a pause would hold up a visitor waiting on an empty memory. Stops at the
    // first failure, so they never sit through several timeouts. From there on, a thin topic keeps its
    // earlier stories behind the new ones, at their own age, so they still go after 20 hours.
    let stopped = false;
    for (const topic of NEWS_TOPICS) {
      const fresh = grouped.get(topic.id)!;
      if (fresh.length >= MAX_NEWS_PER_TOPIC) continue;
      if (!stopped)
        try {
          const more = groupByTopic(await source.latest(topic.sections, 10), [topic]).get(
            topic.id,
          )!;
          if (more.length > fresh.length) grouped.set(topic.id, more);
          continue;
        } catch (e) {
          logFailure(e);
          stopped = true;
        }
      const earlier = current();
      const known = new Set(fresh.map((s) => s.id));
      const kept = (earlier?.grouped.get(topic.id) ?? [])
        .filter((s) => !known.has(s.id))
        .slice(0, MAX_NEWS_PER_TOPIC - fresh.length);
      if (!kept.length) continue;
      grouped.set(topic.id, [...fresh, ...kept]);
      ages.set(topic.id, Math.min(fetchedAt, earlier!.ages.get(topic.id)!));
    }

    // Held only now, so a reader during the top-ups keeps the old full lists.
    // ponytail: on Workers, concurrent loads can overwrite each other; the next refresh corrects it.
    held = { grouped, ages, fetchedAt };
    failure = null;
    // One timer per load, never cleared: a later load may still carry this one's stories.
    const dropTimer = setTimeout(() => drop(fetchedAt), DROP_MS);
    // Workers' setTimeout returns a number, which has no unref.
    (dropTimer as { unref?: () => void }).unref?.();
  }

  async function refresh(): Promise<void> {
    // Asked again when it runs, not only when it was handed out: someone may have just done it.
    if (inFlight) return inFlight;
    if (!due()) return;
    if (!shareInFlight) return load();
    inFlight = load().finally(() => (inFlight = null));
    return inFlight;
  }

  return {
    async read(chosen, perTopic) {
      if (chosen.length === 0)
        return { body: { topics: [], refreshing: false, cause: null }, refresh: null };
      if (!current()) await refresh();
      const c = current();
      const refreshing = c !== null && due();
      return {
        body: {
          topics:
            c &&
            pickStories(c.grouped, chosen, perTopic).map((t) => ({
              id: t.id as NewsTopicId,
              stories: t.stories.map(({ headline, byline, url, publishedAt, summary }) => ({
                headline,
                byline,
                url,
                publishedAt,
                summary,
              })),
            })),
          refreshing,
          cause: failure?.cause ?? null,
        },
        refresh: refreshing ? refresh : null,
      };
    },
  };
}
