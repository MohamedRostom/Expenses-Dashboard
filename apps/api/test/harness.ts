import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { runMigrations } from '@desk/db/migrate';
import { createDb, users, type Db } from '@desk/db';
import { FakeRates } from '@desk/connectors/rates';
import type { RatesProvider } from '@desk/connectors/rates';
import { FakeNotion } from '@desk/connectors/notion';
import { OpenMeteoFake } from '@desk/connectors/open-meteo/fake';
import { StocksFake } from '@desk/connectors/stocks/fake';
import { GuardianFake } from '@desk/connectors/guardian/fake';
import { createNotionMockApp } from '../../../infra/mocks/src/notion-fake-routes.js';
import type { CalendarSource, MailSource } from '@desk/connectors/panels';
import { createApp, type AppDeps, type Clock } from '../src/app.js';
import type { HostResolver } from '../src/lib/host-policy.js';
import { passwordHasher } from '../src/adapters/password.js';
import { PgSessionStore } from '../src/adapters/session-store.js';
import { PgRateLimiter } from '../src/adapters/rate-limiter.js';
import { JobRunner } from '../src/jobs/runner.js';
import { CapturingMailer } from '../src/adapters/mailer.js';
import { createSecretBox } from '../src/adapters/secret-box.js';
import { FakeBreachChecker } from '../src/adapters/breach-checker.js';
import type { Db as QueryDb } from '../src/adapters/rate-limiter.js';
import type { Logger } from '../src/adapters/logger.js';
import { SESSION_COOKIE } from '../src/middleware/session.js';

const CSRF_COOKIE = '__Host-desk_csrf';
const CSRF_HEADER = 'x-csrf-token';
export const TEST_SECRET_BOX_KEY = Buffer.alloc(32, 7).toString('base64');

/** createStandards's (T070) default host resolver for tests that don't care about FR-017's
 * host-privacy check — every hostname "resolves" to a documented public test address (RFC 5737
 * TEST-NET-3), never a private/loopback/link-local one, so the check never blocks a normal
 * connections test. Tests exercising the check itself pass their own via opts.hostResolver. */
const DEFAULT_TEST_HOST_RESOLVER: HostResolver = async () => ['203.0.113.10'];

/** SHA-256 of the raw token, hex — must match middleware/session.ts's hashToken exactly. */
async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type TestClock = Clock & { set(date: Date): void };

export type ApiClient = {
  get(path: string): Promise<Response>;
  post(path: string, body?: unknown): Promise<Response>;
  put(path: string, body?: unknown): Promise<Response>;
  patch(path: string, body?: unknown): Promise<Response>;
  delete(path: string, body?: unknown): Promise<Response>;
};

export type Harness = {
  app: ReturnType<typeof createApp>;
  db: Db;
  mailer: CapturingMailer;
  clock: TestClock;
  /** Creates (or reuses) a user by email and returns a client authenticated as them. */
  asUser(email: string): Promise<ApiClient & { userId: string; sessionToken: string }>;
  /** The FakeNotion instance backing NOTION_API_BASE for this harness — seed pages or call
   * failNextWith('unauthorized'/'rate_limited') to script scenarios. */
  notionFake: FakeNotion;
  /** The OpenMeteoFake backing `weather` � addPlace / pauseSource / failAll, and `.calls` counters. */
  weatherFake: OpenMeteoFake;
  /** The StocksFake behind `stocks` (spec 008); undefined-wired when `omitStocks` is set. */
  stocksFake: StocksFake;
  /** The GuardianFake behind `news`; unwired when `omitNews` is set. */
  newsFake: GuardianFake;
  /** Statements sent through `db` so far. N+1 tests compare the delta for 1 row vs many: it
   * must not grow with the row count. */
  queries(): number;
  close(): Promise<void>;
};

function client(app: ReturnType<typeof createApp>, sessionToken: string): ApiClient {
  const csrfToken = 'test-csrf-token';
  const cookieHeader = `${SESSION_COOKIE}=${sessionToken}; ${CSRF_COOKIE}=${csrfToken}`;

  async function request(method: string, path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { cookie: cookieHeader };
    if (method !== 'GET') headers[CSRF_HEADER] = csrfToken;
    const init: RequestInit = { method, headers };
    if (body instanceof FormData) {
      // Let fetch set the multipart Content-Type (with boundary) itself.
      init.body = body;
    } else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return app.request(path, init);
  }

  return {
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body),
    put: (path, body) => request('PUT', path, body),
    patch: (path, body) => request('PATCH', path, body),
    delete: (path, body) => request('DELETE', path, body),
  };
}

/** Starts one Testcontainers Postgres 16, migrates it, and builds a real createApp for tests.
 * `ratesProvider` defaults to FakeRates (deterministic fixtures) — pass a custom RatesProvider
 * to exercise edge cases (anomalous/stale rate dates) the fixtures don't cover. */
