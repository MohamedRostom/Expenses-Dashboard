import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { resolveAllFlags, setGlobalFlag } from '@desk/db';
import { WIDGET_KINDS } from '@desk/core';
import { startHarness, type Harness } from './harness.js';
import { refreshAir } from '../src/services/weather.js';
import { widgetsWeatherRefreshJob } from '../src/jobs/widgets-weather-refresh.js';
import { widgetsPurgeJob } from '../src/jobs/widgets-purge.js';
import { emitSourceSummary } from '../src/services/source-usage.js';
import type { LogEvent } from '../src/adapters/logger.js';

// Air quality and Top headlines (docs/superpowers/specs/2026-12-30-air-quality-headlines-design.md).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function j(res: Response): Promise<any> {
  return res.json();
}

// The first day of the Open-Meteo fake's fixed forecast, so the weather beside the air is current.
const NOW = new Date('2026-10-03T12:00:00Z');
const HOUR = 3_600_000;
const PLACE = {
  name: 'Manchester',
  admin1: 'England',
  country: 'United Kingdom',
  lat: 53.48,
  lon: -2.24,
  timeZone: 'Europe/London',
};
const LEEDS = { ...PLACE, name: 'Leeds', lat: 53.8, lon: -1.55 };
const quiet = { log: () => {} };
const ctx = { updateProgress: async () => {} };

