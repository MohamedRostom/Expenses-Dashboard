import { createApp, h, nextTick, reactive } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListingResultT } from '@desk/contracts';

vi.mock('../../api/stocks.js', () => ({ searchStocks: vi.fn() }));
vi.mock('../../api/client.js', () => ({
  ApiError: class extends Error {
    code: string;
    status: number;
    details: Record<string, unknown> | undefined;
    constructor(code: string, message: string, status: number, details?: Record<string, unknown>) {
      super(message);
      this.code = code;
      this.status = status;
      this.details = details;
    }
  },
}));

const L = (ticker: string, exchange: 'US' | 'LSE' = 'US', unit: 'USD' | 'GBX' = 'USD') =>
  ({
    id: `${ticker}.${exchange}`,
    ticker,
    exchange,
    name: `${ticker} Inc`,
    unit,
  }) as ListingResultT;
const AAPL = L('AAPL');
const FIVE = ['AAPL', 'MSFT', 'GOOG', 'AMZN', 'TSLA'].map((t) => L(t));

const flush = async () => {
  for (let i = 0; i < 5; i++) await nextTick();
};

async function mount(props: Record<string, unknown> = {}) {
  const { default: ListingPicker } = await import('./ListingPicker.vue');
  const onAdd = vi.fn();
  const el = document.createElement('div');
  document.body.appendChild(el);
  const state = reactive({ ...props });
  createApp({ render: () => h(ListingPicker, { onAdd, cap: 4, max: 4, ...state }) }).mount(el);
  const type = async (v: string) => {
    const input = el.querySelector('input')!;
    input.value = v;
    input.dispatchEvent(new Event('input'));
    await nextTick();
  };
  const search = async (v: string) => {
    await type(v);
    await vi.advanceTimersByTimeAsync(400);
    await flush();
  };
  const rows = () => [...el.querySelectorAll<HTMLButtonElement>('[data-testid="listing-option"]')];
  const addBtn = () => el.querySelector<HTMLButtonElement>('[data-testid="listing-add"]')!;
  return { el, onAdd, type, search, rows, addBtn, state };
}

