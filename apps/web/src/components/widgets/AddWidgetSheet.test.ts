import { createPinia, setActivePinia } from 'pinia';
import { createApp, h, nextTick } from 'vue';
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HiddenWidgetT, WidgetCreateT, WidgetKindT, WidgetTypeT } from '@desk/contracts';
import type { PanelErrorKind } from '../../utils/errors.js';

vi.mock('../../api/client.js', async (orig: () => Promise<Record<string, unknown>>) => ({
  ...(await orig()),
  apiFetch: vi.fn(async () => ({
    currencies: [
      { code: 'GBP', name: 'Pound' },
      { code: 'EUR', name: 'Euro' },
      { code: 'USD', name: 'Dollar' },
    ],
  })),
}));
vi.mock('../../api/stocks.js', () => ({
  searchStocks: vi.fn(async () => ({
    results: [{ id: 'AAPL.US', ticker: 'AAPL', exchange: 'US', name: 'Apple Inc', unit: 'USD' }],
  })),
}));
vi.mock('../../api/places.js', () => ({
  searchPlaces: vi.fn(async () => ({
    candidates: [
      {
        name: 'Manchester',
        admin1: 'England',
        country: 'United Kingdom',
        lat: 53.48,
        lon: -2.24,
        timeZone: 'Europe/London',
      },
    ],
  })),
  resolvePlace: vi.fn(),
}));

const type = (kind: WidgetTypeT['kind']): WidgetTypeT => ({
  kind,
  name: kind,
  description: `${kind} description`,
  enabled: true,
  needsPlace: false,
  settingsSchema: {},
});
const TYPES = (
  ['currency', 'weather', 'sunrise', 'spend_pace', 'fixed_costs', 'stocks', 'prayer_times'] as const
).map(type);

const flush = async () => {
  for (let i = 0; i < 5; i++) await nextTick();
  await new Promise((r) => setTimeout(r, 0));
  await nextTick();
};

async function mount(
  add: (b: WidgetCreateT) => Promise<void>,
  hasWeather = false,
  types = TYPES,
  typesError: PanelErrorKind | null = null,
  ownedKinds: WidgetKindT[] = [],
  hidden: HiddenWidgetT[] = [],
  show: (id: string) => Promise<void> = async () => {},
) {
  const { default: AddWidgetSheet } = await import('./AddWidgetSheet.vue');
  const { useSessionStore } = await import('../../stores/session.js');
  const pinia = createPinia();
  setActivePinia(pinia);
  (useSessionStore() as unknown as { user: unknown }).user = { defaultCurrency: 'GBP' };
  const el = document.createElement('div');
  document.body.appendChild(el);
  const onClose = vi.fn();
  const app = createApp({
    render: () =>
      h(AddWidgetSheet, {
        open: true,
        types,
        typesError,
        hasWeather,
        ownedKinds,
        add,
        hidden,
        show,
        onClose,
      }),
  }).use(pinia);
  app.mount(el);
  await flush();
  return { app, onClose };
}

const body = () => document.body;
const button = (text: string) =>
  [...body().querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === text,
  );
const addFor = (name: string) =>
  [...body().querySelectorAll('li')]
    .find((l) => l.textContent?.includes(`${name} description`))!
    .querySelector('button')!;

// Cold-importing the component graph takes several seconds under full parallel load and was
// being charged to the first test's 5 s timeout; warm the module cache once instead.
beforeAll(async () => {
  await import('./AddWidgetSheet.vue');
  await import('../../stores/session.js');
}, 60_000);

