import { createApp, h, nextTick, shallowRef } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WidgetPatchT, WidgetT } from '@desk/contracts';
import ListSettings from './ListSettings.vue';

vi.mock('../../api/places.js', () => ({
  searchPlaces: vi.fn(async () => ({
    candidates: [
      {
        name: 'Tokyo',
        admin1: null,
        country: 'Japan',
        lat: 35.68,
        lon: 139.69,
        timeZone: 'Asia/Tokyo',
      },
    ],
  })),
  resolvePlace: vi.fn(),
}));

const tokyoPlace = {
  name: 'Tokyo',
  admin1: null,
  country: 'Japan',
  lat: 35.68,
  lon: 139.69,
  timeZone: 'Asia/Tokyo',
};

const flush = async () => {
  for (let i = 0; i < 6; i++) await nextTick();
};

type Settings = Record<string, unknown>;
async function mount(
  kind: 'countdown' | 'world_clock',
  settings: Settings,
  save?: (b: WidgetPatchT) => Promise<unknown>,
) {
  const widget = shallowRef({
    id: 'w',
    kind,
    settings,
    figures: { timeZone: 'Europe/London' },
  } as unknown as WidgetT);
  const patch = vi.fn(
    save ??
      (async (b: WidgetPatchT) => {
        widget.value = { ...widget.value, settings: b.settings! } as WidgetT;
      }),
  );
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp({ render: () => h(ListSettings, { widget: widget.value, patch }) }).mount(el);
  await flush();
  return { el, patch };
}

const date = (name: string, d = '2150-01-01') => ({ name, date: d });
const rows = (el: Element) => [...el.querySelectorAll('li')];
const remove = (el: Element, name: string) =>
  el.querySelector<HTMLButtonElement>(`button[aria-label="Remove ${name}"]`)!;
const field = (el: Element, label: string) =>
  [...el.querySelectorAll('label')]
    .find((l) => l.textContent!.includes(label))!
    .querySelector('input')!;
async function type(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await nextTick();
}
async function submit(el: Element) {
  el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await flush();
}
const alert = (el: Element) => el.querySelector('[role="alert"]')?.textContent ?? null;

afterEach(() => (document.body.innerHTML = ''));

