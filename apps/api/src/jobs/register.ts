// T043: wires the three job handlers into the registry. Call once at process startup (node.ts /
// worker.ts / tick.ts) once those have a real Db + RatesProvider to hand in — not called from
// jobs/index.ts itself to avoid a registry <-> handler import cycle.
import type { RatesProvider } from '@desk/connectors/rates';
import type { Db } from '@desk/db';
import { registerJob } from './index.js';
import {
  currencyChangeJob,
  categoriesRowSource,
  expensesRowSource,
  combinedRowSource,
  type RateLookup,
} from './currency-change.js';
import { ratesWarmJob, ratesRetryJob } from './rates.js';
import { BACKFILL_JOB, widgetsRatesBackfillJob } from './widgets-rates-backfill.js';
import { housekeepingJob } from './housekeeping.js';
import { notionSyncJob, type NotionSyncDeps } from './notion-sync.js';
import { feedbackDigestJob, type FeedbackDigestDeps } from './feedback-digest.js';
import type { WeatherSource } from '@desk/connectors/open-meteo';
import { widgetsWeatherRefreshJob, type Enqueue } from './widgets-weather-refresh.js';
import { widgetsPurgeJob } from './widgets-purge.js';
import { widgetsStocksRefreshJob } from './widgets-stocks-refresh.js';
import type { StockSource } from '@desk/connectors/stocks';
import { createStocksService } from '../services/stocks.js';
import { logger } from '../adapters/logger.js';
import type { RateLimiter } from '../adapters/rate-limiter.js';

export function registerAllJobs(deps: {
  db: Db;
  getRate: RateLookup;
  ratesProvider: RatesProvider;
  limiter: RateLimiter;
  /** Undefined until the Notion OAuth pair (env.ts NOTION_CLIENT_ID/SECRET) is configured. */
  notionSync?: NotionSyncDeps;
  /** T112: always registered — feedbackDigestJob itself no-ops the send when digestEmail is unset. */
  feedbackDigest?: FeedbackDigestDeps;
  /** T043/T073: the weather jobs register only when both are given. */
  weather?: WeatherSource;
  enqueue?: Enqueue;
  /** Spec 008 FR-017: registered only when STOCKS_API_KEY gave a source. */
  stocks?: { source: StockSource; dailyCalls: number } | undefined;
}): void {
  registerJob(
    'currency.change',
    currencyChangeJob(
      deps.getRate,
      combinedRowSource(categoriesRowSource(deps.db), expensesRowSource(deps.db)),
      deps.db,
    ),
  );
  registerJob(
    'rates.warm',
    ratesWarmJob(deps.db, deps.ratesProvider, { now: () => new Date() }, deps.enqueue),
  );
  registerJob(
    BACKFILL_JOB,
    widgetsRatesBackfillJob(deps.db, deps.ratesProvider, { now: () => new Date() }, logger),
  );
  registerJob('rates.retry', ratesRetryJob(deps.db));
  registerJob('housekeeping', housekeepingJob(deps.db, deps.limiter));
  if (deps.notionSync) registerJob('notion.sync', notionSyncJob(deps.notionSync));
  if (deps.weather && deps.enqueue) {
    const clock = { now: () => new Date() };
    const { db, weather: source, enqueue } = deps;
    registerJob(
      'widgets.weather_refresh',
      widgetsWeatherRefreshJob({ db, source, clock, enqueue, logger }),
    );
    registerJob('widgets.purge', widgetsPurgeJob({ db, clock, enqueue }));
  }
  if (deps.stocks && deps.enqueue) {
    const clock = { now: () => new Date() };
    const stocks = createStocksService({ db: deps.db, ...deps.stocks, clock, logger });
    registerJob(
      'widgets.stocks_refresh',
      widgetsStocksRefreshJob({ db: deps.db, stocks, clock, enqueue: deps.enqueue }),
    );
  }
  if (deps.feedbackDigest) registerJob('feedback.digest', feedbackDigestJob(deps.feedbackDigest));
}

export { ensureWidgetJobs } from './widgets-weather-refresh.js';
