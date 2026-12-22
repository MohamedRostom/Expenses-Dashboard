// T080: Notion OAuth + sync service (research.md R8). Public OAuth (authorization-code, no
// PKCE — Notion's documented flow), token exchange with a Basic auth header, token encrypted
// at rest via SecretBox. Sync applies packages/core/src/sync/diff.ts against a NotionClient
// (or FakeNotion in tests/mocks — both share the same shape).
import { and, eq, ne } from 'drizzle-orm';
import {
  notionConnections,
  expenses as expensesTable,
  expenseVersions,
  categories as categoriesTable,
  users as usersTable,
  type Db,
} from '@desk/db';
import {
  NotionClient,
  NotionAuthError,
  NotionApiError,
  NotionLayoutError,
  classifyLayout,
} from '@desk/connectors/notion';
import type { NotionPageResult } from '@desk/connectors/notion';
import {
  diff,
  toNotionProperties,
  fromNotionProperties,
  type LocalRow,
  type NotionPage,
} from '@desk/core';
import type { SecretBox } from '../adapters/secret-box.js';
import type { ExpensesService } from './expenses.js';
import { ApiError } from '../lib/api-error.js';
import { hashUserId, logger as defaultLogger, type Logger } from '../adapters/logger.js';

/** A disconnected row keeps its database and page links; only syncing and the secrets go. */
export const disconnectedValues = (now: Date) => ({
  status: 'disconnected',
  accessTokenEnc: new Uint8Array(),
  refreshTokenEnc: null,
  updatedAt: now,
});

/** For status writes that may land after a disconnect: they must not undo it. */
const stillLinked = (userId: string) =>
  and(eq(notionConnections.userId, userId), ne(notionConnections.status, 'disconnected'));

export type NotionConfig = {
  clientId: string;
  clientSecret: string;
  appOrigin: string;
  /** Overridable for mocks/tests; defaults to the real Notion API inside NotionClient. */
  apiBase?: string | undefined;
  /** Browser-reachable base for the authorize redirect (compose/e2e: the mock isn't reachable
   * from the browser at apiBase). Unset means the real Notion authorize URL. */
  authorizeBrowserBase?: string | undefined;
  /** Overridable fetch (mocks/tests route it at an in-process Hono fake instead of a real
   * network call — see infra/mocks/src/notion-fake-routes.ts). Defaults to global fetch. */
  fetchImpl?: typeof fetch | undefined;
};

export type Clock = { now(): Date };

const AUTHORIZE_URL = 'https://api.notion.com/v1/oauth/authorize';
const TOKEN_URL = 'https://api.notion.com/v1/oauth/token';

/** A failed code exchange; `notionError` is Notion's own error string (never free text). */
export class NotionOAuthError extends Error {
  constructor(public readonly notionError: string) {
    super('Notion token exchange failed');
    this.name = 'NotionOAuthError';
  }
}

/** Only Notion's error code ever reaches a log line: no messages, bodies or tokens. */
function notionErrorCode(err: unknown): string {
  if (err instanceof NotionOAuthError) return err.notionError;
  if (err instanceof NotionAuthError) return 'unauthorized';
  if (err instanceof NotionApiError) return `http_${err.status}`;
  return 'network_error';
}

const ADDED_VIA_TO_NOTION: Record<string, string> = {
  dashboard: 'Dashboard',
  notion: 'Notion',
  phone: 'Phone',
  import: 'Dashboard', // no "Import" option in KNOWN_LAYOUT — closest fit
};