describe('ListSettings: countdown', () => {
  it('lists every date, marks passed ones and names each Remove button', async () => {
    const { el } = await mount('countdown', {
      dates: [date('Trip'), date('Gone', '2000-01-01')],
    });
    expect(rows(el)).toHaveLength(2);
    expect(rows(el)[0]!.textContent).not.toContain('Passed');
    expect(rows(el)[1]!.textContent).toContain('Passed');
    expect(remove(el, 'Trip').textContent!.trim()).toBe('Remove');
  });

  it('adds a date, clears the form and puts focus back on the name', async () => {
    const { el, patch } = await mount('countdown', { dates: [date('Trip')] });
    expect(el.querySelector('button[type="submit"]')!.classList).toContain('secondary');
    await type(field(el, 'Name'), ' Party ');
    await type(field(el, 'Date'), '2150-02-02');
    await submit(el);
    expect(patch).toHaveBeenCalledWith({
      settings: { dates: [date('Trip'), date('Party', '2150-02-02')] },
    });
    expect(field(el, 'Name').value).toBe('');
    expect(document.activeElement).toBe(field(el, 'Name'));
  });

  it('drops the error once the field is edited', async () => {
    const { el } = await mount('countdown', { dates: [date('Trip')] });
    await submit(el);
    expect(alert(el)).toBe('Enter a name.');
    await type(field(el, 'Name'), 'P');
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.textContent).not.toContain('Enter a name.');
  });

  it.each([
    ['', '2150-02-02', 'Enter a name.'],
    ['x'.repeat(41), '2150-02-02', 'Use 40 characters or fewer.'],
    ['Party', '', 'Choose a date from 1900 to 2199.'],
    ['Party', '2200-01-01', 'Choose a date from 1900 to 2199.'],
    ['Trip', '2150-01-01', 'That date is already in the list.'],
  ])('refuses "%s" on "%s" without saving', async (name, when, message) => {
    const { el, patch } = await mount('countdown', { dates: [date('Trip')] });
    await type(field(el, 'Name'), name);
    await type(field(el, 'Date'), when);
    await submit(el);
    expect(alert(el)).toBe(message);
    expect(patch).not.toHaveBeenCalled();
  });

  it.each([
    ['', '2150-02-02', 'Name', 'Enter a name.'],
    ['Party', '', 'Date', 'Choose a date from 1900 to 2199.'],
    ['Trip', '2150-01-01', 'Date', 'That date is already in the list.'],
  ])('puts the error for "%s" on "%s" under the %s field and focuses it', async (...args) => {
    const [name, when, label, message] = args;
    const { el } = await mount('countdown', { dates: [date('Trip')] });
    await type(field(el, 'Name'), name);
    await type(field(el, 'Date'), when);
    await submit(el);
    const input = field(el, label);
    const described = input.getAttribute('aria-describedby');
    expect(described).not.toBeNull();
    expect(document.getElementById(described!)!.textContent).toBe(message);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(input);
    expect(el.querySelectorAll('[aria-invalid="true"]')).toHaveLength(1);
  });

  it('saves a pasted tab as a space', async () => {
    const { el, patch } = await mount('countdown', { dates: [date('Trip')] });
    await type(field(el, 'Name'), '\tLisbon\ttrip ');
    await type(field(el, 'Date'), '2150-02-02');
    await submit(el);
    expect(patch).toHaveBeenCalledWith({
      settings: { dates: [date('Trip'), date('Lisbon trip', '2150-02-02')] },
    });
  });

  it('shows the date in the figure face, and the words beside it in the system face', async () => {
    const { el } = await mount('countdown', { dates: [date('Gone', '2000-01-01')] });
    const figure = rows(el)[0]!.querySelector('.desk-list-num')!;
    expect(figure.textContent).toContain('2000');
    expect(figure.textContent).not.toContain('Passed');
  });

  it('keeps what was typed when the save fails', async () => {
    const { el } = await mount('countdown', { dates: [date('Trip')] }, () =>
      Promise.reject(new Error('no')),
    );
    await type(field(el, 'Name'), 'Party');
    await type(field(el, 'Date'), '2150-02-02');
    await submit(el);
    expect(field(el, 'Name').value).toBe('Party');
    expect(el.textContent).toContain('Something went wrong');
  });

  it('removes an entry and moves focus to the next Remove, then to the count', async () => {
    const { el } = await mount('countdown', { dates: [date('A'), date('B'), date('C')] });
    remove(el, 'B').focus();
    remove(el, 'B').click();
    await flush();
    expect(rows(el)).toHaveLength(2);
    expect(document.activeElement).toBe(remove(el, 'C'));
    remove(el, 'C').click();
    await flush();
    // One left: its Remove is off, so focus lands on the count, not on body.
    expect(remove(el, 'A').disabled).toBe(true);
    expect(el.textContent).toContain('remove the widget');
    expect(document.activeElement!.textContent).toContain('1 of 6 dates');
  });

  it('sends one change at a time, so a second click cannot undo the first', async () => {
    let done!: () => void;
    const { el, patch } = await mount(
      'countdown',
      { dates: [date('A'), date('B'), date('C')] },
      () => new Promise<void>((r) => (done = r)),
    );
    remove(el, 'A').click();
    remove(el, 'B').click();
    expect(patch).toHaveBeenCalledOnce();
    done();
  });

  it('at six hides the form, says why and keeps focus', async () => {
    const five = ['A', 'B', 'C', 'D', 'E'].map((n) => date(n));
    const { el } = await mount('countdown', { dates: five });
    await type(field(el, 'Name'), 'F');
    await type(field(el, 'Date'), '2150-02-02');
    await submit(el);
    expect(el.querySelector('form')).toBeNull();
    expect(el.textContent).toContain('Six is the most');
    expect(document.activeElement!.textContent).toContain('6 of 6 dates');
  });
});

