import { createApp, h, nextTick, reactive } from 'vue';
import type { Component, FunctionalComponent, SetupContext } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WidgetPatchT, WidgetT } from '@desk/contracts';

vi.mock('./PlacePicker.vue', () => ({
  default: ((_p: unknown, { emit }: Pick<SetupContext, 'emit'>) =>
    h('button', {
      'data-testid': 'fake-pick',
      onClick: () => emit('select', { name: 'Leeds' }),
    })) as FunctionalComponent,
}));

const zero = { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 };
const figures = {
  place: 'Manchester',
  lat: 53.48,
  lon: -2.24,
  placeTimeZone: 'Europe/London',
  showZone: false,
  method: 'muslim_world_league',
  asr: 'standard',
  shortNights: 'twilight_angle',
  offsets: zero,
};
const widget = (over: Record<string, unknown> = {}) =>
  ({ id: 'p', kind: 'prayer_times', settings: {}, state: 'ready', figures, ...over }) as WidgetT;

/** The file's single createApp call site (vue/one-component-per-file counts each call). */
const newApp = (c: Component, props: Record<string, unknown>) =>
  createApp({ render: () => h(c, props) });

async function mount(patch: (b: WidgetPatchT) => Promise<unknown>, w = widget()) {
  const { default: C } = await import('./PrayerSettings.vue');
  const props = reactive({ widget: w, patch });
  const el = document.createElement('div');
  document.body.appendChild(el);
  const app = newApp(C, props);
  app.mount(el);
  await nextTick();
  return { el, app, props };
}
const button = (el: HTMLElement, label: string) =>
  el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const later = (el: HTMLElement) => button(el, 'Fajr: 1 minute later');
const radio = (el: HTMLElement, value: string) =>
  el.querySelector<HTMLInputElement>(`input[value="${value}"]`)!;
const row = (el: HTMLElement, name: string) =>
  el.querySelector(`[data-prayer="${name}"]`)!.textContent!.replace(/\s+/g, ' ');
const settings = (over: object = {}, offsets: object = {}) => ({
  settings: {
    method: 'muslim_world_league',
    asr: 'standard',
    shortNights: 'twilight_angle',
    offsets: { ...zero, ...offsets },
    ...over,
  },
});
const flush = () => vi.advanceTimersByTimeAsync(400);

