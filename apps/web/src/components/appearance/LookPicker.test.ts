import { createPinia, setActivePinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import { DESIGN_IDS } from '@desk/contracts';
import { useToast } from '@desk/ui';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLook } from '../../looks/boot.js';
import { availableDesigns, DESIGNS, showDesign } from '../../looks/registry.js';
import { THUMBS } from '../../looks/thumbs.js';
import { accentNudged } from '../../views/theme.js';

vi.mock('../../api/client.js', () => ({
  apiFetch: vi.fn(),
  ApiError: class extends Error {},
}));

const realLoad = DESIGNS.ledger.load;

async function setup(user: Record<string, unknown> = {}, props: Record<string, unknown> = {}) {
  const { apiFetch } = await import('../../api/client.js');
  const { useSessionStore } = await import('../../stores/session.js');
  const { default: AppearanceSettings } = await import('./AppearanceSettings.vue');
  vi.mocked(apiFetch).mockReset().mockResolvedValue({});
  const pinia = createPinia();
  setActivePinia(pinia);
  const session = useSessionStore();
  session.user = { id: 'u1', motionPreset: 'particles', ...user } as typeof session.user;
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp(AppearanceSettings, { theme: 'light', looks: true, ...props })
    .use(pinia)
    .mount(el);
  await nextTick();
  return { el, session, api: vi.mocked(apiFetch) };
}

const group = (el: HTMLElement, name: string) =>
  el.querySelector(`[role="radiogroup"][aria-label="${name}"]`);
const radios = (el: HTMLElement, name: string) => [
  ...(group(el, name)?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? []),
];
const values = (el: HTMLElement, name: string) => radios(el, name).map((i) => i.value);
const radio = (el: HTMLElement, name: string, value: string) =>
  radios(el, name).find((i) => i.value === value)!;
const checked = (el: HTMLElement, name: string) => radios(el, name).find((i) => i.checked)?.value;
const text = (el: HTMLElement) => el.textContent ?? '';