describe('ListSettings: entries that share a name', () => {
  const uk = { name: 'Manchester', timeZone: 'Europe/London' };
  const us = { name: 'Manchester', timeZone: 'America/New_York' };

  it('names each Remove apart and removes the right one', async () => {
    const { el, patch } = await mount('world_clock', { cities: [uk, us] });
    remove(el, 'Manchester, America/New York').click();
    await flush();
    expect(patch).toHaveBeenCalledWith({ settings: { cities: [uk] } });
    expect(rows(el)).toHaveLength(1);
    expect(rows(el)[0]!.textContent).toContain('Europe/London');
    expect(rows(el)[0]!.querySelector('.desk-list-num')).toBeNull();
  });

  it('writes a time zone with spaces, not underscores', async () => {
    const { el } = await mount('world_clock', { cities: [us] });
    expect(rows(el)[0]!.textContent).toContain('America/New York');
    expect(rows(el)[0]!.textContent).not.toContain('_');
  });

  it('opens with a date it cannot read, saying so', async () => {
    const { el } = await mount('countdown', { dates: [date('Broken', 'soon')] });
    expect(rows(el)[0]!.textContent).toContain('not available');
  });
});

describe('ListSettings: world clock', () => {
  const york = { name: 'New York', timeZone: 'America/New_York' };
  async function pick(el: Element) {
    await type(el.querySelector('input')!, 'Tok');
    await vi.waitFor(() =>
      expect(el.querySelector('[data-testid="place-candidate"]')).not.toBeNull(),
    );
    el.querySelector<HTMLButtonElement>('[data-testid="place-candidate"]')!.click();
    await flush();
  }

  it('adds a searched city as a name and time zone only, with no device location', async () => {
    const { el, patch } = await mount('world_clock', { cities: [york] });
    expect(el.querySelector('[data-testid="use-location"]')).toBeNull();
    await pick(el);
    expect(patch).toHaveBeenCalledWith({
      settings: { cities: [york, { name: 'Tokyo', timeZone: 'Asia/Tokyo' }] },
    });
    // The search starts again, empty and focused.
    expect(el.querySelector('input')!.value).toBe('');
    expect(document.activeElement).toBe(el.querySelector('input'));
  });

  it.each([
    ['a control character', 'To\tkyo', 'To kyo'],
    ['an emoji at the limit', `${'a'.repeat(79)}\u{1F389}b`, `${'a'.repeat(79)}\u{1F389}`],
  ])('cleans a city name with %s', async (_n, sent, saved) => {
    const { searchPlaces } = await import('../../api/places.js');
    vi.mocked(searchPlaces).mockResolvedValueOnce({
      candidates: [{ ...tokyoPlace, name: sent }],
    });
    const { el, patch } = await mount('world_clock', { cities: [york] });
    await pick(el);
    expect(patch).toHaveBeenCalledWith({
      settings: { cities: [york, { name: saved, timeZone: 'Asia/Tokyo' }] },
    });
  });

  it('drops the "already in the list" message at the next change', async () => {
    const tokyo = { name: 'Tokyo', timeZone: 'Asia/Tokyo' };
    const { el } = await mount('world_clock', { cities: [tokyo, york] });
    await pick(el);
    expect(alert(el)).toBe('That city is already in the list.');
    remove(el, 'New York').click();
    await flush();
    expect(alert(el)).toBeNull();
  });

  it('refuses a city already in the list', async () => {
    const tokyo = { name: 'Tokyo', timeZone: 'Asia/Tokyo' };
    const { el, patch } = await mount('world_clock', { cities: [tokyo] });
    await pick(el);
    expect(alert(el)).toBe('That city is already in the list.');
    expect(patch).not.toHaveBeenCalled();
  });
});
