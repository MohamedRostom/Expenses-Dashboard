import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp, defineComponent, h } from 'vue';
import { createPinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toast, useToast } from '@desk/ui';
import type { StocksBoardT, StocksListingFiguresT } from '@desk/contracts';
import { ApiError } from '../api/client.js';
import { CAUSE_COPY } from '../components/widgets/cause-copy.js';
import * as api from '../api/stocks.js';
import { resetStockRemovals } from '../stores/stockRemovals.js';

vi.mock('../api/stocks.js', () => ({
  getStockList: vi.fn(),
  addToStockList: vi.fn(),
  removeFromStockList: vi.fn(),
  setStocksPeriod: vi.fn(),
  searchStocks: vi.fn(),
}));
// The picker has its own tests: a stub that reports its props and adds MSFT.US on click.
vi.mock('../components/widgets/ListingPicker.vue', async (orig) => ({
  ...(await orig<object>()),
  default: defineComponent({
    props: ['exclude', 'cap', 'max', 'busy'],
    emits: ['add'],
    setup:
      (p, { emit }) =>
      () =>
        h('div', { 'data-testid': 'picker', 'data-cap': p.cap, 'data-max': p.max }, [
          h('button', { 'data-testid': 'pick', onClick: () => emit('add', [{ id: 'MSFT.US' }]) }),
        ]),
  }),
}));

const L = (ticker: string, exchange: 'US' | 'LSE' = 'US'): StocksListingFiguresT => ({
  id: `${ticker}.${exchange}`,
  ticker,
  exchange,
  name: `${ticker} Inc`,
  unit: 'USD',
  status: 'ok',
  asOf: '2026-12-04',
  fetchedAt: '2026-12-04T21:00:00Z',
  closes: [
    ['2026-12-03', 1_000_000],
    ['2026-12-04', 1_100_000],
  ],
});
const board = (over: Partial<StocksBoardT> = {}): StocksBoardT => ({
  period: '1M',
  cap: 4,
  attribution: 'EODHD',
  listings: [L('AAPL'), L('VOD', 'LSE')],
  ...over,
});