beforeAll(async () => {
  await import('./AppearanceSettings.vue');
}, 60_000);
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  DESIGNS.ledger.load = realLoad;
  showDesign('glassy');
  const { toasts, dismiss } = useToast();
  [...toasts].forEach((t) => dismiss(t.id));
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('LookPicker (dashboard looks)', () => {
  it('offers only the built designs, plus corners and spacing, at their defaults', async () => {
    const { el } = await setup();
    expect(values(el, 'Design')).toEqual(availableDesigns());
    expect(values(el, 'Corners')).toEqual(['own', 'square', 'round']);
    expect(values(el, 'Spacing')).toEqual(['comfortable', 'compact']);
    expect(checked(el, 'Design')).toBe('glassy');
    expect(checked(el, 'Corners')).toBe('own');
    expect(checked(el, 'Spacing')).toBe('comfortable');
  });

  it('reads a saved design that is not available as Glassy', async () => {
    const { load } = DESIGNS.chalkboard;
    DESIGNS.chalkboard.load = undefined; // as if not built
    const { el } = await setup({ design: 'chalkboard' });
    DESIGNS.chalkboard.load = load;
    expect(checked(el, 'Design')).toBe('glassy');
  });

  it('previews a pick at once and saves the changes once', async () => {
    const { el, session, api } = await setup();
    radio(el, 'Design', 'ledger').click();
    radio(el, 'Corners', 'square').click();
    radio(el, 'Spacing', 'compact').click();
    expect(session.user).toMatchObject({
      design: 'ledger',
      corners: 'square',
      spacing: 'compact',
    });
    expect(api).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(api).toHaveBeenCalledTimes(1);
    expect(JSON.parse((api.mock.calls[0]![1] as { body: string }).body)).toEqual({
      design: 'ledger',
      corners: 'square',
      spacing: 'compact',
    });
  });

  it('retries a design that failed to load when it is picked again, and says so', async () => {
    const load = vi.fn().mockRejectedValue(new Error('offline'));
    DESIGNS.ledger.load = load;
    const { el } = await setup({ design: 'ledger' });
    radio(el, 'Design', 'ledger').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(useToast().toasts.map((t) => t.text)).toEqual([
      'Could not load this design. Check your connection and try again.',
    ]);
  });

  it('does not reload the design already on screen', async () => {
    DESIGNS.ledger.load = () => Promise.resolve();
    await applyLook({ design: 'ledger' }, true);
    const load = vi.fn().mockResolvedValue(undefined);
    DESIGNS.ledger.load = load;
    const { el } = await setup({ design: 'ledger' });
    radio(el, 'Design', 'ledger').click();
    expect(load).not.toHaveBeenCalled();
  });

  it('draws a decorative thumbnail for every design, with no style attributes', async () => {
    expect(Object.keys(THUMBS).sort()).toEqual([...DESIGN_IDS].sort());
    expect(Object.values(THUMBS).join('')).not.toContain('style=');
    const { el } = await setup();
    for (const input of radios(el, 'Design')) {
      const svg = input.closest('label')!.querySelector('svg')!;
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.children.length).toBeGreaterThan(0);
    }
  });

  it('says a solid design has solid panels, in place of translucency and opacity', async () => {
    showDesign('ledger');
    const { el } = await setup({ design: 'ledger' });
    expect(text(el)).toContain('This design has solid panels.');
    expect(el.querySelector('[aria-label="Translucent panels"]')).toBeNull();
    expect(el.querySelector('[aria-label="Panel opacity"]')).toBeNull();
    expect(el.querySelector('[aria-label="Pause background motion"]')).not.toBeNull();
  });

  it('keeps translucency and opacity on a glass design', async () => {
    const { el } = await setup();
    expect(text(el)).not.toContain('This design has solid panels.');
    expect(el.querySelector('[aria-label="Translucent panels"]')).not.toBeNull();
    expect(el.querySelector('[aria-label="Panel opacity"]')).not.toBeNull();
  });

  it('hides the light-only motion colour on an always-dark design', async () => {
    showDesign('departures');
    const { el } = await setup();
    expect(group(el, 'Motion colour')).toBeNull();
  });

  it('adds the six scene backgrounds, each with a decorative thumbnail', async () => {
    const { el } = await setup({}, { eventHorizon: true });
    expect(values(el, 'Background motion')).toHaveLength(12);
    const scene = radio(el, 'Background motion', 'dunes').closest('label')!;
    const thumb = scene.querySelector('.desk-scene--thumb')!;
    expect(thumb.getAttribute('aria-hidden')).toBe('true');
  });

  it('says why a scene has no motion colour', async () => {
    const dunes = await setup({ motionPreset: 'dunes' });
    expect(group(dunes.el, 'Motion colour')).toBeNull();
    expect(text(dunes.el)).toContain('This background takes its colour from Background colour.');
    document.body.innerHTML = '';
    const daylight = await setup({ motionPreset: 'daylight' });
    expect(group(daylight.el, 'Motion colour')).toBeNull();
    expect(text(daylight.el)).toContain('Daylight has its own sky colours.');
  });

  it('shows none of it with the flag off', async () => {
    const { el } = await setup({ design: 'ledger', motionPreset: 'dunes' }, { looks: false });
    for (const name of ['Design', 'Corners', 'Spacing']) expect(group(el, name)).toBeNull();
    expect(values(el, 'Background motion')).not.toContain('dunes');
    expect(checked(el, 'Background motion')).toBe('none');
  });
});

describe('the "drawn darker" note over a sky with its own colours', () => {
  const NOTE = 'Drawn a little darker so bars stay visible.';

  it('follows the sky for a custom accent', async () => {
    const props = { colours: true };
    const plain = await setup({ accentCustom: '#0084f0' }, props);
    expect(text(plain.el)).not.toContain(NOTE);
    document.body.innerHTML = '';
    const sky = await setup({ accentCustom: '#0084f0', motionPreset: 'daylight' }, props);
    expect(text(sky.el)).toContain(NOTE);
  });

  it('shows for a preset accent that had to be nudged', async () => {
    accentNudged.value = true;
    const { el } = await setup({}, { colours: true });
    expect(text(el)).toContain(NOTE);
    accentNudged.value = false;
  });
});
