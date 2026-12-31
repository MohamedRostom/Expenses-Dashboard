import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { setGlobalFlag } from '@desk/db';
import { WIDGET_KINDS } from '@desk/core';
import { startHarness, type Harness } from './harness.js';
import { refreshReadings } from '../src/services/weather.js';

// Rain and UV, Countdown and World clock (docs/superpowers/specs/2026-12-30-new-widget-kinds-design.md).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function j(res: Response): Promise<any> {
  return res.json();
}

// The first day of the Open-Meteo fake's fixed forecast.
const NOW = new Date('2026-10-03T12:00:00Z');
const PLACE = {
  name: 'Manchester',
  admin1: 'England',
  country: 'United Kingdom',
  lat: 53.48,
  lon: -2.24,
  timeZone: 'Europe/London',
};
const DATES = [{ name: 'Lisbon trip', date: '2027-02-14' }];
const CITIES = [{ name: 'Tokyo', timeZone: 'Asia/Tokyo' }];

describe('new widget kinds', () => {
  let h: Harness;
  let n = 0;
  type User = Awaited<ReturnType<Harness['asUser']>>;
  const user = () => h.asUser(`nk-${n++}@example.com`);
  const run = () =>
    refreshReadings({ db: h.db, source: h.weatherFake, clock: h.clock, logger: { log: () => {} } });

  const widgetOf = async (u: User, kind: string) =>
    (await j(await u.get('/widgets'))).widgets.find((w: { kind: string }) => w.kind === kind);

  async function create(u: User, body: Record<string, unknown>) {
    const res = await u.post('/widgets', body);
    expect(res.status).toBe(201);
    return (await j(res)).widget;
  }

  /** Stores the place's reading; `daily` rewrites the fake's four days. */
  async function seedReading(
    opts: {
      daily?: (d: Record<string, unknown>) => Record<string, unknown>;
      fetchedAt?: Date;
      error?: string;
    } = {},
  ) {
    const f = await h.weatherFake.forecast(PLACE.lat, PLACE.lon, PLACE.timeZone);
    const daily = f.daily.map((d) => (opts.daily ?? ((x) => x))({ ...d }));
    await h.db.execute(sql`
      INSERT INTO weather_readings (lat, lon, time_zone, current, daily, fetched_at, last_active_at, error)
      VALUES (${PLACE.lat}, ${PLACE.lon}, ${PLACE.timeZone}, ${JSON.stringify(f.current)}::jsonb,
        ${JSON.stringify(daily)}::jsonb, ${(opts.fetchedAt ?? NOW).toISOString()},
        ${NOW.toISOString()}, ${opts.error ?? null})
      ON CONFLICT (lat, lon) DO UPDATE SET daily = EXCLUDED.daily,
        fetched_at = EXCLUDED.fetched_at, error = EXCLUDED.error`);
    h.weatherFake.calls.forecast = 0;
  }
  const oldShape = (d: Record<string, unknown>) => {
    delete d['rainChancePct'];
    delete d['uvIndex'];
    return d;
  };

  beforeAll(async () => {
    h = await startHarness();
    for (const k of WIDGET_KINDS) await setGlobalFlag(h.db, `widgets.${k}`, true);
  }, 120_000);
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    h.clock.set(NOW);
    await h.db.execute(sql`TRUNCATE widgets, places, weather_readings CASCADE`);
    h.weatherFake.calls.forecast = 0;
  });

  it('lists the three types with their names, descriptions and place need', async () => {
    const { types } = await j(await (await user()).get('/widgets/types'));
    expect(types.slice(-6, -3)).toMatchObject([
      {
        kind: 'rain_uv',
        name: 'Rain and UV',
        description: 'Chance of rain and UV index for a place.',
        needsPlace: true,
      },
      {
        kind: 'countdown',
        name: 'Countdown',
        description: 'Days left until dates you choose.',
        needsPlace: false,
      },
      {
        kind: 'world_clock',
        name: 'World clock',
        description: 'The time in cities you choose.',
        needsPlace: false,
      },
    ]);
  });

  describe('rain_uv', () => {
    it('fetches on create and answers today and the next three days', async () => {
      const w = await create(await user(), { kind: 'rain_uv', place: PLACE });
      expect(h.weatherFake.calls.forecast).toBe(1);
      expect(w.asOf).toBe('2026-10-03T23:00');
      expect(w.figures).toEqual({
        place: 'Manchester',
        days: [
          { date: '2026-10-03', rainChancePct: 70, uvIndex: 1.6 },
          { date: '2026-10-04', rainChancePct: 85, uvIndex: 1.2 },
          { date: '2026-10-05', rainChancePct: 40, uvIndex: 2.1 },
          { date: '2026-10-06', rainChancePct: 5, uvIndex: 2.8 },
        ],
        observedAt: '2026-10-03T23:00',
        attribution: 'Weather data by Open-Meteo.com',
      });
    });

    it("starts at today in the place's zone, just after its midnight", async () => {
      const u = await user();
      await h.db.execute(
        sql`UPDATE users SET time_zone = 'America/New_York' WHERE id = ${u.userId}`,
      );
      await create(u, { kind: 'rain_uv', place: PLACE });
      // 00:30 on 4 October in London; still the 3rd in UTC and for this person.
      h.clock.set(new Date('2026-10-03T23:30:00Z'));
      await seedReading({ fetchedAt: h.clock.now() });
      const w = await widgetOf(u, 'rain_uv');
      expect(w.figures.days.map((d: { date: string }) => d.date)).toEqual([
        '2026-10-04',
        '2026-10-05',
        '2026-10-06',
      ]);
      expect(w.figures.days[0]).toMatchObject({ rainChancePct: 85 });
    });

    it('is empty, or an error with its cause, when every stored day has passed', async () => {
      const u = await user();
      await create(u, { kind: 'rain_uv', place: PLACE });
      h.clock.set(new Date('2026-10-07T12:00:00Z'));
      await seedReading();
      const empty = await widgetOf(u, 'rain_uv');
      expect(empty.state).toBe('empty');
      expect(empty.figures).toBeUndefined();
      await seedReading({ error: 'source_unreachable' });
      expect(await widgetOf(u, 'rain_uv')).toMatchObject({
        state: 'error',
        cause: 'source_unreachable',
      });
    });

    it('keeps a null as null and does not fetch for it', async () => {
      await seedReading({ daily: (d) => ({ ...d, rainChancePct: null, uvIndex: null }) });
      const w = await create(await user(), { kind: 'rain_uv', place: PLACE });
      expect(w.figures.days[0]).toMatchObject({ rainChancePct: null, uvIndex: null });
      await run();
      expect(h.weatherFake.calls.forecast).toBe(0);
    });

    it('adding it at a place with a reading from before the change fetches it', async () => {
      await seedReading({ daily: oldShape });
      const w = await create(await user(), { kind: 'rain_uv', place: PLACE });
      expect(h.weatherFake.calls.forecast).toBe(1);
      expect(w.figures.days[0]).toMatchObject({ rainChancePct: 70, uvIndex: 1.6 });
    });

    it('a fresh reading without the fields is empty until the job fetches it', async () => {
      const u = await user();
      await create(u, { kind: 'rain_uv', place: PLACE });
      await seedReading({ daily: oldShape });
      const before = await widgetOf(u, 'rain_uv');
      expect(before.state).toBe('empty');
      expect(before.figures).toBeUndefined();
      await run();
      expect(h.weatherFake.calls.forecast).toBe(1);
      expect((await widgetOf(u, 'rain_uv')).state).toBe('ready');
      await run();
      expect(h.weatherFake.calls.forecast).toBe(1);
    });

    it('a reading without the fields and a failing source is an error with its cause', async () => {
      const u = await user();
      await create(u, { kind: 'rain_uv', place: PLACE });
      await seedReading({ daily: oldShape, error: 'source_unreachable' });
      expect(await widgetOf(u, 'rain_uv')).toMatchObject({
        state: 'error',
        cause: 'source_unreachable',
      });
    });

    it('is stale with staleSince after an hour, and keeps the cause while paused', async () => {
      const old = new Date(NOW.getTime() - 2 * 3600_000);
      const u = await user();
      await create(u, { kind: 'rain_uv', place: PLACE });
      await seedReading({ fetchedAt: old });
      const stale = await widgetOf(u, 'rain_uv');
      expect(stale.state).toBe('stale');
      expect(stale.figures.staleSince).toBe(old.toISOString());

      await h.db.execute(sql`
        INSERT INTO flags (key, description, default_on, value)
        VALUES ('widgets.weather_paused_until', 'test', false,
          ${JSON.stringify(new Date(NOW.getTime() + 3600_000).toISOString())}::jsonb)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      try {
        expect(await widgetOf(u, 'rain_uv')).toMatchObject({
          state: 'stale',
          cause: 'source_limit_reached',
        });
      } finally {
        await h.db.execute(
          sql`UPDATE flags SET value = NULL WHERE key = 'widgets.weather_paused_until'`,
        );
      }
    });

    it("borrows the first weather widget's place, and needs a place without one", async () => {
      const u = await user();
      const none = await u.post('/widgets', { kind: 'rain_uv' });
      expect(none.status).toBe(422);
      expect((await j(none)).error.details).toEqual({ place_id: 'place_required' });
      await create(u, { kind: 'weather', place: PLACE });
      expect((await create(u, { kind: 'rain_uv' })).place.name).toBe('Manchester');
    });

    it('fetches the new place when it is changed', async () => {
      const u = await user();
      const { id } = await create(u, { kind: 'rain_uv', place: PLACE });
      const res = await u.patch(`/widgets/${id}`, {
        place: { ...PLACE, name: 'Leeds', lat: 53.8, lon: -1.55 },
      });
      expect(res.status).toBe(200);
      expect((await j(res)).widget.figures.place).toBe('Leeds');
      expect(h.weatherFake.calls.forecast).toBe(2);
    });
  });

  it('lists a row of a kind it does not know as unavailable, beside the others', async () => {
    const u = await user();
    await create(u, { kind: 'countdown', settings: { dates: DATES } });
    await h.db.execute(sql`
      INSERT INTO widgets (user_id, kind, position, month_position, settings)
      VALUES (${u.userId}, 'tide_times', 1, 1, '{}'::jsonb),
        (${u.userId}, 'moon_phase', 2, NULL, '{}'::jsonb)`);
    for (const page of ['today', 'month']) {
      const res = await u.get(`/widgets?page=${page}`);
      expect(res.status).toBe(200);
      const { widgets, hidden } = await j(res);
      expect(widgets.slice(0, 2)).toMatchObject([
        { kind: 'countdown', state: 'ready' },
        { kind: 'tide_times', state: 'unavailable' },
      ]);
      if (page === 'month') expect(hidden).toMatchObject([{ kind: 'moon_phase' }]);
    }
    expect((await u.get('/widgets/types')).status).toBe(200);
  });

  it('stores no place for a kind that needs none, whatever is sent', async () => {
    const u = await user();
    const countPlaces = async () => {
      const rows = (await h.db.execute(
        sql`SELECT id FROM places WHERE user_id = ${u.userId}`,
      )) as unknown as unknown[];
      return rows.length;
    };
    const settings = { cities: CITIES };
    const w = await create(u, { kind: 'world_clock', settings, place: PLACE });
    expect(w.place).toBeUndefined();
    expect(await countPlaces()).toBe(0);

    for (const body of [{ place: PLACE }, { placeId: crypto.randomUUID() }]) {
      const res = await u.patch(`/widgets/${w.id}`, { settings, ...body });
      expect(res.status).toBe(200);
      expect((await j(res)).widget.place).toBeUndefined();
    }
    expect(await countPlaces()).toBe(0);
  });

  describe.each([
    ['countdown', 'dates', DATES, { name: 'x', date: '2027-02-30' }, 'dates.0.date'],
    ['world_clock', 'cities', CITIES, { name: 'x', timeZone: 'Nowhere' }, 'cities.0.timeZone'],
  ] as const)('%s', (kind, key, list, bad, path) => {
    it("answers its list and the person's time zone", async () => {
      const u = await user();
      await h.db.execute(sql`UPDATE users SET time_zone = 'Asia/Kolkata' WHERE id = ${u.userId}`);
      const w = await create(u, { kind, settings: { [key]: list } });
      expect(w).toMatchObject({ state: 'ready', asOf: NOW.toISOString() });
      expect(w.figures).toEqual({ [key]: list, timeZone: 'Asia/Kolkata' });
      expect(h.weatherFake.calls.forecast).toBe(0);
    });

    it('stores trimmed names on create and patch, and exports them', async () => {
      const u = await user();
      const padded = list.map((item) => ({ ...item, name: `  ${item.name} ` }));
      const w = await create(u, { kind, settings: { [key]: padded } });
      expect(w.settings).toEqual({ [key]: list });
      const res = await u.patch(`/widgets/${w.id}`, { settings: { [key]: padded } });
      expect((await j(res)).widget.settings).toEqual({ [key]: list });
      const doc = await j(await u.get('/me/export'));
      expect(doc.widgets).toMatchObject([{ kind, settings: { [key]: list } }]);
    });

    it('refuses bad settings with 422 and the field path', async () => {
      const u = await user();
      const missing = await u.post('/widgets', { kind });
      expect(missing.status).toBe(422);
      expect((await j(missing)).error.details).toHaveProperty([key]);
      const created = await u.post('/widgets', { kind, settings: { [key]: [bad] } });
      expect(created.status).toBe(422);
      expect((await j(created)).error.details).toHaveProperty([path]);
      const { id } = await create(u, { kind, settings: { [key]: list } });
      const patched = await u.patch(`/widgets/${id}`, { settings: { [key]: [] } });
      expect(patched.status).toBe(422);
      expect((await j(patched)).error.details).toHaveProperty([key]);
    });
  });

  it.each([
    ['rain_uv', { place: PLACE }],
    ['countdown', { settings: { dates: DATES } }],
    ['world_clock', { settings: { cities: CITIES } }],
  ] as const)('%s is one per person, and unavailable with its flag off', async (kind, body) => {
    const u = await user();
    await create(u, { kind, ...body });
    const again = await u.post('/widgets', { kind, ...body });
    expect(again.status).toBe(409);
    expect((await j(again)).error.code).toBe('kind_taken');
    await setGlobalFlag(h.db, `widgets.${kind}`, false);
    try {
      expect((await widgetOf(u, kind)).state).toBe('unavailable');
      expect((await (await user()).post('/widgets', { kind, ...body })).status).toBe(404);
    } finally {
      await setGlobalFlag(h.db, `widgets.${kind}`, true);
    }
  });
});
