/** Reading the news for as long as a component shows it: the News tab and the Top headlines widget. */
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { NewsResponseT } from '@desk/contracts';
import { getNews } from '../api/news.js';
import { toPanelErrorKind, type PanelErrorKind } from '../utils/errors.js';
import { onEachMinute } from '../utils/minute-tick.js';

/** The server refreshes stale stories after it answers; one later read picks them up. */
const REREAD_MS = 10_000;
/** A page left open asks again once its last read is this old. */
const HOURLY_MS = 60 * 60_000;
/** The server serves stories up to 20 hours old and the Guardian allows 24, so a page that can't
 * read again drops them after 4. */
const KEEP_MS = 4 * 60 * 60_000;

type Cause = NonNullable<NewsResponseT['cause']>;
export const STALE_COPY: Record<Cause, string> = {
  source_unreachable: "The Guardian can't be reached. Showing earlier stories.",
  source_limit_reached: 'The news limit is reached for now. Showing earlier stories.',
};
const NOTHING_COPY: Record<Cause, { title: string; description: string }> = {
  source_unreachable: {
    title: "The Guardian can't be reached",
    description: 'Try again in about 15 minutes.',
  },
  source_limit_reached: {
    title: 'The news limit is reached',
    description: 'Desk has used its allowance for now. Try again later.',
  },
};

export function useNews() {
  const news = ref<NewsResponseT | null>(null);
  const failed = ref<PanelErrorKind | null>(null);
  const loading = ref(true);
  /** When the stories on the page were read; their ages count from here. */
  const readAt = ref(new Date());
  let askedAt = 0;
  let reading = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopTick: (() => void) | undefined;
  let left = false;

  const topics = computed(() => news.value?.topics ?? []);
  const error = computed(() => {
    if (failed.value) return { code: failed.value };
    if (news.value && news.value.topics === null)
      return NOTHING_COPY[news.value.cause ?? 'source_unreachable'];
    return null;
  });

  const expired = () => Date.now() - readAt.value.getTime() >= KEEP_MS;
  function drop(code: PanelErrorKind) {
    news.value = null;
    failed.value = code;
  }

  async function read() {
    askedAt = Date.now();
    reading = true;
    try {
      const fresh = await getNews();
      if (left) return;
      news.value = fresh;
      failed.value = null;
      readAt.value = new Date();
    } finally {
      reading = false;
    }
  }

  /** Reads, then once more in 10 seconds when the server says it is refreshing. */
  async function readAndFollowUp() {
    clearTimeout(timer);
    await read();
    if (news.value?.refreshing && !left)
      timer = setTimeout(() => void read().catch(() => {}), REREAD_MS); // a failed re-read keeps the stories
  }

  async function load() {
    loading.value = true;
    failed.value = null;
    try {
      await readAndFollowUp();
    } catch (err) {
      failed.value = toPanelErrorKind(err);
    } finally {
      loading.value = false;
    }
  }

  /** Reads again without a skeleton; a failure keeps the stories until they are too old. */
  async function reread() {
    try {
      await readAndFollowUp();
    } catch (err) {
      if (!left && expired()) drop(toPanelErrorKind(err));
    }
  }

  /** Someone came back to a page left open: newer stories and right ages. */
  function onVisibility() {
    if (document.visibilityState === 'visible' && !loading.value) void reread();
  }

  /** The page that stays open: drop what is too old, then ask again once an hour. */
  function onMinute() {
    if (loading.value) return;
    // Coming back from a hidden tab ticks right after `onVisibility` has asked: wait for that answer.
    const justAsked = reading && Date.now() - askedAt < 60_000;
    if (news.value?.topics?.length && expired() && !justAsked)
      drop(navigator.onLine === false ? 'offline' : 'server_error');
    if (!reading && Date.now() - askedAt >= HOURLY_MS) void reread();
  }

  onMounted(() => {
    // Before the tick's own listener, so that a return asks first and the tick sees it.
    document.addEventListener('visibilitychange', onVisibility);
    stopTick = onEachMinute(onMinute);
    void load();
  });
  onUnmounted(() => {
    left = true;
    document.removeEventListener('visibilitychange', onVisibility);
    stopTick?.();
    clearTimeout(timer);
  });

  return { news, failed, loading, readAt, topics, error, load };
}
