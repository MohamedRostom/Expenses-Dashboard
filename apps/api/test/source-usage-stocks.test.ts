import { sql } from 'drizzle-orm';
import type { LogEvent } from '../src/adapters/logger.js';
import { startHarness, type Harness } from './harness.js';
import {
  emitSourceSummary,
  pauseUntil,
  pausedUntil,
  recordSourceCall,
  sourceStatus,
} from '../src/services/source-usage.js';

describe('per-source pause (T008)', () => {
  let h: Harness;
  const lines: LogEvent[] = [];
  const now = new Date('2026-12-04T10:00:00Z');
  const until = new Date('2026-12-04T12:00:00Z');
  const logger = { log: (e: LogEvent) => void lines.push(e) };
  const clearPauses = () =>
    h.db.execute(sql`DELETE FROM flags WHERE key LIKE 'widgets.%_paused_until'`);

  beforeAll(async () => {
    h = await startHarness();
  });
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    lines.length = 0;
    await h.db.execute(sql`DELETE FROM widget_source_state`);
    await h.db.execute(sql`DELETE FROM widget_source_usage`);
    await clearPauses();
  });

  it('pauses stocks until the deadline, then lapses', async () => {
    expect(await pausedUntil(h.db, 'stocks', now)).toBeNull();
    await pauseUntil(h.db, 'stocks', until);
    expect(await pausedUntil(h.db, 'stocks', now)).toEqual(until);
    expect(await pausedUntil(h.db, 'stocks', new Date('2026-12-04T12:00:01Z'))).toBeNull();
  });

  it('keeps the two pauses independent', async () => {
    await pauseUntil(h.db, 'stocks', until);
    expect(await pausedUntil(h.db, 'weather', now)).toBeNull();
    await clearPauses();
    await pauseUntil(h.db, 'weather', until);
    expect(await pausedUntil(h.db, 'stocks', now)).toBeNull();
  });

  it('degrades the status while a pause is active', async () => {
    expect(await sourceStatus(h.db, now)).toBe('ok');
    await pauseUntil(h.db, 'stocks', until);
    expect(await sourceStatus(h.db, now)).toBe('degraded');
    expect(await sourceStatus(h.db, new Date('2026-12-04T13:00:00Z'))).toBe('ok');
  });

  it('tags limit_reached only on the paused source', async () => {
    await recordSourceCall(h.db, 'eodhd', true, now, logger);
    await recordSourceCall(h.db, 'open_meteo', true, now, logger);
    const causes = async () => {
      lines.length = 0;
      await emitSourceSummary(h.db, logger, now);
      const by = (s: string) =>
        (
          lines.find((e) => e.event === 'widget_source_summary' && e.source === s) as
            { cause?: string } | undefined
        )?.cause;
      return { eodhd: by('eodhd'), meteo: by('open_meteo') };
    };
    expect(await causes()).toEqual({ eodhd: undefined, meteo: undefined });
    await pauseUntil(h.db, 'stocks', until);
    expect(await causes()).toEqual({ eodhd: 'limit_reached', meteo: undefined });
    await clearPauses();
    await pauseUntil(h.db, 'weather', until);
    expect(await causes()).toEqual({ eodhd: undefined, meteo: 'limit_reached' });
  });
});
