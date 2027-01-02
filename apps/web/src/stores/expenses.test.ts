import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useExpensesStore } from './expenses.js';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe('expenses store create()', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('optimistically adds the expense, then reconciles with the server response', async () => {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    const serverExpense = {
      id: 'server-id',
      description: 'Coffee',
      date: '2026-09-18',
      categoryId: null,
      paidWith: 'card',
      kind: 'variable',
      notes: null,
      amountOriginal: 350,
      currencyOriginal: 'GBP',
      rateToDefault: null,
      rateDate: null,
      rateSource: null,
      amountDefault: null,
      rateOverridden: false,
      addedVia: 'dashboard',
      deletedAt: null,
      createdAt: '2026-09-18T00:00:00Z',
      updatedAt: '2026-09-18T00:00:00Z',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ expense: serverExpense }, 201))
      .mockResolvedValue(jsonResponse({ expenses: [], summary: null }));
    vi.stubGlobal('fetch', fetchMock);

    const before = store.expenses.length;
    const result = await store.create({
      description: 'Coffee',
      amount: { minor: 350, currency: 'GBP' },
      date: '2026-09-18',
      categoryId: null,
      paidWith: 'card',
      kind: 'variable',
    });

    expect(store.expenses.length).toBe(before + 1);
    expect(store.expenses[0]?.id).toBe('server-id');
    expect(result.expense.id).toBe('server-id');
  });

  it('rolls back the optimistic row when the POST fails', async () => {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ error: { code: 'validation_failed', message: 'nope' } }, 422),
      );
    vi.stubGlobal('fetch', fetchMock);

    const before = store.expenses.length;
    await expect(
      store.create({
        description: 'Bad',
        amount: { minor: 100, currency: 'GBP' },
        date: '2026-09-18',
        categoryId: null,
        paidWith: 'card',
        kind: 'variable',
      }),
    ).rejects.toThrow();

    expect(store.expenses.length).toBe(before);
  });
});