// Timers are faked (setTimeout only): the undo toast waits 6 s and the tab polls every 5 min.
const flush = async () => {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(0);
};
const elapse = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
};
const UNDO_MS = 6000;
// Element.click() has detail 0, which the view reads as keyboard activation; a pointer click has detail 1.
const pointer = (el: Element) =>
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
const setVisibility = (v: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

let app: ReturnType<typeof createApp> | undefined;
async function mount() {
  const { default: StocksView } = await import('./StocksView.vue');
  const el = document.createElement('div');
  document.body.appendChild(el);
  app = createApp(StocksView).use(createPinia());
  app.mount(el);
  await flush();
  return el;
}
const q = <T extends Element>(sel: string) => document.body.querySelector<T>(sel);
const text = () => document.body.textContent ?? '';
const button = (re: RegExp) =>
  [...document.body.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    re.test(`${b.textContent ?? ''} ${b.getAttribute('aria-label') ?? ''}`),
  );
const addButton = () => button(/Add company/);

describe('StocksView', () => {
  beforeEach(() => {
    vi.resetAllMocks(); // also drops unused mockResolvedValueOnce values
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });
  afterEach(() => {
    app?.unmount();
    app = undefined;
    document.body.innerHTML = '';
    useToast().toasts.splice(0);
    resetStockRemovals();
    delete (document as { visibilityState?: unknown }).visibilityState;
    vi.useRealTimers();
  });

  it('shows a skeleton while loading', async () => {
    vi.mocked(api.getStockList).mockReturnValue(new Promise(() => {}));
    await mount();
    expect(q('[aria-busy="true"], .desk-skeleton, [data-kind="loading"]')).not.toBeNull();
    expect(q('ul.desk-stocks-grid')).toBeNull();
  });

  it('shows the empty state and Add company when the list is empty', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(board({ listings: [] }));
    await mount();
    expect(text()).toContain('No companies yet');
    expect(addButton()).toBeTruthy();
    expect(text()).not.toContain('Data by EODHD');
  });

  it('renders one panel per company in board order', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(board());
    await mount();
    const ul = q<HTMLUListElement>('ul.desk-stocks-grid')!;
    const items = [...ul.children];
    expect(items).toHaveLength(2);
    expect(items.every((li) => li.classList.contains('surface'))).toBe(true);
    expect(items[0]!.textContent).toContain('AAPL Inc');
    expect(items[1]!.textContent).toContain('VOD Inc');
    expect(text()).toContain('End-of-day closes, for information only.');
    expect(text()).toContain('Data by EODHD');
    expect(button(/Remove AAPL Inc/)).toBeTruthy();
    expect(q('[aria-label="Remove AAPL Inc"]')).not.toBeNull();
  });

  it('choosing 6M redraws all panels then saves', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(board());
    let done!: () => void;
    vi.mocked(api.setStocksPeriod).mockReturnValue(new Promise<void>((r) => (done = r)));
    await mount();
    const radio = [...document.body.querySelectorAll<HTMLInputElement>('input[type=radio]')].find(
      (i) => i.value === '6M',
    )!;
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
    await flush();
    // State moved before the save resolved: every panel shows 6M.
    // The fixture history is short, so the headline says "since ..."; the chart's label names the period.
    const labels = [...document.body.querySelectorAll('svg[role="img"]')].map(
      (d) => /^\S+ (\S+)/.exec(d.getAttribute('aria-label')!)?.[1],
    );
    expect(labels).toEqual(['6M', '6M']);
    expect(api.setStocksPeriod).toHaveBeenCalledWith('6M');
    done();
  });

  it('keeps the period and shows the error when the save fails', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(board());
    vi.mocked(api.setStocksPeriod).mockRejectedValue(
      new ApiError('feature_unavailable', 'nope', 503),
    );
    await mount();
    const radio = [...document.body.querySelectorAll<HTMLInputElement>('input[type=radio]')].find(
      (i) => i.value === '6M',
    )!;
    radio.dispatchEvent(new Event('change'));
    await flush();
    expect(q('[role="alert"]')?.textContent).toContain("isn't available on this server");
    expect(document.body.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toMatch(
      /^\S+ 6M/,
    );
  });

  it('adds picked companies and replaces the board', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(board());
    vi.mocked(api.addToStockList).mockResolvedValue(
      board({ listings: [L('AAPL'), L('VOD', 'LSE'), L('MSFT')] }),
    );
    await mount();
    addButton()!.click();
    await flush();
    expect(q('[data-testid="picker"]')!.getAttribute('data-cap')).toBe('4');
    expect(q('[data-testid="picker"]')!.getAttribute('data-max')).toBe('2');
    q<HTMLButtonElement>('[data-testid="pick"]')!.click();
    await flush();
    expect(api.addToStockList).toHaveBeenCalledWith(['MSFT.US']);
    expect(document.body.querySelectorAll('ul.desk-stocks-grid > li')).toHaveLength(3);
  });

  it('removes a company', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(board());
    vi.mocked(api.removeFromStockList).mockResolvedValue();
    await mount();
    q<HTMLButtonElement>('[aria-label="Remove AAPL Inc"]')!.click();
    await flush();
    expect(api.removeFromStockList).not.toHaveBeenCalled();
    await elapse(UNDO_MS);
    expect(api.removeFromStockList).toHaveBeenCalledWith('AAPL.US');
    const items = document.body.querySelectorAll('ul.desk-stocks-grid > li');
    expect(items).toHaveLength(1);
    expect(items[0]!.textContent).toContain('VOD Inc');
  });

  it('marks Add aria-disabled at the cap, names the reason, and ignores the click', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(
      board({ cap: 2, listings: [L('AAPL'), L('VOD', 'LSE')] }),
    );
    await mount();
    const add = addButton()!;
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.disabled).toBe(false); // stays focusable
    const note = document.getElementById(add.getAttribute('aria-describedby')!);
    expect(note?.textContent).toContain(
      'Your list is full: 2 companies. Remove one to add another.',
    );
    add.click();
    await flush();
    expect(q('[data-testid="picker"]')).toBeNull();
  });

  it('a remove during an in-flight add ends with the added companies and without the removed one', async () => {
    vi.mocked(api.getStockList).mockResolvedValueOnce(board({ cap: 5 }));
    let addDone!: (b: StocksBoardT) => void;
    vi.mocked(api.addToStockList).mockReturnValue(new Promise((r) => (addDone = r)));
    vi.mocked(api.removeFromStockList).mockResolvedValue();
    await mount();
    addButton()!.click();
    await flush();
    q<HTMLButtonElement>('[data-testid="pick"]')!.click();
    await flush();
    q<HTMLButtonElement>('[aria-label="Remove AAPL Inc"]')!.click();
    await flush();
    addDone(board({ cap: 5, listings: [L('AAPL'), L('VOD', 'LSE'), L('MSFT')] }));
    await flush();
    expect(document.body.querySelector('ul.desk-stocks-grid')!.textContent).not.toContain('AAPL');
    await elapse(UNDO_MS);
    const names = [...document.body.querySelectorAll('ul.desk-stocks-grid > li')].map(
      (li) => li.textContent,
    );
    expect(names).toHaveLength(2);
    expect(names.join('|')).toContain('MSFT Inc');
    expect(names.join('|')).toContain('VOD Inc');
    expect(names.join('|')).not.toContain('AAPL Inc');
  });

  it('two overlapping removes where the first fails end with the failed company back and the second gone', async () => {
    vi.mocked(api.getStockList)
      .mockResolvedValueOnce(board({ listings: [L('AAPL'), L('VOD', 'LSE'), L('MSFT')] }))
      .mockResolvedValueOnce(board({ listings: [L('AAPL'), L('MSFT')] }));
    let failFirst!: () => void;
    vi.mocked(api.removeFromStockList)
      .mockReturnValueOnce(
        new Promise<void>((_, rej) => (failFirst = () => rej(new ApiError('internal', 'x', 500)))),
      )
      .mockResolvedValueOnce();
    await mount();
    q<HTMLButtonElement>('[aria-label="Remove AAPL Inc"]')!.click();
    await flush();
    q<HTMLButtonElement>('[aria-label="Remove VOD Inc"]')!.click();
    await flush();
    await elapse(UNDO_MS);
    failFirst();
    await flush();
    const txt = [...document.body.querySelectorAll('ul.desk-stocks-grid > li')]
      .map((li) => li.textContent)
      .join('|');
    expect(txt).toContain('AAPL Inc');
    expect(txt).toContain('MSFT Inc');
    expect(txt).not.toContain('VOD Inc');
    expect(q('[role="alert"]')?.textContent).toContain('Failed to remove company.');
  });

  it('a failed single remove restores the panel with remove-specific copy', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(board());
    vi.mocked(api.removeFromStockList).mockRejectedValue(
      new ApiError('validation_failed', 'bad', 400),
    );
    await mount();
    q<HTMLButtonElement>('[aria-label="Remove AAPL Inc"]')!.click();
    await flush();
    await elapse(UNDO_MS);
    expect(document.body.querySelectorAll('ul.desk-stocks-grid > li')).toHaveLength(2);
    const alert = q('[role="alert"]')?.textContent ?? '';
    expect(alert).toContain('Failed to remove company.');
    expect(alert).not.toContain('Search for the stock');
  });

  it('a remove started while the re-read GET is pending stays removed (F3)', async () => {
    vi.mocked(api.getStockList).mockResolvedValueOnce(
      board({ listings: [L('AAPL'), L('VOD', 'LSE'), L('MSFT')] }),
    );
    let reread!: (b: StocksBoardT) => void;
    vi.mocked(api.getStockList).mockReturnValueOnce(new Promise((r) => (reread = r)));
    vi.mocked(api.getStockList).mockResolvedValueOnce(board({ listings: [] })); // the next settle's read
    vi.mocked(api.removeFromStockList).mockResolvedValueOnce().mockResolvedValueOnce();
    let third!: () => void;
    vi.mocked(api.removeFromStockList).mockReturnValueOnce(new Promise<void>((r) => (third = r)));
    await mount();
    q<HTMLButtonElement>('[aria-label="Remove AAPL Inc"]')!.click();
    q<HTMLButtonElement>('[aria-label="Remove VOD Inc"]')!.click();
    await flush();
    await elapse(UNDO_MS); // both deletes settle; the re-read GET is now pending
    q<HTMLButtonElement>('[aria-label="Remove MSFT Inc"]')!.click();
    await flush();
    await elapse(UNDO_MS); // the third delete is in flight
    reread(board({ listings: [L('MSFT')] })); // stale: the server had not yet seen the third remove
    await flush();
    expect(document.body.querySelectorAll('ul.desk-stocks-grid > li')).toHaveLength(0);
    third();
    await flush();
    expect(document.body.querySelectorAll('ul.desk-stocks-grid > li')).toHaveLength(0);
  });

  it('a remove answered 404 (gone elsewhere) keeps the panel gone and shows no error (F4)', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(board());
    vi.mocked(api.removeFromStockList).mockRejectedValue(new ApiError('not_found', 'gone', 404));
    await mount();
    q<HTMLButtonElement>('[aria-label="Remove AAPL Inc"]')!.click();
    await flush();
    await elapse(UNDO_MS);
    expect(api.removeFromStockList).toHaveBeenCalledOnce();
    const txt = q('ul.desk-stocks-grid')!.textContent;
    expect(txt).not.toContain('AAPL Inc');
    expect(txt).toContain('VOD Inc');
    expect(q('[role="alert"]')).toBeNull();
  });

  it('after a remove, focus moves to the next panel Remove, else the previous, else Add company (F5)', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(
      board({ listings: [L('AAPL'), L('VOD', 'LSE'), L('MSFT')] }),
    );
    vi.mocked(api.removeFromStockList).mockResolvedValue();
    await mount();
    const rm = (n: string) => q<HTMLButtonElement>(`[aria-label="Remove ${n} Inc"]`)!;
    rm('VOD').focus();
    pointer(rm('VOD'));
    await flush();
    expect(document.activeElement).toBe(rm('MSFT')); // next
    rm('MSFT').focus();
    pointer(rm('MSFT'));
    await flush();
    expect(document.activeElement).toBe(rm('AAPL')); // no next: previous
    rm('AAPL').focus();
    pointer(rm('AAPL'));
    await flush();
    expect(document.activeElement).toBe(addButton()); // none left
  });

  it.each([
    ['list_full', {}, 409, 'Your list is full'],
    ['limit_reached', { reason: 'stocks_capacity' }, 429, "can't be added right now"],
    ['source_paused', {}, 503, 'paused-msg'],
    ['source_unreachable', {}, 503, 'unreach-msg'],
    ['feature_unavailable', {}, 503, "isn't available on this server"],
    ['not_found', {}, 404, 'notfound-msg'],
  ] as const)('shows copy per add error code: %s', async (code, details, status, expected) => {
    vi.mocked(api.getStockList).mockResolvedValue(board());
    const msg =
      code === 'source_paused'
        ? 'paused-msg'
        : code === 'source_unreachable'
          ? 'unreach-msg'
          : code === 'not_found'
            ? 'notfound-msg'
            : 'server words';
    vi.mocked(api.addToStockList).mockRejectedValue(
      new ApiError(code, msg, status, details as Record<string, unknown>),
    );
    await mount();
    addButton()!.click();
    await flush();
    q<HTMLButtonElement>('[data-testid="pick"]')!.click();
    await flush();
    expect(q('[role="alert"]')?.textContent).toContain(expected);
  });

  it('shows the source cause as a status line', async () => {
    vi.mocked(api.getStockList).mockResolvedValue(board({ cause: 'source_unreachable' }));
    await mount();
    const line = [...document.body.querySelectorAll('[role="status"]')].find((s) =>
      s.textContent?.includes(CAUSE_COPY.source_unreachable),
    );
    expect(line).toBeTruthy();
  });

  describe('undo on remove (T059)', () => {
    const rmAapl = () => q<HTMLButtonElement>('[aria-label="Remove AAPL Inc"]')!;
    const items = () => [...document.body.querySelectorAll('ul.desk-stocks-grid > li')];
    function mountToast() {
      const host = document.createElement('div');
      document.body.appendChild(host);
      createApp(Toast).mount(host);
    }
    beforeEach(() => {
      vi.mocked(api.getStockList).mockResolvedValue(board());
      vi.mocked(api.removeFromStockList).mockResolvedValue();
    });

    const expire = async (i: number) => {
      useToast().dismiss(useToast().toasts[i]!.id);
      await flush();
    };

    it('an expiring toast that holds focus hands it to the next panel', async () => {
      mountToast();
      await mount();
      rmAapl().click();
      await flush();
      expect(document.activeElement?.hasAttribute('data-toast-undo')).toBe(true);
      await expire(0);
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove VOD Inc');
    });

    it('an expiring toast leaves focus alone when the user has moved on', async () => {
      mountToast();
      await mount();
      rmAapl().click();
      await flush();
      (document.activeElement as HTMLElement).blur();
      await expire(0);
      expect(document.activeElement).toBe(document.body);
    });

    it("one removal's expiring toast leaves focus on another's Undo", async () => {
      mountToast();
      await mount();
      rmAapl().click();
      await flush();
      q<HTMLButtonElement>('[aria-label="Remove VOD Inc"]')!.click();
      await flush();
      const second = document.activeElement;
      expect(second?.getAttribute('data-toast-undo')).toBe(String(useToast().toasts[1]!.id));
      await expire(0);
      expect(document.activeElement).toBe(second);
    });

    it('sends the delete only after six seconds', async () => {
      await mount();
      rmAapl().click();
      await elapse(UNDO_MS - 1);
      expect(api.removeFromStockList).not.toHaveBeenCalled();
      expect(items()).toHaveLength(1);
      await elapse(1);
      expect(api.removeFromStockList).toHaveBeenCalledExactlyOnceWith('AAPL.US');
    });

    it('pagehide inside the window sends the delete and closes the toast', async () => {
      mountToast();
      await mount();
      rmAapl().click();
      await flush();
      expect(document.body.textContent).toContain('Removed AAPL Inc');
      window.dispatchEvent(new Event('pagehide'));
      await flush();
      expect(api.removeFromStockList).toHaveBeenCalledExactlyOnceWith('AAPL.US');
      expect(useToast().toasts).toHaveLength(0); // the DOM node lingers through its leave transition
      await elapse(UNDO_MS * 2);
      expect(api.removeFromStockList).toHaveBeenCalledTimes(1);
    });

    it('Undo then pagehide sends nothing', async () => {
      mountToast();
      await mount();
      rmAapl().click();
      await flush();
      q<HTMLButtonElement>('[data-toast-undo]')!.click();
      await flush();
      window.dispatchEvent(new Event('pagehide'));
      await elapse(UNDO_MS * 2);
      expect(api.removeFromStockList).not.toHaveBeenCalled();
    });

    it('the DELETE is sent with keepalive so it outlives the page', async () => {
      const real = await vi.importActual<typeof api>('../api/stocks.js');
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
      vi.stubGlobal('fetch', fetchMock);
      try {
        await real.removeFromStockList('AAPL.US');
      } finally {
        vi.unstubAllGlobals();
      }
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(String(url)).toContain('/stocks/list/AAPL.US');
      expect(init).toMatchObject({ method: 'DELETE', keepalive: true });
    });

    it('Undo sends nothing and puts the panel back in its place', async () => {
      mountToast();
      await mount();
      rmAapl().click();
      await flush();
      expect(document.body.textContent).toContain('Removed AAPL Inc');
      q<HTMLButtonElement>('[data-toast-undo]')!.click();
      await elapse(UNDO_MS * 2);
      expect(api.removeFromStockList).not.toHaveBeenCalled();
      expect(items()[0]!.textContent).toContain('AAPL Inc');
      expect(items()).toHaveLength(2);
    });

    it('hovering past six seconds and then Undo sends nothing', async () => {
      mountToast();
      await mount();
      rmAapl().click();
      await flush();
      q('.desk-toast')!.dispatchEvent(new MouseEvent('mouseenter'));
      await elapse(UNDO_MS * 3);
      expect(api.removeFromStockList).not.toHaveBeenCalled();
      q<HTMLButtonElement>('[data-toast-undo]')!.click();
      await elapse(UNDO_MS * 2);
      expect(api.removeFromStockList).not.toHaveBeenCalled();
      expect(items()).toHaveLength(2);
    });

    it('an add during the window keeps the pending panel hidden', async () => {
      vi.mocked(api.addToStockList).mockResolvedValue(
        board({ listings: [L('AAPL'), L('VOD', 'LSE'), L('MSFT')] }),
      );
      await mount();
      rmAapl().click();
      await flush();
      addButton()!.click();
      await flush();
      q<HTMLButtonElement>('[data-testid="pick"]')!.click();
      await flush();
      expect(
        items()
          .map((li) => li.textContent)
          .join('|'),
      ).not.toContain('AAPL Inc');
      expect(items()).toHaveLength(2);
    });

    it('a reload during the window keeps the pending panel hidden', async () => {
      await mount();
      rmAapl().click();
      await flush();
      setVisibility('visible');
      await flush();
      expect(api.getStockList).toHaveBeenCalledTimes(2);
      expect(items()).toHaveLength(1);
    });

    it('a view mounted afresh during the window hides it too, and the first delete still goes out', async () => {
      await mount();
      rmAapl().click();
      await flush();
      app!.unmount();
      await mount();
      expect(items()).toHaveLength(1);
      expect(items()[0]!.textContent).toContain('VOD Inc');
      await elapse(UNDO_MS);
      expect(api.removeFromStockList).toHaveBeenCalledExactlyOnceWith('AAPL.US');
    });

    it('a deleted id that a stale board still lists does not count toward the cap', async () => {
      const two = board({ cap: 2, listings: [L('AAPL'), L('VOD', 'LSE')] });
      vi.mocked(api.getStockList).mockResolvedValue(two); // the re-read after two overlapping deletes is stale
      let first!: () => void;
      vi.mocked(api.removeFromStockList)
        .mockReturnValueOnce(new Promise<void>((r) => (first = r)))
        .mockResolvedValueOnce();
      await mount();
      rmAapl().click();
      q<HTMLButtonElement>('[aria-label="Remove VOD Inc"]')!.click();
      await elapse(UNDO_MS); // the first delete is still open, the second is done
      first();
      await flush();
      expect(items()).toHaveLength(0);
      expect(addButton()!.getAttribute('aria-disabled')).toBeNull();
    });

    it('a name with a double quote still gets focus back after Undo', async () => {
      const q2 = { ...L('AAPL'), name: 'A"B \\ Inc' };
      vi.mocked(api.getStockList).mockResolvedValue(board({ listings: [q2, L('VOD', 'LSE')] }));
      mountToast();
      await mount();
      const rm = () => button(/Remove A"B/)!;
      rm().click();
      await flush();
      q<HTMLButtonElement>('[data-toast-undo]')!.click();
      await flush();
      expect(document.activeElement).toBe(rm());
    });

    it('a reload that was pending when an add finished does not hide the added panel', async () => {
      let stale!: (b: StocksBoardT) => void;
      vi.mocked(api.getStockList)
        .mockResolvedValueOnce(board())
        .mockReturnValueOnce(new Promise((r) => (stale = r)));
      vi.mocked(api.addToStockList).mockResolvedValue(
        board({ listings: [L('AAPL'), L('VOD', 'LSE'), L('MSFT')] }),
      );
      await mount();
      setVisibility('visible'); // the reload GET is now pending
      await flush();
      addButton()!.click();
      await flush();
      q<HTMLButtonElement>('[data-testid="pick"]')!.click();
      await flush();
      expect(items()).toHaveLength(3);
      stale(board()); // read before the add
      await flush();
      expect(items()).toHaveLength(3);
    });

    it('a pending removal still counts toward the cap', async () => {
      vi.mocked(api.getStockList).mockResolvedValue(
        board({ cap: 2, listings: [L('AAPL'), L('VOD', 'LSE')] }),
      );
      await mount();
      rmAapl().click();
      await flush();
      expect(addButton()!.getAttribute('aria-disabled')).toBe('true');
      await elapse(UNDO_MS);
      expect(addButton()!.getAttribute('aria-disabled')).toBeNull();
    });

    it('a failed delete restores the panel and shows the error', async () => {
      vi.mocked(api.removeFromStockList).mockRejectedValue(new ApiError('internal', 'x', 500));
      await mount();
      rmAapl().click();
      await elapse(UNDO_MS);
      expect(items()).toHaveLength(2);
      expect(q('[role="alert"]')?.textContent).toContain('Failed to remove company.');
    });

    it('keyboard activation focuses Undo, and a pointer click does not', async () => {
      mountToast();
      await mount();
      rmAapl().click(); // detail 0
      await flush();
      expect(document.activeElement).toBe(q('[data-toast-undo]'));
      // Focus holds the timer: the toast is still there well past six seconds.
      document.activeElement!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      await elapse(UNDO_MS * 2);
      expect(api.removeFromStockList).not.toHaveBeenCalled();
    });

    it('a pointer click does not move focus to Undo', async () => {
      mountToast();
      await mount();
      pointer(rmAapl());
      await flush();
      expect(document.activeElement).not.toBe(q('[data-toast-undo]'));
    });

    it('after keyboard Undo, focus returns to the restored panel Remove', async () => {
      mountToast();
      await mount();
      rmAapl().click();
      await flush();
      q<HTMLButtonElement>('[data-toast-undo]')!.click();
      await flush();
      expect(document.activeElement).toBe(rmAapl());
    });

    it('unmounted before the delete fires: it is still sent, and nothing throws', async () => {
      await mount();
      rmAapl().click();
      await flush();
      app!.unmount();
      await elapse(UNDO_MS);
      expect(api.removeFromStockList).toHaveBeenCalledExactlyOnceWith('AAPL.US');
      expect(api.getStockList).toHaveBeenCalledOnce(); // no settle re-read
    });

    it('a delete that fails after unmount shows a critical toast and restores the id', async () => {
      vi.mocked(api.removeFromStockList).mockRejectedValue(new ApiError('internal', 'x', 500));
      await mount();
      rmAapl().click();
      await flush();
      app!.unmount();
      await elapse(UNDO_MS);
      const t = useToast().toasts.find((m) => m.variant === 'critical');
      expect(t?.text).toBe('Failed to remove AAPL Inc.');
      await mount();
      expect(items()).toHaveLength(2);
    });
  });

  describe('the tab reloads by itself (T060)', () => {
    const POLL = 5 * 60 * 1000;
    beforeEach(() => {
      vi.mocked(api.getStockList).mockResolvedValue(board());
    });

    it('reads the list again every five minutes', async () => {
      await mount();
      expect(api.getStockList).toHaveBeenCalledTimes(1);
      await elapse(POLL);
      expect(api.getStockList).toHaveBeenCalledTimes(2);
      await elapse(POLL);
      expect(api.getStockList).toHaveBeenCalledTimes(3);
    });

    it('applies what it reads without touching the chosen period', async () => {
      await mount();
      vi.mocked(api.setStocksPeriod).mockResolvedValue();
      document.body
        .querySelector<HTMLInputElement>('input[type=radio][value="6M"]')!
        .dispatchEvent(new Event('change'));
      await flush();
      vi.mocked(api.getStockList).mockResolvedValue(board({ period: '1W', listings: [L('IBM')] }));
      await elapse(POLL);
      expect(document.body.querySelectorAll('ul.desk-stocks-grid > li')).toHaveLength(1);
      expect(document.body.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toMatch(
        /^\S+ 6M/,
      );
    });

    it('skips a tick while a write is in flight', async () => {
      vi.mocked(api.addToStockList).mockReturnValue(new Promise(() => {}));
      await mount();
      addButton()!.click();
      await flush();
      q<HTMLButtonElement>('[data-testid="pick"]')!.click();
      await flush();
      await elapse(POLL);
      expect(api.getStockList).toHaveBeenCalledTimes(1);
    });

    it('skips a tick while the tab is hidden, and re-reads on becoming visible', async () => {
      await mount();
      setVisibility('hidden');
      await elapse(POLL);
      expect(api.getStockList).toHaveBeenCalledTimes(1);
      setVisibility('visible');
      await flush();
      expect(api.getStockList).toHaveBeenCalledTimes(2);
    });

    it('keeps the board when a read fails', async () => {
      await mount();
      vi.mocked(api.getStockList).mockImplementation(() =>
        Promise.reject(new ApiError('internal', 'x', 500)),
      );
      await elapse(POLL);
      expect(document.body.querySelectorAll('ul.desk-stocks-grid > li')).toHaveLength(2);
      expect(q('[role="alert"]')).toBeNull();
    });

    it('calls nothing after unmount, and never a write', async () => {
      await mount();
      app!.unmount();
      await elapse(POLL * 2);
      setVisibility('visible');
      await flush();
      expect(api.getStockList).toHaveBeenCalledTimes(1);
      expect(api.addToStockList).not.toHaveBeenCalled();
      expect(api.removeFromStockList).not.toHaveBeenCalled();
      expect(api.setStocksPeriod).not.toHaveBeenCalled();
    });
  });
});

describe('StocksView text on the ground', () => {
  it('uses the ground text token for the notes and the foot', () => {
    const src = readFileSync(resolve(__dirname, 'StocksView.vue'), 'utf-8');
    expect(src).toMatch(/\.desk-stocks-note \{\s*color: var\(--color-fg-muted-ground\);/);
    expect(src).toMatch(/\.desk-stocks-foot \{[^}]*color: var\(--color-fg-muted-ground\);/);
  });
});