describe('air quality and headlines widgets', () => {
  let h: Harness;
  let atStart: Record<string, boolean>;
  let n = 0;
  type User = Awaited<ReturnType<Harness['asUser']>>;

  async function user() {
    const u = await h.asUser(`air-${n++}@example.com`);
    await h.db.execute(
      sql`UPDATE users SET last_active_at = ${NOW.toISOString()}::timestamptz WHERE id = ${u.userId}`,
    );
    return u;
  }
  const rows = async (q: ReturnType<typeof sql>) =>
    (await h.db.execute(q)) as unknown as Record<string, unknown>[];
  const job = (logger = quiet) =>
    widgetsWeatherRefreshJob({
      db: h.db,
      source: h.weatherFake,
      clock: h.clock,
      enqueue: async () => 'id',
      logger,
    })({}, ctx);
  const air = () => refreshAir({ db: h.db, source: h.weatherFake, clock: h.clock, logger: quiet });
  const widgetOf = async (u: User, kind: string) =>
    (await j(await u.get('/widgets'))).widgets.find((w: { kind: string }) => w.kind === kind);

  async function create(u: User, body: Record<string, unknown>) {
    const res = await u.post('/widgets', body);
    expect(res.status).toBe(201);
    return (await j(res)).widget;
  }
  async function pause(key: 'weather' | 'air', until: Date | null) {
    await h.db.execute(sql`
      INSERT INTO flags (key, description, default_on, value)
      VALUES (${`widgets.${key}_paused_until`}, 'test', false,
        ${until && JSON.stringify(until.toISOString())}::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  }
  const later = (ms: number) => h.clock.set(new Date(NOW.getTime() + ms));

  beforeAll(async () => {
    h = await startHarness();
    atStart = await resolveAllFlags(h.db, (await h.asUser('air-flags@example.com')).userId);
    for (const k of WIDGET_KINDS) await setGlobalFlag(h.db, `widgets.${k}`, true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    h.clock.set(NOW);
    await h.db.execute(
      sql`TRUNCATE widgets, places, weather_readings, air_readings, widget_source_state CASCADE`,
    );
    await pause('weather', null);
    await pause('air', null);
    h.weatherFake.failAll(false);
    h.weatherFake.failAir(false);
    h.weatherFake.pauseSource(0);
    h.weatherFake.pauseAir(0);
    Object.assign(h.weatherFake.calls, { forecast: 0, air: 0 });
  });

  it('migration 0029 switches the two widgets and the Today page on, and no provider', () => {
    expect(atStart).toMatchObject({
      'panels.today': true,
      'widgets.air_quality': true,
      'widgets.headlines': true,
      'panels.google_calendar': false,
      'panels.google_mail': false,
      'panels.microsoft': false,
      'panels.standards': false,
      news: false,
    });
  });

  it('lists the two types after world_clock', async () => {
    const { types } = await j(await (await user()).get('/widgets/types'));
    expect(types.slice(-3, -1)).toMatchObject([
      {
        kind: 'air_quality',
        name: 'Air quality',
        description: 'European air quality index for a place.',
        needsPlace: true,
        enabled: true,
      },
      {
        kind: 'headlines',
        name: 'Top headlines',
        description: 'The newest Guardian stories from your topics.',
        needsPlace: false,
        enabled: true,
      },
    ]);
  });

  describe('air_quality', () => {
    it('fetches on create and answers the index and pollutants', async () => {
      const w = await create(await user(), { kind: 'air_quality', place: PLACE });
      expect(h.weatherFake.calls.air).toBe(1);
      expect(w.state).toBe('ready');
      expect(w.asOf).toBe('2026-12-30T17:00');
      expect(w.figures).toEqual({
        place: 'Manchester',
        index: 25,
        pm25: 3.3,
        pm10: 6.2,
        no2: 13.8,
        o3: 66,
        observedAt: '2026-12-30T17:00',
        attribution: 'Air quality by CAMS ENSEMBLE data provider, via Open-Meteo.com',
      });
      expect(
        await rows(
          sql`SELECT calls FROM widget_source_usage WHERE source = 'open_meteo.air_quality'`,
        ),
      ).toEqual([{ calls: 1 }]);
    });

    it("borrows the first weather widget's place, needs one without, and is one per person", async () => {
      const u = await user();
      const none = await u.post('/widgets', { kind: 'air_quality' });
      expect(none.status).toBe(422);
      expect((await j(none)).error.details).toEqual({ place_id: 'place_required' });
      await create(u, { kind: 'weather', place: PLACE });
      expect(h.weatherFake.calls.air).toBe(0);
      expect((await create(u, { kind: 'air_quality' })).place.name).toBe('Manchester');
      expect(h.weatherFake.calls.air).toBe(1);
      const again = await u.post('/widgets', { kind: 'air_quality' });
      expect(again.status).toBe(409);
      expect((await j(again)).error.code).toBe('kind_taken');
    });

    it('fetches the new place when it is changed', async () => {
      const u = await user();
      const { id } = await create(u, { kind: 'air_quality', place: PLACE });
      const res = await u.patch(`/widgets/${id}`, { place: LEEDS });
      expect((await j(res)).widget.figures.place).toBe('Leeds');
      expect(h.weatherFake.calls.air).toBe(2);
    });

    it('keeps a null as null and rounds the index', async () => {
      const u = await user();
      await create(u, { kind: 'air_quality', place: PLACE });
      await h.db.execute(sql`UPDATE air_readings
        SET current = current || '{"index": null, "pm25": null, "no2": null}'::jsonb`);
      const w = await widgetOf(u, 'air_quality');
      expect(w.state).toBe('ready');
      expect(w.figures).toMatchObject({ index: null, pm25: null, no2: null, pm10: 6.2 });
      await h.db.execute(
        sql`UPDATE air_readings SET current = current || '{"index": 25.6}'::jsonb`,
      );
      expect((await widgetOf(u, 'air_quality')).figures.index).toBe(26);
    });

    it('is stale with staleSince after an hour, with its cause while paused or failing', async () => {
      const u = await user();
      await create(u, { kind: 'air_quality', place: PLACE });
      later(2 * HOUR);
      const stale = await widgetOf(u, 'air_quality');
      expect(stale.state).toBe('stale');
      expect(stale.figures.staleSince).toBe(NOW.toISOString());

      later(0);
      await pause('air', new Date(NOW.getTime() + HOUR));
      expect(await widgetOf(u, 'air_quality')).toMatchObject({
        state: 'stale',
        cause: 'source_limit_reached',
      });
      await pause('air', null);
      h.weatherFake.failAir(true);
      later(2 * HOUR);
      await air();
      expect(await widgetOf(u, 'air_quality')).toMatchObject({
        state: 'stale',
        cause: 'source_unreachable',
        figures: { index: 25 },
      });
    });

    it('a failed first call is an error with no fetch time, and the job tries it again', async () => {
      h.weatherFake.failAir(true);
      const u = await user();
      const w = await create(u, { kind: 'air_quality', place: PLACE });
      expect(w).toMatchObject({ state: 'error', cause: 'source_unreachable' });
      expect(w.figures).toBeUndefined();
      expect((await u.post('/widgets/refresh')).status).toBe(202);
      expect(await rows(sql`SELECT fetched_at FROM air_readings`)).toEqual([{ fetched_at: null }]);
      h.weatherFake.failAir(false);
      await job();
      expect((await widgetOf(u, 'air_quality')).state).toBe('ready');
    });

    it('is empty before any reading', async () => {
      const u = await user();
      await create(u, { kind: 'air_quality', place: PLACE });
      await h.db.execute(sql`DELETE FROM air_readings`);
      expect((await widgetOf(u, 'air_quality')).state).toBe('empty');
    });

    it('the job refreshes hourly for people active in the last day, and Refresh at once', async () => {
      const u = await user();
      await create(u, { kind: 'air_quality', place: PLACE });
      h.weatherFake.calls.air = 0;
      await job();
      expect(h.weatherFake.calls.air).toBe(0);
      expect((await u.post('/widgets/refresh')).status).toBe(202);
      expect(h.weatherFake.calls.air).toBe(1);
      later(HOUR + 1000);
      await job();
      expect(h.weatherFake.calls.air).toBe(2);
      later(26 * HOUR);
      await job();
      expect(h.weatherFake.calls.air).toBe(2);
    });

    it('a place without the widget is never asked for air', async () => {
      const u = await user();
      await create(u, { kind: 'weather', place: PLACE });
      await create(u, { kind: 'weather', place: LEEDS });
      await create(u, { kind: 'sunrise' });
      later(2 * HOUR);
      await job();
      expect((await u.post('/widgets/refresh')).status).toBe(202);
      expect(h.weatherFake.calls.air).toBe(0);
      expect(await rows(sql`SELECT 1 FROM air_readings`)).toHaveLength(0);

      await create(u, { kind: 'air_quality', place: LEEDS });
      expect(h.weatherFake.calls.air).toBe(1);
      expect(await rows(sql`SELECT lat::text AS lat FROM air_readings`)).toEqual([
        { lat: '53.80' },
      ]);
    });
  });

  describe('air and weather are apart', () => {
    async function both() {
      const u = await user();
      await create(u, { kind: 'weather', place: PLACE });
      await create(u, { kind: 'air_quality' });
      return u;
    }

    it.each([
      ['failing air', () => h.weatherFake.failAir(true), 'weather', 'air_quality'],
      ['paused air', () => h.weatherFake.pauseAir(HOUR), 'weather', 'air_quality'],
      ['failing weather', () => h.weatherFake.failAll(true), 'air_quality', 'weather'],
      ['paused weather', () => h.weatherFake.pauseSource(HOUR), 'air_quality', 'weather'],
    ] as const)('%s leaves the other ready', async (_name, breakIt, fine, broken) => {
      breakIt();
      const u = await both();
      expect((await widgetOf(u, fine)).state).toBe('ready');
      expect((await widgetOf(u, broken)).state).toBe('error');
      later(2 * HOUR);
      await job();
      expect((await widgetOf(u, fine)).state).toBe('ready');
    });

    it.each([
      ['open_meteo.forecast', 'air', 'forecast'],
      ['open_meteo.air_quality', 'forecast', 'air'],
    ] as const)(
      'a failure streak on %s backs the job off that source only',
      async (source, fetched, held) => {
        await both();
        await h.db.execute(sql`DELETE FROM widget_source_state`);
        await h.db
          .execute(sql`INSERT INTO widget_source_state (source, consecutive_failures, last_failure_at)
        VALUES (${source}, 3, ${NOW.toISOString()}::timestamptz)`);
        await h.db.execute(
          sql`UPDATE weather_readings SET fetched_at = fetched_at - interval '2 hours'`,
        );
        await h.db.execute(
          sql`UPDATE air_readings SET fetched_at = fetched_at - interval '2 hours'`,
        );
        Object.assign(h.weatherFake.calls, { forecast: 0, air: 0 });
        await job();
        expect([h.weatherFake.calls[fetched], h.weatherFake.calls[held]]).toEqual([1, 0]);
      },
    );

    it('a paused air source stores its own pause and audit line, never the weather one', async () => {
      const audited = () =>
        rows(sql`SELECT subject FROM audit_log WHERE action = 'air.quota_pause'`);
      const before = (await audited()).length;
      h.weatherFake.pauseAir(HOUR);
      await both();
      const paused = await rows(sql`SELECT key FROM flags
        WHERE key LIKE 'widgets.%_paused_until' AND value IS NOT NULL`);
      expect(paused).toEqual([{ key: 'widgets.air_paused_until' }]);
      expect((await audited()).slice(before)).toEqual([{ subject: 'open_meteo' }]);
      h.weatherFake.calls.air = 0;
      await air();
      expect(h.weatherFake.calls.air).toBe(0);
    });

    it.each([
      ['air', 'open_meteo.air_quality'],
      ['weather', 'open_meteo.forecast'],
    ] as const)('the summary names limit_reached for the %s pause only', async (key, source) => {
      await h.db.execute(sql`INSERT INTO widget_source_state (source, consecutive_failures)
        VALUES ('open_meteo.air_quality', 0), ('open_meteo.forecast', 0)`);
      await pause(key, new Date(NOW.getTime() + HOUR));
      const events: LogEvent[] = [];
      await emitSourceSummary(h.db, { log: (e) => void events.push(e) }, NOW);
      expect(events.filter((e) => e['cause'] === 'limit_reached').map((e) => e['source'])).toEqual([
        source,
      ]);
    });

    it.each([
      ['weather_readings', 'air_readings'],
      ['air_readings', 'weather_readings'],
    ])('a job pass whose %s writes fail still fills %s', async (broken, fine) => {
      const u = await both();
      await h.db.execute(sql`DELETE FROM weather_readings`);
      await h.db.execute(sql`DELETE FROM air_readings`);
      await h.db.execute(sql`CREATE OR REPLACE FUNCTION boom() RETURNS trigger AS
        $$ BEGIN RAISE EXCEPTION 'boom'; END $$ LANGUAGE plpgsql`);
      await h.db.execute(
        sql.raw(
          `CREATE TRIGGER boom BEFORE INSERT ON ${broken} FOR EACH ROW EXECUTE FUNCTION boom()`,
        ),
      );
      try {
        await job();
        expect(await rows(sql.raw(`SELECT 1 FROM ${fine}`))).toHaveLength(1);
        await h.db.execute(sql.raw(`DELETE FROM ${fine}`));
        expect((await u.post('/widgets/refresh')).status).toBe(202);
        expect(await rows(sql.raw(`SELECT 1 FROM ${fine}`))).toHaveLength(1);
      } finally {
        await h.db.execute(sql.raw(`DROP TRIGGER boom ON ${broken}`));
      }
    });
  });

  it('the purge drops air readings idle for seven days', async () => {
    const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
    await h.db.execute(sql`INSERT INTO air_readings (lat, lon, last_active_at)
      VALUES ('1.00', '1.00', ${ago(8)}::timestamptz), ('2.00', '2.00', ${ago(6)}::timestamptz)`);
    await widgetsPurgeJob({
      db: h.db,
      clock: h.clock,
      enqueue: async () => 'id',
      logger: quiet,
    })({}, ctx);
    expect(await rows(sql`SELECT lat::text AS lat FROM air_readings`)).toEqual([{ lat: '2.00' }]);
  });

  describe('headlines', () => {
    it('answers ready with nothing, once per person, and never a story', async () => {
      const u = await user();
      expect((await u.patch('/me', { newsTopics: ['money'] })).status).toBe(200);
      const w = await create(u, { kind: 'headlines', place: PLACE });
      expect(w).toMatchObject({ state: 'ready', figures: {} });
      expect(w.place).toBeUndefined();
      expect((await u.post('/widgets', { kind: 'headlines' })).status).toBe(409);
      // The first read starts the fetch, so the server now holds stories it could leak.
      const { topics } = await j(await u.get('/news/stories'));
      expect(topics[0].stories.length).toBeGreaterThan(0);
      for (const page of ['today', 'month']) {
        const text = await (await u.get(`/widgets?page=${page}`)).text();
        for (const s of topics[0].stories) {
          expect(text).not.toContain(s.headline);
          expect(text).not.toContain(s.url);
        }
      }
    });

    it.each([
      [true, false, 200],
      [false, true, 200],
      [false, false, 404],
    ])(
      '/news/stories with news %s and widgets.headlines %s is %i',
      async (news, widget, status) => {
        await setGlobalFlag(h.db, 'news', news);
        await setGlobalFlag(h.db, 'widgets.headlines', widget);
        try {
          const u = await user();
          expect((await u.get('/news/stories')).status).toBe(status);
          expect((await j(await u.get('/flags'))).flags.news).toBe(news);
        } finally {
          await setGlobalFlag(h.db, 'news', false);
          await setGlobalFlag(h.db, 'widgets.headlines', true);
        }
      },
    );
  });
});

describe('headlines without a news source', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness(undefined, { omitNews: true });
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });

  it('is off: not offered, not creatable, unavailable where owned, false in /flags', async () => {
    const u = await h.asUser('air-nonews@example.com');
    const offered = async () =>
      (await j(await u.get('/widgets/types'))).types.filter(
        (t: { kind: string; enabled: boolean }) => t.kind === 'headlines',
      );
    expect(await offered()).toEqual([]);
    expect((await u.post('/widgets', { kind: 'headlines' })).status).toBe(404);
    expect((await j(await u.get('/flags'))).flags['widgets.headlines']).toBe(false);

    await h.db.execute(sql`INSERT INTO widgets (user_id, kind, position, settings)
      VALUES (${u.userId}, 'headlines', 0, '{}'::jsonb)`);
    expect((await j(await u.get('/widgets'))).widgets).toMatchObject([
      { kind: 'headlines', state: 'unavailable' },
    ]);
    expect(await offered()).toMatchObject([{ enabled: false }]);
  });
});
