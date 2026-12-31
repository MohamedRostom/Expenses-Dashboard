import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { resolveAllFlags, setGlobalFlag } from '@desk/db';
import { PrayerTimesFigures } from '@desk/contracts';
import { PRAYER_DEFAULTS, WIDGET_KINDS } from '@desk/core';
import { startHarness, type Harness } from './harness.js';
import { widgetsWeatherRefreshJob } from '../src/jobs/widgets-weather-refresh.js';

// Prayer times (docs/superpowers/specs/2026-12-31-prayer-times-design.md).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function j(res: Response): Promise<any> {
  return res.json();
}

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
const CAIRO = {
  name: 'Cairo',
  admin1: 'Cairo',
  country: 'Egypt',
  lat: 30.04,
  lon: 31.24,
  timeZone: 'Africa/Cairo',
};
const quiet = { log: () => {} };

describe('prayer times widget', () => {
  let h: Harness;
  let atStart: Record<string, boolean>;
  let n = 0;
  type User = Awaited<ReturnType<Harness['asUser']>>;

  async function user() {
    const u = await h.asUser(`prayer-${n++}@example.com`);
    await h.db.execute(
      sql`UPDATE users SET last_active_at = ${NOW.toISOString()}::timestamptz, time_zone = 'Europe/London' WHERE id = ${u.userId}`,
    );
    return u;
  }
  const job = () =>
    widgetsWeatherRefreshJob({
      db: h.db,
      source: h.weatherFake,
      clock: h.clock,
      enqueue: async () => 'id',
      logger: quiet,
    })({}, { updateProgress: async () => {} });
  const widgetOf = async (u: User, kind: string) =>
    (await j(await u.get('/widgets'))).widgets.find((w: { kind: string }) => w.kind === kind);
  async function create(u: User, body: Record<string, unknown>) {
    const res = await u.post('/widgets', body);
    expect(res.status).toBe(201);
    return (await j(res)).widget;
  }

  beforeAll(async () => {
    h = await startHarness();
    atStart = await resolveAllFlags(h.db, (await h.asUser('prayer-flags@example.com')).userId);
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
    Object.assign(h.weatherFake.calls, { forecast: 0, air: 0 });
  });

  it('migration 0030 switches the widget on', () => {
    expect(atStart['widgets.prayer_times']).toBe(true);
  });

  it('is offered last, with its settings and a place', async () => {
    const { types } = await j(await (await user()).get('/widgets/types'));
    expect(types.at(-1)).toMatchObject({
      kind: 'prayer_times',
      name: 'Prayer times',
      description: "The next prayer and the day's times for a place.",
      needsPlace: true,
      enabled: true,
      settingsSchema: { requiresPlace: true },
    });
  });

  it('answers ready with the place and every default filled in', async () => {
    const w = await create(await user(), { kind: 'prayer_times', place: PLACE });
    expect(w.state).toBe('ready');
    expect(w.settings).toEqual({});
    expect(PrayerTimesFigures.strict().parse(w.figures)).toEqual({
      place: 'Manchester',
      lat: 53.48,
      lon: -2.24,
      placeTimeZone: 'Europe/London',
      showZone: false,
      ...PRAYER_DEFAULTS,
    });
  });

  it('names no zone when the person’s is the same one spelt the old way', async () => {
    const u = await user();
    await h.db.execute(sql`UPDATE users SET time_zone = 'Asia/Calcutta' WHERE id = ${u.userId}`);
    const place = { ...PLACE, timeZone: 'Asia/Kolkata' };
    expect((await create(u, { kind: 'prayer_times', place })).figures.showZone).toBe(false);
  });

  it('patches the settings and the place, storing what was sent', async () => {
    const u = await user();
    const { id } = await create(u, { kind: 'prayer_times', place: PLACE });
    const settings = {
      method: 'moonsighting_committee',
      asr: 'hanafi',
      shortNights: 'middle_of_the_night',
      offsets: { fajr: -3 },
    };
    const res = await u.patch(`/widgets/${id}`, { settings, place: CAIRO });
    expect(res.status).toBe(200);
    const { widget } = await j(res);
    expect(widget.settings).toEqual(settings);
    expect(widget.figures).toMatchObject({
      ...settings,
      offsets: { ...PRAYER_DEFAULTS.offsets, fajr: -3 },
      place: 'Cairo',
      placeTimeZone: 'Africa/Cairo',
      showZone: true,
    });
  });

  it.each([
    [{ method: 'egyptian' }, 'method'],
    [{ offsets: { fajr: 61 } }, 'offsets.fajr'],
    [{ offsets: { sunrise: 1 } }, 'offsets.sunrise'],
    [{ volume: 1 }, 'volume'],
  ])('refuses %j with 422 on create and patch', async (settings, path) => {
    const u = await user();
    const bad = await u.post('/widgets', { kind: 'prayer_times', place: PLACE, settings });
    expect(bad.status).toBe(422);
    expect(Object.keys((await j(bad)).error.details)).toEqual([path]);
    const { id } = await create(u, { kind: 'prayer_times', place: PLACE });
    expect((await u.patch(`/widgets/${id}`, { settings })).status).toBe(422);
  });

  it("borrows the first weather widget's place, needs one without, and is one per person", async () => {
    const u = await user();
    const none = await u.post('/widgets', { kind: 'prayer_times' });
    expect(none.status).toBe(422);
    expect((await j(none)).error.details).toEqual({ place_id: 'place_required' });
    await create(u, { kind: 'weather', place: PLACE });
    expect((await create(u, { kind: 'prayer_times' })).place.name).toBe('Manchester');
    const again = await u.post('/widgets', { kind: 'prayer_times' });
    expect(again.status).toBe(409);
    expect((await j(again)).error.code).toBe('kind_taken');
  });

  it('is in the export with its settings and place', async () => {
    const u = await user();
    await create(u, { kind: 'prayer_times', place: PLACE, settings: { asr: 'hanafi' } });
    const body = await j(await u.get('/me/export'));
    expect(body.widgets).toMatchObject([
      { kind: 'prayer_times', settings: { asr: 'hanafi' }, place: { name: 'Manchester' } },
    ]);
  });

  describe('no weather calls', () => {
    it('for a place only prayer times uses: create, list, patch, refresh and the job', async () => {
      const u = await user();
      const { id } = await create(u, { kind: 'prayer_times', place: PLACE });
      expect((await u.get('/widgets')).status).toBe(200);
      expect((await u.patch(`/widgets/${id}`, { place: CAIRO })).status).toBe(200);
      expect((await u.post('/widgets/refresh')).status).toBe(202);
      h.clock.set(new Date(NOW.getTime() + 2 * HOUR));
      await job();
      expect(h.weatherFake.calls).toMatchObject({ forecast: 0, air: 0 });
    });

    it("on a refresh, leaving another person's reading at the same place alone", async () => {
      const b = await user();
      await create(b, { kind: 'weather', place: PLACE });
      const a = await user();
      await create(a, { kind: 'prayer_times', place: PLACE });
      h.weatherFake.calls.forecast = 0;
      const res = await a.post('/widgets/refresh');
      expect(res.status).toBe(202);
      expect(await j(res)).toEqual({ queued: 0 });
      expect((await widgetOf(b, 'weather')).state).toBe('ready');
      await job();
      expect(h.weatherFake.calls.forecast).toBe(0);
    });

    it('until weather is added at the same place, and again after it is removed', async () => {
      const u = await user();
      await create(u, { kind: 'prayer_times', place: PLACE });
      const weather = await create(u, { kind: 'weather', place: PLACE });
      expect(h.weatherFake.calls.forecast).toBe(1);
      expect(weather.state).toBe('ready');
      h.clock.set(new Date(NOW.getTime() + 2 * HOUR));
      await job();
      expect(h.weatherFake.calls.forecast).toBe(2);
      expect((await u.delete(`/widgets/${weather.id}`)).status).toBe(204);
      h.clock.set(new Date(NOW.getTime() + 4 * HOUR));
      await job();
      expect((await u.post('/widgets/refresh')).status).toBe(202);
      expect(h.weatherFake.calls.forecast).toBe(2);
      expect((await widgetOf(u, 'prayer_times')).state).toBe('ready');
    });
  });
});
