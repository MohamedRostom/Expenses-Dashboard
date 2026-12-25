import type { ExecutionContext } from 'hono';
import pkg from '../package.json' with { type: 'json' };
import { createApp, type AppDeps } from './app.js';
import { parseWorkersBindings, type Bindings, type WorkersBindings } from './env.js';
import { passwordHasher } from './adapters/password.js';
import { PgRateLimiter } from './adapters/rate-limiter.js';
import { ResendMailer, type Mailer } from './adapters/mailer.js';
import { createSecretBox, type SecretBox } from './adapters/secret-box.js';
import { HibpBreachChecker } from './adapters/breach-checker.js';
import { KvSessionStore, type KVNamespace } from './adapters/session-store-kv.js';
import { FrankfurterRates } from '@desk/connectors/rates';
import { OpenMeteoClient } from '@desk/connectors/open-meteo/client';
import { EodhdClient } from '@desk/connectors/stocks/client';
import { GuardianClient } from '@desk/connectors/guardian/client';
import { connect as cfConnect } from 'cloudflare:sockets';
import { JobRunner } from './jobs/runner.js';
import { createSocketWorkerConnect } from './adapters/socket-worker.js';
import { registerAllJobs, ensureWidgetJobs } from './jobs/register.js';
import { createRatesService } from './services/rates.js';
import type { Db as QueryDb } from './adapters/rate-limiter.js';
import { usePrecompiledWasm } from './adapters/precompiled-wasm.js';
import { requestDb, requestQueryDb, withRequestDb } from './lib/request-db.js';
import { pageFallback, workerAssets } from './lib/web-app.js';

// Stage 2 entry point (Cloudflare Workers). Same app object as node.ts, different adapter.
// T117 wired db (Hyperdrive) and sessions (KV) for real. T125 wires the rest: hasher, limiter
// and rates need no secret Rostom hasn't provisioned yet, so they're real adapters unconditionally
// (identical to node.ts). mailer/secretBox need RESEND_API_KEY/SECRET_BOX_KEY as Cloudflare
// secrets (CLAUDE.md to-do, not yet created) — real when present, otherwise this placeholder,
// so /healthz and every route that doesn't touch mail or connector tokens still works today.
function notWired(name: string): never {
  throw new Error(`worker.ts: ${name} not wired yet — set it with 'wrangler secret put'`);
}

/** Exported for worker.test.ts (T125) — builds every AppDeps adapter without touching the
 * network (postgres.js/ResendMailer/FrankfurterRates all connect lazily, on first real call). */