export function createNotionService(
  db: Db,
  secretBox: SecretBox,
  config: NotionConfig,
  expensesService: ExpensesService,
  clock: Clock,
  /** C1: enqueues the recurring `notion.sync` job the first time a table is connected — without
   * this nothing ever schedules the 5-minute cron sync (only the debounced write trigger ran). */
  enqueue?: (name: string, payload: unknown, opts?: { userId?: string }) => Promise<string>,
  /** Spec 005 R10: failure events go through the app's Logger. */
  logger: Logger = defaultLogger,
) {
  /** One structured line per failed exchange, renewal, revoke or refused access (FR-001.12). */
  async function logFailure(
    event: 'notion.oauth' | 'notion.sync' | 'notion.databases',
    outcome: string,
    userId: string | null,
    cause: unknown,
    extra?: Record<string, unknown>,
  ): Promise<void> {
    const notionError = typeof cause === 'string' ? cause : notionErrorCode(cause);
    logger.log({
      requestId: '',
      hashedUserId: userId ? await hashUserId(userId) : null,
      route: event,
      status: 0,
      durationMs: 0,
      event,
      outcome,
      notionError,
      ...extra,
    });
  }

  /** `<ErrorName>` plus `:<SQLSTATE>` when the error (or its cause) carries a 5-character code.
   * Never the message, which can hold SQL and ids. */
  function errorKind(err: unknown): string {
    if (!(err instanceof Error)) return 'unknown';
    const code = [
      (err as { code?: unknown }).code,
      (err.cause as { code?: unknown } | undefined)?.code,
    ].find((c): c is string => typeof c === 'string' && c.length === 5);
    return code ? `${err.name}:${code}` : err.name;
  }

  // ponytail: both debounce maps below are in-memory per-process — fine for Stage 1's single
  // Fly container; a Workers deployment (Stage 2) would need these moved to a DB-backed
  // "last requested at" column, since timers don't survive across isolates.
  const lastSyncRequestAt = new Map<string, number>();
  const DEBOUNCE_MS = 10_000;
  /** The cursor trails the pass start by this much (BUG-009). */
  const CURSOR_OVERLAP_MS = 2 * 60_000;
  const pendingWriteTriggers = new Map<string, ReturnType<typeof setTimeout>>();

  /** T080 R8: called from an expense-write route (fire-and-forget) to debounce-in a sync
   * ~10s after the last write, instead of waiting for the 5-minute cron. No-op if the user
   * has no connected Notion connection — checked lazily when the timer fires, not here, to
   * keep the write path itself synchronous and cheap. */
  function triggerSyncSoon(userId: string): void {
    const existing = pendingWriteTriggers.get(userId);
    if (existing) clearTimeout(existing);
    pendingWriteTriggers.set(
      userId,
      setTimeout(() => {
        pendingWriteTriggers.delete(userId);
        getConnection(userId)
          .then((conn) => (conn?.status === 'connected' ? syncNow(userId) : undefined))
          .catch(() => {
            // best-effort: the 5-minute cron will pick up anything this misses.
          });
      }, DEBOUNCE_MS),
    );
  }

  function client(accessToken: string): NotionClient {
    return new NotionClient(accessToken, config.fetchImpl, config.apiBase, {
      clientId: config.clientId,
      clientSecret: config.clientSecret,
    });
  }

  async function getConnection(userId: string) {
    const [row] = await db
      .select()
      .from(notionConnections)
      .where(eq(notionConnections.userId, userId))
      .limit(1);
    return row ?? null;
  }

  function authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL(
      config.authorizeBrowserBase
        ? `${config.authorizeBrowserBase}/oauth/authorize`
        : AUTHORIZE_URL,
    );
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('owner', 'user');
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    return url.toString();
  }

  /** Exchanges an authorization code for a token, per Notion's documented flow: Basic auth
   * header of client_id:client_secret, no PKCE. */
  async function exchangeCode(
    code: string,
    redirectUri: string,
  ): Promise<{
    access_token: string;
    refresh_token?: string | undefined;
    workspace_id: string;
    workspace_name: string;
    bot_id: string;
  }> {
    const basic = btoa(`${config.clientId}:${config.clientSecret}`);
    const fetchImpl = config.fetchImpl ?? fetch;
    const res = await fetchImpl(config.apiBase ? `${config.apiBase}/oauth/token` : TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
      const errCode = [body.error, body.code].find(
        (v) => typeof v === 'string' && /^[\w.-]{1,64}$/.test(v),
      );
      throw new NotionOAuthError((errCode as string | undefined) ?? `http_${res.status}`);
    }
    return (await res.json()) as {
      access_token: string;
      refresh_token?: string | undefined;
      workspace_id: string;
      workspace_name: string;
      bot_id: string;
    };
  }

  /** Stores the connection (upsert — one per user, per data-model.md). New connections default
   * to direction 'both' and no database until the user picks/creates one via setConnection. */
  async function connect(
    userId: string,
    token: {
      access_token: string;
      refresh_token?: string | undefined;
      workspace_id: string;
      workspace_name: string;
      bot_id: string;
    },
  ): Promise<void> {
    const enc = await secretBox.seal(token.access_token);
    const refreshEnc = token.refresh_token
      ? new TextEncoder().encode(await secretBox.seal(token.refresh_token))
      : null;
    const existing = await getConnection(userId);
    if (existing) {
      await db
        .update(notionConnections)
        .set({
          workspaceId: token.workspace_id,
          workspaceName: token.workspace_name,
          botId: token.bot_id,
          accessTokenEnc: new TextEncoder().encode(enc),
          // A response without a refresh token must not wipe a working one.
          refreshTokenEnc: refreshEnc ?? existing.refreshTokenEnc,
          // A different workspace means the old database/data source/cursor point at nothing.
          ...(existing.workspaceId !== token.workspace_id && {
            databaseId: null,
            dataSourceId: null,
            cursor: null,
          }),
          status: 'connected',
          lastError: null,
          updatedAt: clock.now(),
        })
        .where(eq(notionConnections.userId, userId));
      if (existing.workspaceId !== token.workspace_id) {
        // The old workspace's page ids mean nothing in the new one (as in setConnection).
        await db
          .update(expensesTable)
          .set({ notionPageId: null, notionLastEditedAt: null })
          .where(eq(expensesTable.userId, userId));
      }
      // The sync job stops at reconnect_needed/disconnected; restart it when the same table
      // stays connected (a new workspace waits for setConnection's first-connection enqueue).
      const loopStopped =
        existing.status === 'reconnect_needed' || existing.status === 'disconnected';
      if (
        loopStopped &&
        existing.workspaceId === token.workspace_id &&
        existing.databaseId &&
        enqueue
      ) {
        await enqueue('notion.sync', { userId }, { userId });
      }
    } else {
      await db.insert(notionConnections).values({
        userId,
        workspaceId: token.workspace_id,
        workspaceName: token.workspace_name,
        botId: token.bot_id,
        accessTokenEnc: new TextEncoder().encode(enc),
        refreshTokenEnc: refreshEnc,
        direction: 'both',
        status: 'connected',
      });
    }
  }

  /** True when the integration can see at least one page (post-connect "nothing shared" check). */
  function hasSharedContent(accessToken: string): Promise<boolean> {
    return client(accessToken).hasSharedContent();
  }

  async function requireConnection(userId: string) {
    const conn = await getConnection(userId);
    if (!conn) throw new ApiError('not_found', 'No Notion connection', 404);
    return conn;
  }

  const openToken = (b: Uint8Array) => secretBox.open(new TextDecoder().decode(b));

  type CallEvent = 'notion.sync' | 'notion.databases';

  async function markReconnectNeeded(
    userId: string,
    err: unknown,
    event: CallEvent,
  ): Promise<void> {
    await db
      .update(notionConnections)
      .set({
        status: 'reconnect_needed',
        lastError: 'Notion no longer accepts this connection',
        lastSyncAt: clock.now(),
      })
      .where(stillLinked(userId));
    await logFailure(event, 'access_refused', userId, err);
  }

  /** Runs `fn` with the stored token. On a 401 it renews once (storing both new tokens, guarded
   * so a concurrent renewal wins cleanly) and retries `fn` once; a refused renewal or a legacy
   * row with no refresh token ends in reconnect_needed. Other errors pass through untouched. */
  async function withFreshToken<T>(
    userId: string,
    event: CallEvent,
    fn: (notion: NotionClient) => Promise<T>,
  ): Promise<T> {
    const conn = await requireConnection(userId);
    try {
      return await fn(client(await openToken(conn.accessTokenEnc)));
    } catch (err) {
      if (!(err instanceof NotionAuthError)) throw err;
      if (!conn.refreshTokenEnc?.length) {
        await markReconnectNeeded(userId, err, event);
        throw err;
      }
      let access: string;
      try {
        const next = await client(await openToken(conn.accessTokenEnc)).refreshToken(
          await openToken(conn.refreshTokenEnc),
        );
        const stored = await db
          .update(notionConnections)
          .set({
            accessTokenEnc: new TextEncoder().encode(await secretBox.seal(next.access_token)),
            refreshTokenEnc: new TextEncoder().encode(await secretBox.seal(next.refresh_token)),
            updatedAt: clock.now(),
          })
          .where(
            and(
              eq(notionConnections.userId, userId),
              eq(notionConnections.refreshTokenEnc, conn.refreshTokenEnc),
            ),
          )
          .returning({ id: notionConnections.userId });
        // Zero rows: another process renewed first; use what it stored.
        access =
          stored.length > 0
            ? next.access_token
            : await openToken((await requireConnection(userId)).accessTokenEnc);
      } catch (renewErr) {
        await logFailure('notion.oauth', 'refresh_failed', userId, renewErr);
        if (!(renewErr instanceof NotionAuthError)) throw renewErr;
        // A refusal may just mean another process already spent this refresh token.
        const cur = await requireConnection(userId);
        const raced =
          cur.refreshTokenEnc && Buffer.compare(cur.refreshTokenEnc, conn.refreshTokenEnc) !== 0;
        if (!raced) {
          await markReconnectNeeded(userId, renewErr, event);
          throw renewErr;
        }
        access = await openToken(cur.accessTokenEnc);
      }
      try {
        return await fn(client(access));
      } catch (retryErr) {
        if (retryErr instanceof NotionAuthError) await markReconnectNeeded(userId, retryErr, event);
        throw retryErr;
      }
    }
  }

  /** Database calls the user makes from Settings. A connection Notion no longer accepts is a 409
   * conflict (as in routes/connections.ts), so the UI can show its reconnect state; withFreshToken
   * has already logged that case. Every other failure is logged once here with Notion's code. */
  async function databaseCall<T>(userId: string, fn: (n: NotionClient) => Promise<T>) {
    try {
      return await withFreshToken(userId, 'notion.databases', fn);
    } catch (err) {
      if (err instanceof ApiError) throw err; // e.g. no connection: 404 from requireConnection
      if (err instanceof NotionAuthError) {
        throw new ApiError('conflict', 'Notion needs to be reconnected', 409);
      }
      if (err instanceof NotionLayoutError) {
        await logFailure('notion.databases', 'layout_refused', userId, err);
        throw new ApiError('validation_failed', 'That table cannot be used for expenses', 422, {
          reason: 'layout',
        });
      }
      await logFailure('notion.databases', 'failed', userId, err);
      if (err instanceof NotionApiError && err.status === 403) {
        throw new ApiError('scope_denied', 'Notion did not share that table', 403);
      }
      if (err instanceof NotionApiError && err.status === 404) {
        throw new ApiError('not_found', 'That table is no longer in Notion', 404);
      }
      // Any other 4xx (not rate limiting) means Notion refused what we sent; 429 and 5xx are outages.
      if (
        err instanceof NotionApiError &&
        err.status >= 400 &&
        err.status < 500 &&
        err.status !== 429
      ) {
        throw new ApiError('validation_failed', 'Notion refused the change', 422, {
          reason: 'notion_rejected',
        });
      }
      throw new ApiError('source_unreachable', 'Notion is unavailable', 503);
    }
  }

  const MATCH_ORDER = { ready: 0, fixable: 1, none: 2 };

  async function listDatabases(userId: string) {
    const { databases: dbs, truncated } = await databaseCall(userId, (n) => n.searchDatabases());
    const databases = dbs
      .map((d) => ({
        databaseId: d.databaseId,
        dataSourceId: d.dataSourceId,
        title: d.title,
        ...classifyLayout(d.properties),
      }))
      .sort(
        (a, b) => MATCH_ORDER[a.match] - MATCH_ORDER[b.match] || a.title.localeCompare(b.title),
      );
    return { databases, truncated };
  }

  /** Creates the "Expenses" table in the workspace and links it (first link starts the sync).
   * The new table already has the right layout, so there is no ensureLayout. If storing the link
   * fails the table exists in Notion unlinked: log it once (no ids) and let the request fail. */
  async function createDatabase(userId: string, direction: 'to_notion' | 'from_notion' | 'both') {
    const conn = await requireConnection(userId);
    const created = await databaseCall(userId, (n) => n.createDatabase('Expenses'));
    try {
      await storeConnection(userId, conn, {
        databaseId: created.id,
        dataSourceId: created.dataSourceId,
        direction,
      });
    } catch (err) {
      await logFailure('notion.databases', 'create_unlinked', userId, err, {
        errorKind: errorKind(err),
      });
      throw err;
    }
  }

  /** PUT /notion/connection: fixes (or refuses) the table's layout, then stores the link.
   * Reconnecting to the same table (same data source) resumes links; a different one clears the
   * cursor (full reconcile) and every existing notion_page_id (they no longer point at pages in
   * the new table). */
  async function setConnection(
    userId: string,
    input: {
      databaseId: string;
      dataSourceId: string;
      direction: 'to_notion' | 'from_notion' | 'both';
    },
  ) {
    const conn = await requireConnection(userId);
    // Fix the table's layout (or refuse it) before anything is stored or scheduled.
    await databaseCall(userId, (n) => n.ensureLayout(input.dataSourceId));
    await storeConnection(userId, conn, input);
  }

  /** Stores the link, clears page ids when the data source changed, and starts the sync loop on
   * the first connection. */
  async function storeConnection(
    userId: string,
    conn: NonNullable<Awaited<ReturnType<typeof getConnection>>>,
    input: {
      databaseId: string;
      dataSourceId: string;
      direction: 'to_notion' | 'from_notion' | 'both';
    },
  ) {
    const changingDatabase = conn.dataSourceId !== null && conn.dataSourceId !== input.dataSourceId;
    const isFirstConnection = conn.databaseId === null;

    await db
      .update(notionConnections)
      .set({
        databaseId: input.databaseId,
        dataSourceId: input.dataSourceId,
        direction: input.direction,
        cursor: changingDatabase ? null : conn.cursor,
        status: 'connected',
        lastError: null,
        updatedAt: clock.now(),
      })
      .where(stillLinked(userId));

    if (changingDatabase) {
      // The previous database's page ids no longer correspond to anything in the new one.
      await db
        .update(expensesTable)
        .set({ notionPageId: null, notionLastEditedAt: null })
        .where(eq(expensesTable.userId, userId));
    }

    if (isFirstConnection && enqueue) {
      await enqueue('notion.sync', { userId }, { userId });
    }
  }

  /** Best-effort revoke (the 5 s cap lives in the client): a Notion outage must never trap the
   * user in a connection they want gone, so every failure is logged and swallowed. */
  async function revokeAtNotion(userId: string): Promise<void> {
    try {
      const conn = await getConnection(userId);
      if (!conn?.accessTokenEnc.length) return;
      const token = await openToken(conn.accessTokenEnc);
      await client(token).revokeToken(token);
    } catch (err) {
      await logFailure('notion.oauth', 'revoke_failed', userId, err);
    }
  }

  /** DELETE /notion/connection: keeps the row and every expense's notion_page_id, only stops
   * syncing and drops the secret. */
  async function disconnectConnection(userId: string): Promise<void> {
    await requireConnection(userId);
    await revokeAtNotion(userId);
    await db
      .update(notionConnections)
      .set(disconnectedValues(clock.now()))
      .where(eq(notionConnections.userId, userId));
  }

  async function loadLocalRows(userId: string): Promise<LocalRow[]> {
    const [rows, cats] = await Promise.all([
      db.select().from(expensesTable).where(eq(expensesTable.userId, userId)),
      db.select().from(categoriesTable).where(eq(categoriesTable.userId, userId)),
    ]);
    const catNameById = new Map(cats.map((c) => [c.id, c.name]));
    return rows.map((r) => ({
      id: r.id,
      notionPageId: r.notionPageId,
      updatedAt: r.updatedAt.toISOString(),
      deletedAt: r.deletedAt ? r.deletedAt.toISOString() : null,
      description: r.description,
      amountOriginal: r.amountOriginal,
      currencyOriginal: r.currencyOriginal,
      expenseDate: r.expenseDate,
      categoryName: r.categoryId ? (catNameById.get(r.categoryId) ?? null) : null,
      paidWith: r.paidWith,
      kind: r.kind,
      notes: r.notes,
      addedVia: r.addedVia,
    }));
  }

  async function writeVersion(
    expenseId: string,
    userId: string,
    source: 'app' | 'notion' | 'sync_conflict',
    snapshot: unknown,
    editedAt: string,
  ): Promise<void> {
    await db.insert(expenseVersions).values({
      expenseId,
      userId,
      source,
      snapshot,
      editedAt: new Date(editedAt),
    });
  }

  /** The core sync operation: loads the connection, decrypts the token, queries the data
   * source, diffs against local rows, applies both directions, writes versions, updates
   * connection status/cursor. */
  async function applySync(userId: string): Promise<{
    status: 'connected' | 'error' | 'reconnect_needed' | 'disconnected';
    applied: number;
    skipped: number;
    conflicts: number;
  }> {
    const conn = await requireConnection(userId);
    if (
      conn.status === 'disconnected' ||
      conn.status === 'reconnect_needed' ||
      !conn.databaseId ||
      !conn.dataSourceId
    ) {
      return {
        status: conn.status as 'connected' | 'error' | 'reconnect_needed' | 'disconnected',
        applied: 0,
        skipped: 0,
        conflicts: 0,
      };
    }

    const { databaseId, dataSourceId } = conn;
    try {
      return await withFreshToken(userId, 'notion.sync', (notion) =>
        syncWith(notion, { ...conn, databaseId, dataSourceId }, userId),
      );
    } catch (err) {
      if (err instanceof NotionAuthError) {
        return { status: 'reconnect_needed', applied: 0, skipped: 0, conflicts: 0 };
      }
      // The thrown message is never stored or logged: a failed write's message carries the SQL and
      // the user's id (spec 005 BUG-007). The log keeps the error name and SQLSTATE, id hashed.
      const notionFailure = err instanceof NotionApiError;
      await logFailure(
        'notion.sync',
        'failed',
        userId,
        notionFailure ? err : 'sync_failed',
        notionFailure ? undefined : { errorKind: errorKind(err) },
      );
      const lastError = notionFailure
        ? `Notion answered with an error (HTTP ${err.status}).`
        : 'An unexpected error stopped the sync.';
      const linked = await db
        .update(notionConnections)
        .set({ status: 'error', lastError, lastSyncAt: clock.now() })
        .where(stillLinked(userId))
        .returning({ userId: notionConnections.userId });
      return {
        status: linked.length ? 'error' : 'disconnected',
        applied: 0,
        skipped: 0,
        conflicts: 0,
      };
    }
  }

  async function syncWith(
    notion: NotionClient,
    conn: NonNullable<Awaited<ReturnType<typeof getConnection>>> & {
      databaseId: string;
      dataSourceId: string;
    },
    userId: string,
  ) {
    {
      const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
      const defaultCurrency = user?.defaultCurrency ?? 'GBP';
      // Read before the first query: the stored cursor is this minus two minutes, so a row
      // Notion stamped while this pass was running is still seen by the next one.
      const passStart = clock.now();

      const remotePages: NotionPageResult[] = [];
      let cursor: string | undefined;
      do {
        const page = await notion.queryDataSource(conn.dataSourceId, cursor);
        remotePages.push(...page.results);
        cursor = page.has_more ? (page.next_cursor ?? undefined) : undefined;
      } while (cursor);

      const remoteRows = remotePages
        .filter((p) => !p.archived)
        .map((p) => {
          const r = fromNotionProperties(p as unknown as NotionPage);
          // pageId lets diff() keep a linked expense whose page is unreadable, not delete it.
          return r.ok ? r.row : { invalid: true as const, reason: r.reason, raw: r, pageId: p.id };
        });

      const localRows = await loadLocalRows(userId);
      // One category load for the whole pass (not a select per row).
      const categoryIdByName = new Map<string, string>();
      const cats = await db
        .select({ id: categoriesTable.id, name: categoriesTable.name })
        .from(categoriesTable)
        .where(eq(categoriesTable.userId, userId));
      for (const c of cats) categoryIdByName.set(c.name, c.id);
      // A Notion category Desk doesn't have can't be stored on the Desk side, so the pair would
      // never compare equal and diff() would write it on every other pass. It is compared as the
      // Desk row's own category instead: Desk keeps its category, and Notion keeps its name until
      // Desk's side is edited (then Desk's row, category included, is pushed).
      const localByPage = new Map(localRows.map((l) => [l.notionPageId, l]));
      const unlinkedById = new Map(localRows.filter((l) => !l.notionPageId).map((l) => [l.id, l]));
      const comparable = remoteRows.map((r) => {
        if ('invalid' in r || !r.categoryName || categoryIdByName.has(r.categoryName)) return r;
        const l =
          localByPage.get(r.pageId) ?? (r.expenseId ? unlinkedById.get(r.expenseId) : undefined);
        return l ? { ...r, categoryName: l.categoryName } : r;
      });
      const result = diff(
        localRows,
        comparable,
        conn.cursor ? { lastSyncAt: conn.cursor.toISOString() } : null,
        conn.direction as 'to_notion' | 'from_notion' | 'both',
      );

      let applied = 0;

      // Re-link first: a row that lost its page id gets it back from the page's Expense ID,
      // scoped to the syncing user's own rows. Must stay first: diff() compares a relinked pair
      // in this same pass, and the toLocal update below finds its row by the page id written here.
      for (const link of result.toLink) {
        await db
          .update(expensesTable)
          .set({ notionPageId: link.pageId, notionLastEditedAt: new Date(link.lastEditedTime) })
          .where(and(eq(expensesTable.userId, userId), eq(expensesTable.id, link.localId)));
        await writeVersion(
          link.localId,
          userId,
          'notion',
          { relinkedPageId: link.pageId },
          link.lastEditedTime,
        );
      }

      for (const entry of result.toNotion) {
        const props = toNotionProperties({
          ...entry.row,
          addedVia: ADDED_VIA_TO_NOTION[entry.row.addedVia] ?? 'Dashboard',
        });
        if (entry.op === 'create') {
          const page = await notion.createPage(conn.dataSourceId, props);
          await db
            .update(expensesTable)
            .set({ notionPageId: page.id, notionLastEditedAt: new Date(page.last_edited_time) })
            .where(eq(expensesTable.id, entry.row.id));
          await writeVersion(entry.row.id, userId, 'app', props, page.last_edited_time);
        } else if (entry.op === 'update' && entry.row.notionPageId) {
          const page = await notion.updatePage(entry.row.notionPageId, props);
          await db
            .update(expensesTable)
            .set({ notionLastEditedAt: new Date(page.last_edited_time) })
            .where(eq(expensesTable.id, entry.row.id));
          await writeVersion(entry.row.id, userId, 'app', props, page.last_edited_time);
        } else if (entry.op === 'archive' && entry.row.notionPageId) {
          await notion.archivePage(entry.row.notionPageId);
        }
        applied += 1;
      }

      // One bad row must not stop the pass (it would block every later row on every pass). Safe
      // because a failed import leaves nothing behind (the link is written with the row) and is
      // imported again next pass whatever the cursor, and a failed update stays different and is
      // settled by diff()'s stale branch.
      let failed = 0;
      for (const entry of result.toLocal) {
        try {
          if (entry.op === 'create') {
            const categoryId = entry.row.categoryName
              ? categoryIdByName.get(entry.row.categoryName)
              : undefined;
            const { expense } = await expensesService.create(
              userId,
              defaultCurrency,
              {
                description: entry.row.description,
                amount: { minor: entry.row.amountOriginal, currency: entry.row.currencyOriginal },
                date: entry.row.expenseDate,
                categoryId: categoryId ?? null,
                paidWith: entry.row.paidWith as 'card' | 'cash' | 'bank_transfer' | 'other',
                kind: entry.row.kind as 'fixed' | 'variable' | 'one_off',
                notes: entry.row.notes ?? undefined,
              },
              'notion',
              {
                notionPageId: entry.row.pageId,
                notionLastEditedAt: new Date(entry.row.lastEditedTime),
              },
            );
            await writeVersion(expense.id, userId, 'notion', entry.row, entry.row.lastEditedTime);
          } else {
            const [local] = await db
              .select()
              .from(expensesTable)
              .where(
                and(
                  eq(expensesTable.userId, userId),
                  eq(expensesTable.notionPageId, entry.row.pageId),
                ),
              )
              .limit(1);
            if (!local) continue;
            if (entry.op === 'delete') {
              await db
                .update(expensesTable)
                .set({ deletedAt: clock.now() })
                .where(eq(expensesTable.id, local.id));
            } else {
              // Route through the expenses service's own patch() instead of a raw column update:
              // that's what recomputes amountDefault against the new amount/currency/date — a
              // direct db.update() left it stale, so an edit made in Notion silently corrupted
              // the default-currency total until the next unrelated re-save. Also resolves the
              // category name (previously ignored entirely on a Notion-side edit).
              const categoryId = entry.row.categoryName
                ? categoryIdByName.get(entry.row.categoryName)
                : undefined;
              await expensesService.patch(userId, defaultCurrency, local.id, {
                description: entry.row.description,
                amount: { minor: entry.row.amountOriginal, currency: entry.row.currencyOriginal },
                date: entry.row.expenseDate,
                categoryId: entry.row.categoryName ? (categoryId ?? null) : undefined,
                paidWith: entry.row.paidWith as 'card' | 'cash' | 'bank_transfer' | 'other',
                kind: entry.row.kind as 'fixed' | 'variable' | 'one_off',
                notes: entry.row.notes,
              });
              await db
                .update(expensesTable)
                .set({ notionLastEditedAt: new Date(entry.row.lastEditedTime) })
                .where(eq(expensesTable.id, local.id));
            }
            await writeVersion(local.id, userId, 'notion', entry.row, entry.row.lastEditedTime);
          }
          applied += 1;
        } catch (err) {
          if (err instanceof NotionAuthError || err instanceof NotionApiError) throw err;
          failed += 1;
          // Kind only: the message can carry SQL and ids (BUG-007).
          await logFailure('notion.sync', 'row_failed', userId, 'sync_row_failed', {
            errorKind: errorKind(err),
            pageId: entry.row.pageId,
            op: entry.op,
          });
        }
      }

      if (result.conflicts.length > 0) {
        // Both snapshots of every conflict in one insert (same fields as writeVersion).
        await db.insert(expenseVersions).values(
          result.conflicts.flatMap((c) => [
            {
              expenseId: c.local.id,
              userId,
              source: 'sync_conflict' as const,
              snapshot: { local: c.local },
              editedAt: new Date(c.local.updatedAt),
            },
            {
              expenseId: c.local.id,
              userId,
              source: 'sync_conflict' as const,
              snapshot: { remote: c.remote },
              editedAt: new Date(c.remote.lastEditedTime),
            },
          ]),
        );
      }

      const linked = await db
        .update(notionConnections)
        .set({
          status: 'connected',
          lastError:
            failed > 0
              ? `${failed === 1 ? '1 row' : `${failed} rows`} could not be applied and will be retried on the next sync.`
              : null,
          lastSyncAt: clock.now(),
          cursor: new Date(passStart.getTime() - CURSOR_OVERLAP_MS),
        })
        .where(stillLinked(userId))
        .returning({ userId: notionConnections.userId });

      return {
        status: linked.length ? ('connected' as const) : ('disconnected' as const),
        applied,
        skipped: result.skipped.length + failed,
        conflicts: result.conflicts.length,
      };
    }
  }

  /** POST /notion/sync: manual sync-now, debounced 10s per user — a repeat call within the
   * window is a no-op that returns the connection's current (unchanged) status rather than
   * re-hitting Notion. */
  async function syncNow(userId: string): Promise<{
    status: 'connected' | 'error' | 'reconnect_needed' | 'disconnected';
    applied: number;
    skipped: number;
    conflicts: number;
    lastSyncAt: Date | null;
    lastError: string | null;
    debounced: boolean;
  }> {
    const now = clock.now().getTime();
    const last = lastSyncRequestAt.get(userId) ?? 0;
    if (now - last < DEBOUNCE_MS) {
      const conn = await requireConnection(userId);
      return {
        status: conn.status as 'connected' | 'error' | 'reconnect_needed' | 'disconnected',
        applied: 0,
        skipped: 0,
        conflicts: 0,
        lastSyncAt: conn.lastSyncAt,
        lastError: conn.lastError,
        debounced: true,
      };
    }
    lastSyncRequestAt.set(userId, now);
    const result = await applySync(userId);
    const conn = await requireConnection(userId);
    return { ...result, lastSyncAt: conn.lastSyncAt, lastError: conn.lastError, debounced: false };
  }

  async function listVersions(userId: string, expenseId: string) {
    const [expense] = await db
      .select()
      .from(expensesTable)
      .where(eq(expensesTable.id, expenseId))
      .limit(1);
    if (!expense || expense.userId !== userId) {
      throw new ApiError('not_found', 'Expense not found', 404);
    }
    return db
      .select()
      .from(expenseVersions)
      .where(and(eq(expenseVersions.expenseId, expenseId), eq(expenseVersions.userId, userId)))
      .orderBy(expenseVersions.createdAt);
  }

  return {
    authorizeUrl,
    exchangeCode,
    connect,
    hasSharedContent,
    getConnection,
    listDatabases,
    createDatabase,
    setConnection,
    disconnectConnection,
    revokeAtNotion,
    logFailure,
    applySync,
    syncNow,
    triggerSyncSoon,
    listVersions,
  };
}

export type NotionService = ReturnType<typeof createNotionService>;