describe('PrayerSettings', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('shows today’s six times, with no buttons for Sunrise', async () => {
    const { el } = await mount(vi.fn());
    expect(el.querySelectorAll('[data-prayer]')).toHaveLength(6);
    expect(row(el, 'fajr')).toMatch(/Fajr ?\d\d:\d\d/);
    expect(el.querySelector('[data-prayer="sunrise"] button')).toBeNull();
  });

  it('sends ten quick presses once, with all four keys', async () => {
    const patch = vi.fn().mockResolvedValue(undefined);
    const { el } = await mount(patch);
    for (let i = 0; i < 10; i++) later(el).click();
    await nextTick();
    expect(row(el, 'fajr')).toContain('+10 min');
    expect(patch).not.toHaveBeenCalled();
    await flush();
    expect(patch.mock.calls).toEqual([[settings({}, { fajr: 10 })]]);
  });

  it('moves the preview and says so', async () => {
    const { el } = await mount(vi.fn().mockResolvedValue(undefined));
    const before = row(el, 'fajr').match(/\d\d:\d\d/)![0];
    later(el).click();
    later(el).click();
    await nextTick();
    const after = row(el, 'fajr').match(/\d\d:\d\d/)![0];
    const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    expect(mins(after) - mins(before)).toBe(2);
    expect(el.querySelector('[aria-live="polite"]')!.textContent).toBe(
      `Fajr ${after}, 2 minutes later`,
    );
    button(el, 'Fajr: 1 minute earlier').click();
    button(el, 'Fajr: 1 minute earlier').click();
    button(el, 'Fajr: 1 minute earlier').click();
    await nextTick();
    expect(row(el, 'fajr')).toContain('−1 min');
    expect(el.querySelector('[aria-live="polite"]')!.textContent).toContain('1 minute earlier');
  });

  it('goes back to the saved value and shows the error when a save fails', async () => {
    const patch = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('x'));
    const { el } = await mount(patch);
    radio(el, 'hanafi').click();
    await nextTick();
    later(el).click();
    await flush();
    expect(patch).toHaveBeenCalledTimes(2);
    expect(row(el, 'fajr')).toContain('0 min');
    expect(radio(el, 'hanafi').checked).toBe(true);
    expect(el.querySelector('[role="alert"]')!.textContent).toContain(
      "Couldn't save your prayer time settings",
    );
  });

  it('sends a choice made during a request after it, one at a time', async () => {
    let done!: () => void;
    const patch = vi
      .fn()
      .mockReturnValueOnce(new Promise<void>((r) => (done = r)))
      .mockResolvedValue(undefined);
    const { el } = await mount(patch);
    radio(el, 'hanafi').click();
    radio(el, 'moonsighting_committee').click();
    await nextTick();
    expect(patch).toHaveBeenCalledTimes(1);
    done();
    await vi.advanceTimersByTimeAsync(0);
    expect(patch.mock.calls[1]).toEqual([
      settings({ asr: 'hanafi', method: 'moonsighting_committee' }),
    ]);
    expect(radio(el, 'moonsighting_committee').checked).toBe(true);
  });

  it('tries what is waiting after a failure', async () => {
    let fail!: (e: Error) => void;
    const patch = vi
      .fn()
      .mockReturnValueOnce(new Promise((_r, j) => (fail = j)))
      .mockResolvedValue(undefined);
    const { el } = await mount(patch);
    radio(el, 'hanafi').click();
    radio(el, 'moonsighting_committee').click();
    await nextTick();
    fail(new Error('x'));
    await vi.advanceTimersByTimeAsync(0);
    expect(patch).toHaveBeenCalledTimes(2);
    expect(radio(el, 'hanafi').checked).toBe(true);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('stops at 60 minutes either way, keeping the buttons focusable', async () => {
    const patch = vi.fn().mockResolvedValue(undefined);
    const { el } = await mount(
      patch,
      widget({ settings: { offsets: { fajr: 60, isha: -60 } }, figures: undefined }),
    );
    expect(later(el).getAttribute('aria-disabled')).toBe('true');
    expect(later(el).disabled).toBe(false);
    expect(button(el, 'Isha: 1 minute earlier').getAttribute('aria-disabled')).toBe('true');
    later(el).click();
    button(el, 'Isha: 1 minute earlier').click();
    await flush();
    expect(patch).not.toHaveBeenCalled();
  });

  it('hides Short nights for the Moonsighting Committee', async () => {
    const { el } = await mount(vi.fn().mockResolvedValue(undefined));
    expect(el.textContent).toContain('Short nights');
    radio(el, 'moonsighting_committee').click();
    await nextTick();
    expect(el.textContent).not.toContain('Short nights');
  });

  it('keeps the choices, without times, when the widget has no figures', async () => {
    const { el } = await mount(vi.fn(), widget({ figures: undefined }));
    expect(radio(el, 'muslim_world_league').checked).toBe(true);
    expect(row(el, 'fajr')).not.toMatch(/\d\d:\d\d/);
    expect(el.querySelectorAll('[data-prayer] button')).toHaveLength(10);
  });

  it('gives each instance its own radio names', async () => {
    const a = await mount(vi.fn());
    const { default: C } = await import('./PrayerSettings.vue');
    const el = document.createElement('div');
    const two = () => [1, 2].map(() => h(C, { widget: widget(), patch: a.props.patch }));
    newApp(two as FunctionalComponent, {}).mount(el);
    const names = [...el.querySelectorAll<HTMLInputElement>('input[value="standard"]')].map(
      (i) => i.name,
    );
    expect(new Set(names).size).toBe(2);
  });

  it('moves to the new day after midnight in the place', async () => {
    vi.setSystemTime(new Date('2026-03-20T23:59:30Z'));
    const { el, app } = await mount(vi.fn());
    const before = row(el, 'fajr');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(row(el, 'fajr')).not.toBe(before);
    app.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('holds an option until the place save is answered, even a failed one', async () => {
    let fail!: (e: Error) => void;
    const patch = vi
      .fn()
      .mockReturnValueOnce(new Promise((_r, j) => (fail = j)))
      .mockResolvedValue(undefined);
    const { el } = await mount(patch);
    el.querySelector<HTMLButtonElement>('[data-testid="fake-pick"]')!.click();
    radio(el, 'hanafi').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(patch).toHaveBeenCalledTimes(1);
    fail(new Error('x'));
    await vi.advanceTimersByTimeAsync(0);
    expect(patch.mock.calls[1]).toEqual([settings({ asr: 'hanafi' })]);
    // The place picker still hears about its own failure.
    expect(el.querySelector('.desk-place-settings [role="alert"]')).not.toBeNull();
  });

  it('saves a waiting press when it goes away', async () => {
    const patch = vi.fn().mockResolvedValue(undefined);
    const { el, app } = await mount(patch);
    later(el).click();
    app.unmount();
    expect(patch.mock.calls).toEqual([[settings({}, { fajr: 1 })]]);
  });

  it('takes settings saved elsewhere, and sends a new place on its own', async () => {
    const patch = vi.fn().mockResolvedValue(undefined);
    const { el, props } = await mount(patch);
    props.widget = widget({ settings: { asr: 'hanafi' } });
    await nextTick();
    expect(radio(el, 'hanafi').checked).toBe(true);
    el.querySelector<HTMLButtonElement>('[data-testid="fake-pick"]')!.click();
    expect(patch.mock.calls).toEqual([[{ place: { name: 'Leeds' } }]]);
  });
});
