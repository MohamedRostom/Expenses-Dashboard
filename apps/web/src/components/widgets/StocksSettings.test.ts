import { createApp, h, nextTick, reactive } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StocksListingFiguresT, WidgetPatchT, WidgetT } from '@desk/contracts';

vi.mock('../../api/stocks.js', () => ({ searchStocks: vi.fn() }));
vi.mock('../../api/client.js', () => ({
  ApiError: class extends Error {
    code: string;
    status: number;
    constructor(code: string, message: string, status: number) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
}));

const listing = (ticker: string): StocksListingFiguresT => ({
  id: `${ticker}.US`,
  ticker,
  exchange: 'US',
  name: `${ticker} Inc`,
  unit: 'USD',
  status: 'ok',
  asOf: '2026-12-04',
  fetchedAt: '2026-12-04T21:00:00Z',
  closes: [['2026-12-04', 1_000_000]],
});
const widget = (tickers: string[]) =>
  ({
    id: 'w1',
    kind: 'stocks',
    position: 0,
    settings: { listings: tickers.map((t) => `${t}.US`), period: '6M' },
    state: 'ready',
    asOf: '2026-12-04T21:00:00Z',
    figures: { period: '6M', attribution: 'EODHD', listings: tickers.map(listing) },
  }) as WidgetT;

const flush = async () => {
  for (let i = 0; i < 5; i++) await nextTick();
};

async function mount(tickers: string[], patch = vi.fn().mockResolvedValue(undefined)) {
  const { default: StocksSettings } = await import('./StocksSettings.vue');
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp(StocksSettings, { widget: widget(tickers), patch }).mount(el);
  await flush();
  const btn = (name: string) =>
    el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  return { el, patch, btn };
}

describe('StocksSettings', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  it('moving patches the reordered ids, keeps the period, and announces it', async () => {
    const { el, patch, btn } = await mount(['AAPL', 'MSFT', 'GOOG']);
    btn('Move MSFT Inc up').click();
    await flush();
    expect(patch).toHaveBeenCalledWith({
      settings: { listings: ['MSFT.US', 'AAPL.US', 'GOOG.US'], period: '6M' },
    });
    expect(el.querySelector('[role="status"][aria-live="polite"]')!.textContent).toContain(
      'MSFT Inc moved to position 1 of 3',
    );
  });

  it('move up is disabled at the top, move down at the bottom', async () => {
    const { btn } = await mount(['AAPL', 'MSFT']);
    expect(btn('Move AAPL Inc up').disabled).toBe(true);
    expect(btn('Move MSFT Inc down').disabled).toBe(true);
    expect(btn('Move AAPL Inc down').disabled).toBe(false);
  });

  it('removes down to zero without refusing the last, and offers the picker', async () => {
    const { el, patch, btn } = await mount(['AAPL']);
    btn('Remove AAPL Inc').click();
    await flush();
    expect(patch).toHaveBeenCalledWith({ settings: { listings: [], period: '6M' } });
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.textContent).toContain('AAPL Inc removed');
  });

  it('with four held, add-more is refused with the limit copy and no picker', async () => {
    const { el } = await mount(['A', 'B', 'C', 'D']);
    expect(el.textContent).toContain('A stocks widget holds up to 4 listings.');
    expect(el.querySelector('input[type="search"], input[type="text"]')).toBeNull();
  });

  it('add-more appends the pick to the held ids', async () => {
    vi.useFakeTimers();
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({
      results: [
        { id: 'AAPL.US', ticker: 'AAPL', exchange: 'US', name: 'AAPL Inc', unit: 'USD' },
        { id: 'NEW.US', ticker: 'NEW', exchange: 'US', name: 'NEW Inc', unit: 'USD' },
      ],
    });
    const { el, patch } = await mount(['AAPL']);
    const input = el.querySelector('input')!;
    input.value = 'n';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(400);
    await flush();
    vi.useRealTimers();
    const rows = el.querySelectorAll<HTMLButtonElement>('[data-testid="listing-option"]');
    expect(rows[0]!.disabled).toBe(true); // already held
    rows[1]!.click();
    await flush();
    el.querySelector<HTMLButtonElement>('[data-testid="listing-add"]')!.click();
    await flush();
    expect(patch).toHaveBeenCalledWith({
      settings: { listings: ['AAPL.US', 'NEW.US'], period: '6M' },
    });
  });

  it('shows the write error by code when the patch fails', async () => {
    const { ApiError } = await import('../../api/client.js');
    const patch = vi
      .fn()
      .mockRejectedValue(
        new (ApiError as unknown as new (...a: unknown[]) => Error)(
          'not_found',
          'Vodafone is no longer available',
          404,
        ),
      );
    const { el, btn } = await mount(['AAPL', 'MSFT'], patch);
    btn('Remove AAPL Inc').click();
    await flush();
    expect(el.querySelector('[role="alert"]')!.textContent).toContain(
      'Vodafone is no longer available',
    );
  });

  it('after a successful add the picks are held: Add is disabled and a second click patches nothing', async () => {
    vi.useFakeTimers();
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({
      results: [{ id: 'NEW.US', ticker: 'NEW', exchange: 'US', name: 'NEW Inc', unit: 'USD' }],
    });
    const { default: StocksSettings } = await import('./StocksSettings.vue');
    const w = reactive(widget(['AAPL'])) as WidgetT;
    const patch = vi.fn(async (b: WidgetPatchT) => {
      w.settings = { ...w.settings, ...b.settings };
    });
    const el = document.createElement('div');
    document.body.appendChild(el);
    createApp({ render: () => h(StocksSettings, { widget: w, patch }) }).mount(el);
    await flush();
    const input = el.querySelector('input')!;
    input.value = 'n';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(400);
    await flush();
    vi.useRealTimers();
    el.querySelector<HTMLButtonElement>('[data-testid="listing-option"]')!.click();
    await flush();
    const add = () => el.querySelector<HTMLButtonElement>('[data-testid="listing-add"]')!;
    add().click();
    await flush();
    expect(patch).toHaveBeenCalledTimes(1);
    expect(add().disabled).toBe(true);
    add().click();
    await flush();
    expect(patch).toHaveBeenCalledTimes(1);
  });
});