export async function startHarness(
  ratesProvider: RatesProvider = new FakeRates(),
  /** withJobs wires a real JobRunner so enqueued jobs land in the jobs table (off by default). */
  opts: {
    withJobs?: boolean;
    /** T086: wires AppDeps.runJobsNow to the same JobRunner as `jobs`, so a user-triggered
     * refresh runs its job immediately instead of waiting for a tick. Requires withJobs. */
    runJobsNow?: boolean;
    calendarSources?: Partial<Record<'google' | 'microsoft' | 'standards', CalendarSource>>;
    mailSources?: Partial<Record<'google' | 'microsoft' | 'standards', MailSource>>;
    registerIpLimitPerHour?: number;
    /** T070/FR-017: fake DNS resolver for createStandards's host-privacy check. Defaults to one
     * that resolves every hostname to a public test address (TEST-NET-3, RFC 5737) — tests that
     * care about the host-privacy check pass their own. */
    hostResolver?: HostResolver;
    standardsAllowPrivateHosts?: boolean;
    /** FR-019: capture log lines (request lines included); defaults to stdout JSON. */
    logger?: Logger;
    /** BUG-003: leaves googlePanels and microsoft unset, like a deploy without those secrets. */
    omitPanelProviders?: boolean;
    /** Spec 008 FR-017: leaves AppDeps.stocks unset, like a deploy without STOCKS_API_KEY. */
    omitStocks?: boolean;
    /** Leaves AppDeps.news unset, like a deploy without GUARDIAN_API_KEY. */
    omitNews?: boolean;
    /** Spec 008 Stocks tab: the per-person list cap (STOCKS_MAX_LISTINGS); defaults to 15. */
    stocksMaxListings?: number;
  } = {},
): Promise<Harness> {
  if (opts.runJobsNow && !opts.withJobs) {
    throw new Error('startHarness: runJobsNow requires withJobs');
  }
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    'postgres:16-alpine',
  ).start();
  const url = container.getConnectionUri();
  await runMigrations(url);

  let queryCount = 0;
  const { db, close: closeDb } = createDb(url, { debug: () => void queryCount++ });
  const rawClient = postgres(url);
  const queryDb: QueryDb = {
    query: async (sql, params) => ({ rows: await rawClient.unsafe(sql, params as never[]) }),
  };

  const mailer = new CapturingMailer();
  let now = new Date('2026-09-18T00:00:00Z');
  const clock: TestClock = {
    now: () => now,
    set: (date) => {
      now = date;
    },
  };
  const sessions = new PgSessionStore(queryDb);

  const weatherFake = new OpenMeteoFake();
  const stocksFake = new StocksFake();
  const newsFake = new GuardianFake();
  const notionFake = new FakeNotion([]);
  const notionMockApp = createNotionMockApp(notionFake);
  const notionFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const path = url.replace('https://notion.mock', '');
    return notionMockApp.request(path, init);
  };

  const jobRunner = opts.withJobs ? new JobRunner(queryDb) : undefined;

  const app = createApp({
    db,
    hasher: passwordHasher,
    sessions,
    limiter: new PgRateLimiter(queryDb, clock),
    mailer,
    secretBox: createSecretBox(TEST_SECRET_BOX_KEY),
    breachChecker: new FakeBreachChecker(),
    rates: ratesProvider,
    weather: weatherFake,
    ...(!opts.omitStocks && {
      stocks: {
        source: stocksFake,
        dailyCalls: 20,
        maxListings: opts.stocksMaxListings ?? 15,
      },
    }),
    ...(!opts.omitNews && { news: { source: newsFake } }),
    ...(opts.logger && { logger: opts.logger }),
    jobs: jobRunner,
    runJobsNow: opts.runJobsNow ? () => jobRunner!.runDueJobs() : undefined,
    clock,
    build: { version: '0.0.0-test', sha: 'testsha' },
    appOrigin: 'https://app.test',
    registerIpLimitPerHour: opts.registerIpLimitPerHour,
    google: {
      clientId: 'test-client-id',
      clientSecret: 'test-client-secret',
      appOrigin: 'https://app.test',
    },
    notion: {
      clientId: 'test-notion-client-id',
      clientSecret: 'test-notion-client-secret',
      appOrigin: 'https://app.test',
      apiBase: 'https://notion.mock',
      fetchImpl: notionFetch,
    },
    googlePanels: opts.omitPanelProviders
      ? undefined
      : {
          clientId: 'test-google-panels-client-id',
          clientSecret: 'test-google-panels-client-secret',
        },
    microsoft: opts.omitPanelProviders
      ? undefined
      : {
          clientId: 'test-microsoft-client-id',
          clientSecret: 'test-microsoft-client-secret',
        },
    ...(opts.calendarSources && { calendarSources: opts.calendarSources }),
    ...(opts.mailSources && { mailSources: opts.mailSources }),
    hostResolver: opts.hostResolver ?? DEFAULT_TEST_HOST_RESOLVER,
    ...(opts.standardsAllowPrivateHosts !== undefined && {
      standardsAllowPrivateHosts: opts.standardsAllowPrivateHosts,
    }),
  } satisfies AppDeps);

  // Work a route leaves for after its response (lib/after-response.ts) finishes before the test
  // carries on. A test that passes its own execution context handles that work itself.
  const request = app.request.bind(app);
  app.request = async (input, init, env, ctx) => {
    if (ctx) return request(input, init, env, ctx);
    const pending: Promise<unknown>[] = [];
    const res = await request(input, init, env, {
      waitUntil: (p: Promise<unknown>) => void pending.push(p),
      passThroughOnException: () => {},
      props: {},
    });
    await Promise.all(pending);
    return res;
  };

  async function asUser(email: string) {
    let [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    row ??= (
      await db
        .insert(users)
        .values({
          email,
          defaultCurrency: 'GBP',
          passwordHash: await passwordHasher.hash('test-password'),
        })
        .returning()
    )[0];
    if (!row) throw new Error(`asUser: could not create or find user ${email}`);

    const token = crypto.randomUUID();
    const tokenHash = await hashToken(token);
    await sessions.create({ userId: row.id, tokenHash });

    return { ...client(app, token), userId: row.id, sessionToken: token };
  }

  return {
    app,
    db,
    mailer,
    clock,
    asUser,
    notionFake,
    weatherFake,
    stocksFake,
    newsFake,
    queries: () => queryCount,
    async close() {
      await rawClient.end();
      await closeDb();
      await container.stop();
    },
  };
}