describe('expenses store: edits show before the server answers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const row = (over: Record<string, unknown> = {}) =>
    ({
      id: 'e1',
      description: 'Lunch',
      date: '2026-09-18',
      categoryId: null,
      paidWith: 'card',
      kind: 'variable',
      notes: null,
      amountOriginal: 350,
      currencyOriginal: 'GBP',
      rateToDefault: '1',
      rateDate: '2026-09-18',
      rateSource: 'none',
      amountDefault: 350,
      rateOverridden: false,
      addedVia: 'dashboard',
      deletedAt: null,
      createdAt: '2026-09-18T00:00:00Z',
      updatedAt: '2026-09-18T00:00:00Z',
      ...over,
    }) as ReturnType<typeof useExpensesStore>['expenses'][number];

  /** A fetch the test answers by hand, so it can look at the store while the request is open. */
  function heldFetch() {
    let answer!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise<Response>((r) => (answer = r))));
    return (r: Response) => answer(r);
  }

  it('update() applies the edit at once, conversion pending, then takes the server row', async () => {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    store.expenses = [row()];
    const answer = heldFetch();

    const saving = store.update('e1', {
      description: 'Dinner',
      amount: { minor: 500, currency: 'EUR' },
    });
    expect(store.expenses[0]).toMatchObject({
      description: 'Dinner',
      amountOriginal: 500,
      currencyOriginal: 'EUR',
      amountDefault: null, // the converted figure is the server's to give
      rateToDefault: null,
    });

    answer(jsonResponse({ expense: row({ description: 'Dinner', amountDefault: 430 }) }));
    await saving;
    expect(store.expenses[0]?.amountDefault).toBe(430);
  });

  it('update() keeps the conversion when only a label changes', async () => {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    store.expenses = [row()];
    heldFetch();
    void store.update('e1', { notes: 'with Sam' });
    expect(store.expenses[0]).toMatchObject({ notes: 'with Sam', amountDefault: 350 });
  });

  // The edit form always sends the amount and the date, changed or not.
  const euro = { currencyOriginal: 'EUR', amountDefault: 300, rateToDefault: '0.8571428' };
  const sent = { amount: { minor: 350, currency: 'EUR' }, date: '2026-09-18' };

  it('update() keeps the conversion when the amount, date and rate sent are the row’s own', () => {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    store.expenses = [row(euro)];
    heldFetch();
    void store.update('e1', { ...sent, description: 'Dinner', rateOverride: undefined });
    expect(store.expenses[0]).toMatchObject({
      description: 'Dinner',
      amountDefault: 300,
      rateToDefault: '0.8571428',
    });
  });

  it.each([
    ['minor amount', { amount: { minor: 351, currency: 'EUR' } }],
    ['currency', { amount: { minor: 350, currency: 'USD' } }],
    ['date', { date: '2026-09-17' }],
    ['rate override', { rateOverride: { rate: '0.9' } }],
  ])('update() leaves the conversion pending when the %s really changes', (_, change) => {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    store.expenses = [row(euro)];
    heldFetch();
    void store.update('e1', { ...sent, ...change });
    expect(store.expenses[0]?.amountDefault).toBeNull();
  });

  it.each([
    ['clearing the override leaves the conversion pending', null, null],
    ['sending the same rate again keeps the conversion', { rate: '0.90' }, 315],
  ])('update() on a row with its own rate: %s', (_, rateOverride, amountDefault) => {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    store.expenses = [
      row({ ...euro, rateToDefault: '0.9', amountDefault: 315, rateOverridden: true }),
    ];
    heldFetch();
    void store.update('e1', { ...sent, rateOverride });
    expect(store.expenses[0]?.amountDefault).toBe(amountDefault);
  });

  it('update() puts the old row back and rethrows when the save fails', async () => {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    store.expenses = [row()];
    const answer = heldFetch();

    const saving = store.update('e1', { description: 'Dinner' });
    answer(jsonResponse({ error: { code: 'validation_failed', message: 'nope' } }, 422));
    await expect(saving).rejects.toThrow();
    expect(store.expenses[0]?.description).toBe('Lunch');
  });

  it('remove() drops the row at once and puts it back in its place on failure', async () => {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    store.expenses = [row({ id: 'a' }), row({ id: 'b' }), row({ id: 'c' })];
    const answer = heldFetch();

    const removing = store.remove('b');
    expect(store.expenses.map((e) => e.id)).toEqual(['a', 'c']);

    answer(jsonResponse({ error: { code: 'internal', message: 'down' } }, 500));
    await expect(removing).rejects.toThrow();
    expect(store.expenses.map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('expenses store loadMonth() failure', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function loadedOctober() {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    const fetchMock = vi.fn(async () =>
      jsonResponse({ expenses: [{ id: 'e1' }], summary: { month: '2026-10' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await store.loadMonth('2026-10');
    fetchMock.mockRejectedValueOnce(new Error('down'));
    return store;
  }

  it('a failed load of another month drops the old month', async () => {
    const store = await loadedOctober();
    await store.loadMonth('2026-11');
    expect(store.summary).toBeNull();
    expect(store.expenses).toEqual([]);
  });

  it('a failed reload of the same month keeps it', async () => {
    const store = await loadedOctober();
    await store.loadMonth();
    expect(store.summary?.month).toBe('2026-10');
    expect(store.expenses).toHaveLength(1);
  });
});

describe('expenses store: a deleted entry stays gone while the month reloads', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const rows = (...ids: string[]) =>
    ids.map((id) => ({ id })) as ReturnType<typeof useExpensesStore>['expenses'];
  const month = (ids: string[], m = '2026-10') =>
    jsonResponse({ expenses: rows(...ids), summary: { month: m } });
  const deletedOk = () => new Response(null, { status: 204 });
  const refused = () => jsonResponse({ error: { code: 'internal', message: 'down' } }, 500);

  /** Loaded October (a, b, c); every later request is answered by hand, in any order. */
  async function october() {
    setActivePinia(createPinia());
    const store = useExpensesStore();
    const open: ((r: Response) => void)[] = [];
    const fetchMock = vi.fn(() => new Promise<Response>((r) => open.push(r)));
    vi.stubGlobal('fetch', fetchMock);
    const loading = store.loadMonth('2026-10');
    open[0]!(month(['a', 'b', 'c']));
    await loading;
    /** Starts a request and returns it with the function that answers it. */
    function held<T>(start: () => Promise<T>) {
      const n = open.length;
      const done = start();
      return { done, answer: (r: Response) => open[n]!(r) };
    }
    const ids = () => store.expenses.map((e) => e.id);
    return { store, held, ids };
  }

  it('a second delete is not undone by the reload of the first', async () => {
    const { store, held, ids } = await october();
    const first = held(() => store.remove('a'));
    first.answer(deletedOk());
    await first.done;
    const reload = held(() => store.loadMonth());
    const second = held(() => store.remove('b'));
    reload.answer(month(['b', 'c']));
    await reload.done;
    expect(ids()).toEqual(['c']);
    second.answer(deletedOk());
    await second.done;
  });

  it('a delete that fails after a load answered restores one row, not two', async () => {
    const { store, held, ids } = await october();
    const reload = held(() => store.loadMonth());
    const removing = held(() => store.remove('b'));
    reload.answer(month(['a', 'b', 'c']));
    await reload.done;
    expect(ids()).toEqual(['a', 'c']);
    removing.answer(refused());
    await expect(removing.done).rejects.toThrow();
    expect(ids()).toEqual(['a', 'b', 'c']);
  });

  it('a delete that fails after the month changed leaves the other month alone', async () => {
    const { store, held, ids } = await october();
    const removing = held(() => store.remove('b'));
    const next = held(() => store.loadMonth('2026-11'));
    next.answer(month(['x'], '2026-11'));
    await next.done;
    removing.answer(refused());
    await expect(removing.done).rejects.toThrow();
    expect(ids()).toEqual(['x']);
  });

  it('a load started before the server confirmed cannot bring the row back', async () => {
    const { store, held, ids } = await october();
    const removing = held(() => store.remove('b'));
    const stale = held(() => store.loadMonth());
    removing.answer(deletedOk());
    await removing.done;
    stale.answer(month(['a', 'b', 'c']));
    await stale.done;
    expect(ids()).toEqual(['a', 'c']);
  });

  it('a restored entry shows again in the next load', async () => {
    const { store, held, ids } = await october();
    const removing = held(() => store.remove('b'));
    removing.answer(deletedOk());
    await removing.done;
    const restoring = held(() => store.restore('b'));
    restoring.answer(jsonResponse({ expense: { id: 'b' } }));
    await restoring.done;
    const reload = held(() => store.loadMonth());
    reload.answer(month(['a', 'b', 'c']));
    await reload.done;
    expect(ids()).toEqual(['a', 'b', 'c']);
  });
});