export function buildDeps(
  env: WorkersBindings & Bindings,
  jobRunner: JobRunner,
  queryDb: QueryDb,
): AppDeps {
  const mailer: Mailer = env.RESEND_API_KEY
    ? new ResendMailer(env.RESEND_API_KEY, env.MAIL_FROM ?? 'noreply@example.com')
    : (new Proxy({}, { get: () => notWired('mailer') }) as Mailer);
  const secretBox: SecretBox = env.SECRET_BOX_KEY
    ? createSecretBox(env.SECRET_BOX_KEY)
    : (new Proxy({}, { get: () => notWired('secretBox') }) as SecretBox);
  return {
    db: requestDb,
    hasher: passwordHasher,
    sessions: new KvSessionStore(env.SESSIONS_KV as KVNamespace),
    limiter: new PgRateLimiter(queryDb),
    mailer,
    secretBox,
    breachChecker: new HibpBreachChecker(),
    rates: new FrankfurterRates(),
    weather: new OpenMeteoClient(),
    // Spec 008 FR-017: no key, no stocks. The numbers are parsed by parseWorkersBindings; tests may omit them.
    stocks: env.STOCKS_API_KEY
      ? {
          source: new EodhdClient({
            apiKey: env.STOCKS_API_KEY,
            ...(env.STOCKS_API_BASE && { baseUrl: env.STOCKS_API_BASE }),
          }),
          dailyCalls: env.STOCKS_DAILY_CALLS ?? 20,
          maxListings: env.STOCKS_MAX_LISTINGS ?? 15,
        }
      : undefined,
    // createApp runs once per isolate, so its in-memory stories last as long as the isolate does.
    news: env.GUARDIAN_API_KEY
      ? {
          source: new GuardianClient({
            apiKey: env.GUARDIAN_API_KEY,
            baseUrl: env.GUARDIAN_API_BASE,
          }),
          shareInFlight: false,
        }
      : undefined,
    jobs: jobRunner,
    runJobsNow: () => jobRunner.runDueJobs(),
    socketConnect: createSocketWorkerConnect(cfConnect),
    clock: { now: () => new Date() },
    build: { version: pkg.version, sha: env.GIT_SHA },
    appOrigin: env.APP_ORIGIN,
    // Not wired until a later task adds Cloudflare secrets — /auth/google/* 404s on Workers for now.
    google: undefined,
    // Same as node.ts: both credentials set builds the config, otherwise /notion/* answers
    // feature_unavailable.
    notion:
      env.NOTION_CLIENT_ID && env.NOTION_CLIENT_SECRET
        ? {
            clientId: env.NOTION_CLIENT_ID,
            clientSecret: env.NOTION_CLIENT_SECRET,
            appOrigin: env.APP_ORIGIN,
            apiBase: env.NOTION_API_BASE,
            authorizeBrowserBase: env.NOTION_AUTHORIZE_BROWSER_BASE,
          }
        : undefined,
    googlePanels: undefined,
    microsoft: undefined,
  };
}

usePrecompiledWasm();

type Runtime = { connectionString: string; app: ReturnType<typeof createApp>; jobs: JobRunner };
let runtime: Runtime | undefined;

/** Bindings are fixed per isolate, so validating and building once is safe; requests and cron runs
 * share the result. Database connections are not in it: see lib/request-db.ts. */
function getRuntime(env: unknown): Runtime {
  if (runtime) return runtime;
  const bindings = parseWorkersBindings(env);
  const jobs = new JobRunner(requestQueryDb);
  const deps = buildDeps(bindings, jobs, requestQueryDb);
  registerAllJobs({
    db: requestDb,
    getRate: createRatesService(requestDb, deps.rates).getRate,
    ratesProvider: deps.rates,
    limiter: deps.limiter,
    weather: deps.weather,
    stocks: deps.stocks,
    enqueue: (name, payload, opts) => jobs.enqueue(name, payload, opts),
  });
  const app = createApp(deps);
  const { ASSETS } = bindings;
  if (ASSETS) {
    app.use('/*', workerAssets(ASSETS));
    app.use(
      '/*',
      pageFallback(async () =>
        (await ASSETS.fetch(new Request(new URL('/index.html', bindings.APP_ORIGIN)))).text(),
      ),
    );
  }
  runtime = { connectionString: bindings.HYPERDRIVE.connectionString, app, jobs };
  return runtime;
}

export default {
  async fetch(request: Request, env: unknown, ctx?: ExecutionContext): Promise<Response> {
    const { app, connectionString } = getRuntime(env);
    // lib/client-ip.ts trusts this header first, but only Fly's proxy sets it. Cloudflare passes a
    // visitor's own through, which would let them dodge the per-address limits.
    const headers = new Headers(request.headers);
    headers.delete('fly-client-ip');
    // ctx lets lib/after-response.ts finish its work once the response is out.
    return withRequestDb(connectionString, () =>
      app.fetch(new Request(request, { headers }), {}, ctx),
    );
  },

  // T117: cron trigger (see infra/cloudflare/wrangler.toml [triggers]) — runs any due jobs
  // once per invocation, same job table/handlers as the Fly `jobs:tick` scheduled machine.
  async scheduled(_event: unknown, env: unknown): Promise<void> {
    const { jobs, connectionString } = getRuntime(env);
    await withRequestDb(connectionString, async () => {
      await ensureWidgetJobs(requestDb, new Date());
      await jobs.runDueJobs();
    });
  },
};