describe('ListingPicker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('searches one character after the 400 ms debounce, once', async () => {
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({ results: [AAPL] });
    const { type, el } = await mount();
    await type('a');
    await vi.advanceTimersByTimeAsync(399);
    expect(api.searchStocks).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await flush();
    expect(api.searchStocks).toHaveBeenCalledTimes(1);
    expect(api.searchStocks).toHaveBeenCalledWith('a');
    for (const s of ['AAPL Inc', 'AAPL', 'US', 'USD']) expect(el.textContent).toContain(s);
  });

  it('drops a stale response', async () => {
    const api = await import('../../api/stocks.js');
    let first!: (v: { results: ListingResultT[] }) => void;
    vi.mocked(api.searchStocks)
      .mockImplementationOnce(() => new Promise((r) => (first = r)))
      .mockResolvedValueOnce({ results: [L('VOD', 'LSE', 'GBX')] });
    const { search, el } = await mount();
    await search('a');
    await search('vod');
    first({ results: [AAPL] });
    await flush();
    expect(el.textContent).toContain('VOD');
    expect(el.textContent).not.toContain('AAPL');
  });

  it('clearing the box clears the results, and drops an answer still in flight (FR-003)', async () => {
    const api = await import('../../api/stocks.js');
    let late!: (v: { results: ListingResultT[] }) => void;
    vi.mocked(api.searchStocks)
      .mockResolvedValueOnce({ results: [AAPL] })
      .mockImplementationOnce(() => new Promise((r) => (late = r)));
    const { search, type, rows } = await mount();
    await search('a');
    expect(rows()).toHaveLength(1);
    await type('');
    await flush();
    expect(rows()).toHaveLength(0);
    await search('b'); // request in flight
    await type('');
    late({ results: [AAPL] });
    await flush();
    expect(rows()).toHaveLength(0);
  });

  it.each([
    ['rate_limited', 429, 'Please wait a moment before searching again.'],
    ['source_paused', 503, 'Stock search is paused, try again later.'],
    ['source_unreachable', 502, 'Stock search is unavailable, try again later.'],
    ['feature_unavailable', 503, "Stock search isn't available on this server."],
    ['unauthenticated', 401, 'Session expired'],
  ])('branches copy on code %s', async (code, status, copy) => {
    const api = await import('../../api/stocks.js');
    const { ApiError } = await import('../../api/client.js');
    vi.mocked(api.searchStocks).mockRejectedValue(
      new (ApiError as unknown as new (c: string, m: string, s: number) => Error)(
        code,
        'x',
        status,
      ),
    );
    const { search, el } = await mount();
    await search('a');
    expect(el.textContent).toContain(copy);
  });

  it('says so when nothing matches', async () => {
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({ results: [] });
    const { search, el } = await mount();
    await search('zzz');
    expect(el.querySelector('[role="status"]')?.textContent).toContain(
      'No US or London listings found.',
    );
  });

  it('toggles up to four and refuses a fifth with visible copy', async () => {
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({ results: FIVE });
    const { search, rows, el } = await mount();
    await search('a');
    for (const r of rows().slice(0, 4)) r.click();
    await flush();
    expect(rows().filter((r) => r.getAttribute('aria-pressed') === 'true')).toHaveLength(4);
    expect(rows()[4]!.disabled).toBe(true);
    expect(el.textContent).toContain('Your list holds up to 4 companies.');
    rows()[0]!.click(); // untoggle frees a slot
    await flush();
    expect(rows()[4]!.disabled).toBe(false);
  });

  it('shows the list cap copy and refuses a pick when cap is 4 and max is 0', async () => {
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({ results: [AAPL] });
    const { search, rows, el, addBtn } = await mount({ cap: 4, max: 0 });
    await search('a');
    expect(el.textContent).toContain('Your list holds up to 4 companies.');
    expect(rows()[0]!.disabled).toBe(true);
    rows()[0]!.click();
    await flush();
    expect(addBtn().disabled).toBe(true);
  });

  it('Add is disabled with no pick or while busy, then emits the picks', async () => {
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({ results: [AAPL] });
    const { search, rows, addBtn, onAdd } = await mount();
    await search('a');
    expect(addBtn().disabled).toBe(true);
    rows()[0]!.click();
    await flush();
    expect(addBtn().disabled).toBe(false);
    addBtn().click();
    expect(onAdd).toHaveBeenCalledWith([AAPL]);
  });

  it('Add is disabled while the request is in flight', async () => {
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({ results: [AAPL] });
    const { search, rows, addBtn } = await mount({ busy: true });
    await search('a');
    rows()[0]!.click();
    await flush();
    expect(addBtn().disabled).toBe(true);
  });

  it('shows an excluded id as already held and disabled', async () => {
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({ results: [AAPL] });
    const { search, rows, el } = await mount({ exclude: ['AAPL.US'] });
    await search('a');
    expect(rows()[0]!.disabled).toBe(true);
    expect(el.textContent).toContain('Already on your list');
  });

  it('honours a smaller max (add-more with room for one)', async () => {
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({ results: FIVE });
    const { search, rows } = await mount({ max: 1 });
    await search('a');
    rows()[0]!.click();
    await flush();
    expect(rows()[1]!.disabled).toBe(true);
  });

  it('a pick that becomes held is dropped: Add is disabled and presses nothing', async () => {
    const api = await import('../../api/stocks.js');
    vi.mocked(api.searchStocks).mockResolvedValue({ results: [AAPL] });
    const { search, rows, addBtn, onAdd, state } = await mount();
    await search('a');
    rows()[0]!.click();
    await flush();
    expect(addBtn().disabled).toBe(false);
    state['exclude'] = ['AAPL.US']; // the parent saved: the pick is now held
    await flush();
    expect(addBtn().disabled).toBe(true);
    addBtn().click();
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe('stocksWriteError', () => {
  it.each([
    ['limit_reached', { reason: 'stocks_capacity' }, "This stock can't be added right now"],
    ['limit_reached', undefined, 'At most 8 widgets'],
    ['validation_failed', undefined, 'Search for the stock before adding it.'],
    ['not_found', undefined, 'api message'],
    ['source_paused', undefined, 'api message'],
    ['source_unreachable', undefined, 'api message'],
    ['conflict', undefined, 'api message'],
  ])('%s %j', async (code, details, copy) => {
    const { stocksWriteError } = await import('./ListingPicker.vue');
    const { ApiError } = await import('../../api/client.js');
    const err = new (ApiError as unknown as new (...a: unknown[]) => Error)(
      code,
      code === 'limit_reached' ? 'At most 8 widgets' : 'api message',
      409,
      details,
    );
    expect(stocksWriteError(err)).toContain(copy);
  });

  it('not_found shows the API message naming the stock (FR-015)', async () => {
    const { stocksWriteError } = await import('./ListingPicker.vue');
    const { ApiError } = await import('../../api/client.js');
    const err = new (ApiError as unknown as new (...a: unknown[]) => Error)(
      'not_found',
      'Vodafone is no longer available',
      404,
    );
    expect(stocksWriteError(err)).toBe('Vodafone is no longer available');
  });
});