describe('AddWidgetSheet', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => (document.body.innerHTML = ''));

  it('lists the money widgets first: spend pace and fixed costs before currency and weather', async () => {
    await mount(vi.fn());
    const kinds = [...body().querySelectorAll('.desk-add-widget-item')].map((li) =>
      li.getAttribute('data-kind'),
    );
    expect(kinds).toEqual([
      'spend_pace',
      'fixed_costs',
      'currency',
      'weather',
      'sunrise',
      'prayer_times',
      'stocks',
    ]);
  });
  it('says so when no widget type is enabled, instead of an empty sheet', async () => {
    await mount(
      vi.fn(),
      false,
      TYPES.map((t) => ({ ...t, enabled: false })),
    );
    expect(body().querySelector('li')).toBeNull();
    expect(body().textContent).toContain('No widgets available yet');
  });

  it('a failed catalogue fetch shows the error by code, not "No widgets available yet"', async () => {
    await mount(vi.fn(), false, [], 'server_error');
    expect(body().textContent).toContain('Something went wrong');
    expect(body().textContent).not.toContain('No widgets available yet');
  });

  it('a 401 on the catalogue shows the sign-in prompt', async () => {
    await mount(vi.fn(), false, [], 'session_expired');
    expect(body().textContent).toContain('Session expired');
  });

  it('adds kinds that need nothing immediately', async () => {
    const add = vi.fn(async () => {});
    await mount(add);
    addFor('spend_pace').click();
    await flush();
    expect(add).toHaveBeenCalledWith({ kind: 'spend_pace' });
  });

  it('sunrise adds immediately when a weather widget exists', async () => {
    const add = vi.fn(async () => {});
    await mount(add, true);
    addFor('sunrise').click();
    await flush();
    expect(add).toHaveBeenCalledWith({ kind: 'sunrise' });
  });

  it('prayer times needs a place unless a weather widget has one', async () => {
    const add = vi.fn(async () => {});
    await mount(add);
    addFor('prayer_times').click();
    await flush();
    expect(add).not.toHaveBeenCalled();
    expect(body().querySelector('input')).not.toBeNull();
    document.body.innerHTML = '';
    await mount(add, true);
    addFor('prayer_times').click();
    await flush();
    expect(add).toHaveBeenCalledWith({ kind: 'prayer_times' });
  });

  it('currency opens a picker, disables the default, and adds the chosen codes', async () => {
    const add = vi.fn(async () => {});
    await mount(add);
    addFor('currency').click();
    await flush();
    expect(add).not.toHaveBeenCalled();
    const boxes = [...body().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.find((b) => b.value === 'GBP')?.disabled).toBe(true);
    expect(body().textContent).toContain('your default currency');
    boxes.find((b) => b.value === 'EUR')!.click();
    await flush();
    button('Add widget')!.click();
    await flush();
    expect(add).toHaveBeenCalledWith({ kind: 'currency', settings: { currencies: ['EUR'] } });
  });

  it('weather opens the place picker and adds with the chosen place', async () => {
    const add = vi.fn(async () => {});
    await mount(add);
    addFor('weather').click();
    await flush();
    const input = body().querySelector<HTMLInputElement>(
      'input[type="search"], input[type="text"]',
    )!;
    input.value = 'Manch';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(button('Manchester, England, United Kingdom')).toBeTruthy());
    button('Manchester, England, United Kingdom')!.click();
    await flush();
    expect(add).toHaveBeenCalledWith({
      kind: 'weather',
      place: expect.objectContaining({ name: 'Manchester' }),
    });
  });

  const ALL = [...TYPES, type('rain_uv'), type('countdown'), type('world_clock')];
  const fill = async (label: string, value: string) => {
    const input = [...body().querySelectorAll('label')]
      .find((l) => l.textContent!.includes(label))!
      .querySelector('input')!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();
  };

  it('countdown asks for its first date before adding', async () => {
    const add = vi.fn(async () => {});
    await mount(add, false, ALL);
    addFor('countdown').click();
    await flush();
    expect(add).not.toHaveBeenCalled();
    // The step's one main action, unlike the same form in settings.
    expect(button('Add widget')!.classList).toContain('primary');
    await fill('Name', 'Party');
    await fill('Date', '2150-02-02');
    body()
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(add).toHaveBeenCalledWith({
      kind: 'countdown',
      settings: { dates: [{ name: 'Party', date: '2150-02-02' }] },
    });
  });

  it('world clock asks for its first city, and sends no place or coordinates', async () => {
    const add = vi.fn(async () => {});
    await mount(add, true, ALL);
    addFor('world_clock').click();
    await flush();
    expect(body().querySelector('[data-testid="use-location"]')).toBeNull();
    await fill('Search for a place', 'Manch');
    await vi.waitFor(() => expect(button('Manchester, England, United Kingdom')).toBeTruthy());
    button('Manchester, England, United Kingdom')!.click();
    await flush();
    expect(add).toHaveBeenCalledWith({
      kind: 'world_clock',
      settings: { cities: [{ name: 'Manchester', timeZone: 'Europe/London' }] },
    });
  });

  it('rain and UV borrows the weather place, else asks for one', async () => {
    const add = vi.fn(async () => {});
    await mount(add, true, ALL);
    addFor('rain_uv').click();
    await flush();
    expect(add).toHaveBeenCalledWith({ kind: 'rain_uv' });
    document.body.innerHTML = '';
    add.mockClear();
    await mount(add, false, ALL);
    addFor('rain_uv').click();
    await flush();
    expect(add).not.toHaveBeenCalled();
    expect(body().querySelector('[data-testid="use-location"]')).not.toBeNull();
  });

  it('air quality borrows the weather place, else asks for one', async () => {
    const add = vi.fn(async () => {});
    const types = [...ALL, type('air_quality')];
    await mount(add, true, types);
    addFor('air_quality').click();
    await flush();
    expect(add).toHaveBeenCalledWith({ kind: 'air_quality' });
    document.body.innerHTML = '';
    add.mockClear();
    await mount(add, false, types);
    addFor('air_quality').click();
    await flush();
    expect(add).not.toHaveBeenCalled();
    expect(body().querySelector('[data-testid="use-location"]')).not.toBeNull();
  });

  it('top headlines is added at once', async () => {
    const add = vi.fn(async () => {});
    await mount(add, false, [...ALL, type('headlines')]);
    addFor('headlines').click();
    await flush();
    expect(add).toHaveBeenCalledWith({ kind: 'headlines' });
  });

  it('offers no kind this build does not know, and names a hidden one', async () => {
    const hidden = [
      { id: 'h1', kind: 'rain_uv' },
      { id: 'h2', kind: 'tide_times' },
    ] as unknown as HiddenWidgetT[];
    await mount(vi.fn(), false, [...TYPES, type('moon_phase' as never)], null, [], hidden);
    expect(body().querySelector('li[data-kind="moon_phase"]')).toBeNull();
    const names = [...body().querySelectorAll('.desk-add-widget-hidden .desk-add-widget-name')].map(
      (n) => n.textContent,
    );
    expect(names).toEqual(['Rain and UV', 'Tide times']);
  });

  it('shows the server message in an alert when adding fails', async () => {
    const { ApiError } = await import('../../api/client.js');
    const add = vi.fn(async () => {
      throw new ApiError('limit_reached', 'You can have 8 widgets.', 409);
    });
    await mount(add);
    addFor('spend_pace').click();
    await flush();
    expect(body().querySelector('[role="alert"]')?.textContent).toContain(
      'You can have 8 widgets.',
    );
  });

  it('stocks adds at once with no settings and no configure step', async () => {
    const add = vi.fn(async () => {});
    await mount(add);
    addFor('stocks').click();
    await flush();
    expect(add).toHaveBeenCalledWith({ kind: 'stocks' });
    expect(body().querySelector('input')).toBeNull();
  });

  it('the Stocks example reads its change in words, not a glyph', async () => {
    await mount(vi.fn());
    const li = [...body().querySelectorAll('li')].find((l) =>
      l.textContent?.includes('stocks description'),
    )!;
    expect(li.textContent).toContain('AAPL $188.50 USD up +0.8 %');
    expect(li.textContent).not.toContain('\u25B2');
  });

  it('a kind already on the dashboard says so in words and has no button; weather stays offered', async () => {
    await mount(vi.fn(), true, TYPES, null, ['currency', 'weather']);
    const li = (name: string) =>
      [...body().querySelectorAll('li')].find((l) =>
        l.textContent?.includes(`${name} description`),
      )!;
    expect(li('currency').textContent).toContain('Already on your dashboard');
    expect(li('currency').querySelector('button')).toBeNull();
    expect(li('weather').textContent).not.toContain('Already on your dashboard');
    expect(li('weather').querySelector('button')).toBeTruthy();
  });

  it('a kind_taken answer reads "You already have this widget."', async () => {
    const { ApiError } = await import('../../api/client.js');
    const add = vi.fn(async () => {
      throw new ApiError('kind_taken', 'x', 409);
    });
    await mount(add);
    addFor('stocks').click();
    await flush();
    expect(body().querySelector('[role="alert"]')?.textContent).toContain(
      'You already have this widget.',
    );
  });

  describe('hidden widgets', () => {
    const HIDDEN: HiddenWidgetT[] = [
      { id: 'h1', kind: 'weather', place: 'Paris' },
      { id: 'h2', kind: 'spend_pace' },
    ];
    const named = TYPES.map((t) => ({
      ...t,
      name: t.kind === 'weather' ? 'Weather' : t.kind === 'spend_pace' ? 'Spend pace' : t.name,
    }));
    const showButton = (label: string) =>
      body().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    const open = (
      show?: (id: string) => Promise<void>,
      add: (b: WidgetCreateT) => Promise<void> = vi.fn(),
      types = named,
      typesError: PanelErrorKind | null = null,
    ) => mount(add, false, types, typesError, ['weather', 'spend_pace'], HIDDEN, show);

    it('come first, each with its name, its place and a "Show on Month" button', async () => {
      await open();
      const rows = [...body().querySelectorAll('li')];
      expect(rows[0]!.textContent).toContain('Weather');
      expect(rows[0]!.textContent).toContain('Paris');
      expect(rows[0]!.querySelector('button')!.textContent?.trim()).toBe('Show on Month');
      expect(showButton('Show on Month: Weather, Paris')).not.toBeNull();
      expect(showButton('Show on Month: Spend pace')).not.toBeNull();
      expect(rows[0]!.closest('section')!.querySelector('h3')!.textContent).toBe(
        'Hidden from Month',
      );
    });

    it('a kind that is only hidden is not offered again and does not read "Already on your dashboard"', async () => {
      await open();
      const offered = [...body().querySelectorAll('.desk-add-widget-list [data-kind]')].map((li) =>
        li.getAttribute('data-kind'),
      );
      expect(offered).not.toContain('spend_pace');
      expect(offered).toContain('weather');
      expect(body().textContent).not.toContain('Already on your dashboard');
    });

    it('choosing one calls show with its id and closes the sheet', async () => {
      const show = vi.fn(async () => {});
      const { onClose } = await open(show);
      showButton('Show on Month: Weather, Paris').click();
      await flush();
      expect(show).toHaveBeenCalledWith('h1');
      expect(onClose).toHaveBeenCalled();
    });

    it('a failure is shown in the sheet, which stays open', async () => {
      const { ApiError } = await import('../../api/client.js');
      const { onClose } = await open(async () => {
        throw new ApiError('month_full', 'Month is full.', 409);
      });
      showButton('Show on Month: Spend pace').click();
      await flush();
      expect(body().querySelector('[role="alert"]')?.textContent).toBe('Month is full.');
      expect(onClose).not.toHaveBeenCalled();
    });

    it('a hidden weather widget counts for hasWeather, so Sunrise borrows its place', async () => {
      const add = vi.fn(async () => {});
      await open(undefined, add);
      addFor('sunrise').click();
      await flush();
      expect(add).toHaveBeenCalledWith({ kind: 'sunrise' });
    });

    it('are still offered when the catalogue failed', async () => {
      await open(undefined, vi.fn(), [], 'server_error');
      expect(showButton('Show on Month: Spend pace')).not.toBeNull();
      expect(body().textContent).toContain('Something went wrong');
    });
  });
});
