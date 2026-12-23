import { createApp } from 'vue';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// Static import: a cold import inside the test was charged to its 5 s timeout under full load.
import ConnectorsView from './ConnectorsView.vue';

const push = vi.fn();
vi.mock('@desk/ui', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useToast: () => ({ push }),
}));

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../api/client.js', () => {
  class ApiError extends Error {
    code: string;
    status: number;
    details?: Record<string, unknown>;
    constructor(code: string, message: string, status: number, details?: Record<string, unknown>) {
      super(message);
      this.code = code;
      this.status = status;
      if (details) this.details = details;
    }
  }
  return { apiFetch, ApiError };
});

async function apiError(code: string, status: number, details?: Record<string, unknown>) {
  const { ApiError } = await import('../api/client.js');
  return new (ApiError as new (...a: unknown[]) => Error)(code, 'server said so', status, details);
}

let router: Router;
async function mount(query: Record<string, string> = {}) {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: ConnectorsView }],
  });
  await router.push({ path: '/', query });
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp(ConnectorsView).use(router).mount(el);
  return el;
}

beforeEach(() => {
  push.mockClear();
  apiFetch.mockReset();
});

describe('ConnectorsView board look (spec 006 T050c)', () => {
  it('puts the connection status and sync controls inside PanelFrames', async () => {
    apiFetch.mockImplementation(async (url: string) =>
      url === '/notion/connection'
        ? {
            connection: {
              status: 'connected',
              direction: 'both',
              workspaceName: 'W',
              lastSyncAt: null,
            },
          }
        : { databases: [] },
    );
    const el = await mount();
    expect(el.querySelector('h1')).toBeNull();
    await vi.waitFor(() =>
      expect(
        [...el.querySelectorAll('.desk-panel-frame')].map(
          (f) => f.querySelector('h3')?.textContent,
        ),
      ).toEqual(['Connection', 'Sync']),
    );
  });
});

// PR #59 review: a connected sync whose lastError counts rows waiting for the next pass (BUG-009)
// is a polite status, not an alert; a failed sync stays an alert.
describe('ConnectorsView last error', () => {
  const shown = async (status: 'connected' | 'error', lastError: string) => {
    apiFetch.mockImplementation(async (url: string) =>
      url === '/notion/connection'
        ? {
            connection: {
              status,
              direction: 'both',
              workspaceName: 'W',
              lastSyncAt: null,
              lastError,
            },
          }
        : { databases: [] },
    );
    const el = await mount();
    const dd = await vi.waitFor(() => {
      const d = [...el.querySelectorAll('.desk-connectors-status dd')].find(
        (x) => x.textContent === lastError,
      );
      if (!d) throw new Error('no lastError yet');
      return d;
    });
    return { role: dd.getAttribute('role'), label: dd.previousElementSibling?.textContent };
  };

  it('rows waiting for a retry are a status labelled Retrying', async () => {
    const text = '2 rows could not be applied and will be retried on the next sync.';
    expect(await shown('connected', text)).toEqual({ role: 'status', label: 'Retrying' });
  });

  it('a failed sync stays an alert labelled Last error', async () => {
    expect(await shown('error', 'Sync failed.')).toEqual({ role: 'alert', label: 'Last error' });
  });
});

describe('ConnectorsView load states (spec 005 T012)', () => {
  it('shows a skeleton while the request is pending', async () => {
    apiFetch.mockReturnValue(new Promise(() => {}));
    const el = await mount();
    await vi.waitFor(() => expect(el.querySelector('[aria-busy="true"]')).not.toBeNull());
  });

  it('503 feature_unavailable: unavailable copy, Connect disabled, no toast', async () => {
    apiFetch.mockRejectedValue(await apiError('feature_unavailable', 503));
    const el = await mount();
    await vi.waitFor(() =>
      expect(el.textContent).toContain("Notion sync isn't available on this server yet."),
    );
    const connect = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Connect Notion'),
    );
    expect(connect?.disabled).toBe(true);
    expect(push).not.toHaveBeenCalled();
  });

  it('404 not_found: not-connected state, Connect enabled', async () => {
    apiFetch.mockRejectedValue(await apiError('not_found', 404));
    const el = await mount();
    await vi.waitFor(() => expect(el.textContent).toContain('Connect a Notion workspace'));
    const connect = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Connect Notion'),
    );
    expect(connect?.disabled).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });
});

describe('ConnectorsView connect outcomes (spec 005 T028)', () => {
  const notConnected = async () => apiFetch.mockRejectedValue(await apiError('not_found', 404));
  const cases: [string, string, string | null][] = [
    ['connected', 'Connected to Notion', null],
    ['no_pages', 'No pages were shared with Desk', 'Reconnect to choose pages'],
    ['denied', "Notion wasn't connected", 'Try again'],
    ['expired', 'That connection attempt expired', 'Try again'],
    ['failed', "Couldn't connect to Notion", 'Try again'],
    ['unavailable', "Notion sync isn't available on this server yet.", null],
  ];
  it.each(cases)('?notion=%s shows its copy and drops the parameter', async (o, copy, action) => {
    await notConnected();
    const el = await mount({ notion: o });
    await vi.waitFor(() => expect(el.textContent).toContain(copy));
    await vi.waitFor(() => expect(router.currentRoute.value.query.notion).toBeUndefined());
    if (action)
      expect([...el.querySelectorAll('button')].some((b) => b.textContent?.includes(action))).toBe(
        true,
      );
    if (o === 'denied') expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });
  it('ignores an invalid value', async () => {
    await notConnected();
    const el = await mount({ notion: 'bogus' });
    await vi.waitFor(() => expect(el.textContent).toContain('Connect a Notion workspace'));
    expect(el.textContent).not.toContain('bogus');
  });
  it('announces the outcome in its own status region and the state in the sr-only one', async () => {
    await notConnected();
    const el = await mount({ notion: 'denied' });
    await vi.waitFor(() => expect(el.textContent).toContain('Connect a Notion workspace'));
    const regions = [...el.querySelectorAll('[role="status"]')].map((r) => r.textContent?.trim());
    expect(regions.some((r) => r?.startsWith("Notion wasn't connected."))).toBe(true);
    expect(regions).toContain('Notion is not connected.');
    expect(
      el.querySelector('.desk-connectors-notice')!.closest('.desk-panel-frame'),
    ).not.toBeNull();
  });
  it('reconnect_needed status renders the Reconnect Notion state', async () => {
    apiFetch.mockResolvedValue({
      connection: { status: 'reconnect_needed', direction: 'both', workspaceName: 'W' },
    });
    const el = await mount();
    await vi.waitFor(() => expect(el.textContent).toContain('Reconnect Notion'));
    expect(
      [...el.querySelectorAll('button')].some((b) => b.textContent?.includes('Reconnect Notion')),
    ).toBe(true);
  });

  it('Sync now that ends in reconnect_needed says access was lost, not "Synced"', async () => {
    apiFetch.mockImplementation(async (url: string) => {
      if (url === '/notion/sync') {
        return {
          status: 'reconnect_needed',
          lastSyncAt: null,
          lastError: null,
          applied: 0,
          skipped: 0,
          conflicts: 0,
        };
      }
      if (url === '/notion/databases') return { databases: [], truncated: false };
      return { connection: { status: 'connected', direction: 'both', workspaceName: 'W' } };
    });
    const el = await mount();
    const sync = await vi.waitFor(() => {
      const b = [...el.querySelectorAll('button')].find((x) => x.textContent?.includes('Sync now'));
      if (!b) throw new Error('no Sync now button yet');
      return b;
    });
    sync.click();
    await vi.waitFor(() => expect(push).toHaveBeenCalled());
    const [message, tone] = push.mock.calls[0]!;
    expect(message).toMatch(/reconnect/i);
    expect(message).not.toMatch(/Synced/);
    expect(tone).toBe('critical');
  });

  describe('list failures (FR-002.6)', () => {
    const failList = async (code: string, status: number, onlyOnce = false) => {
      const err = await apiError(code, status);
      let first = true;
      apiFetch.mockImplementation(async (url: string) => {
        if (url === '/notion/databases') {
          if (!onlyOnce || first) {
            first = false;
            throw err;
          }
          return { databases: [db('Ready', 'ready')], truncated: false };
        }
        return { connection: { status: 'connected', direction: 'both', workspaceName: 'W' } };
      });
    };

    it('source_unreachable shows an inline message and Try again reloads the list', async () => {
      await failList('source_unreachable', 503, true);
      const el = await mount();
      await vi.waitFor(() => expect(alertText(el)).toContain("Notion couldn't be reached."));
      expect(alertText(el)).not.toContain('server said so');
      expect(push).not.toHaveBeenCalled();
      (await waitButton(el, 'Try again')).click();
      await vi.waitFor(() => expect(tableSelect(el)).toBeTruthy());
      expect(alertText(el)).toBe('');
    });

    it('scope_denied asks to reconnect to share tables', async () => {
      await failList('scope_denied', 403);
      const el = await mount();
      await vi.waitFor(() =>
        expect(alertText(el)).toContain(
          'Desk needs access to your Notion tables. Reconnect to share them.',
        ),
      );
      expect(push).not.toHaveBeenCalled();
    });

    it('conflict moves to the reconnect state', async () => {
      await failList('conflict', 409);
      const el = await mount();
      await waitButton(el, 'Reconnect Notion');
      expect(push).not.toHaveBeenCalled();
    });

    it('any other code gets its own message, never the server text', async () => {
      await failList('internal', 500);
      const el = await mount();
      await vi.waitFor(() => expect(alertText(el)).not.toBe(''));
      expect(alertText(el)).not.toContain('server said so');
      expect(push).not.toHaveBeenCalled();
    });
  });

  it('a 409 from the databases list switches to the Reconnect Notion state, no toast', async () => {
    const conflict = await apiError('conflict', 409);
    apiFetch.mockImplementation(async (url: string) => {
      if (url === '/notion/databases') throw conflict;
      return { connection: { status: 'connected', direction: 'both', workspaceName: 'W' } };
    });
    const el = await mount();
    await vi.waitFor(() => expect(el.textContent).toContain('Reconnect Notion'));
    expect(push).not.toHaveBeenCalled();
  });
});

type Db = {
  databaseId: string;
  dataSourceId: string;
  title: string;
  match: 'ready' | 'fixable' | 'none';
  missing: string[];
};
const db = (title: string, match: Db['match'], missing: string[] = [], n = title): Db => ({
  databaseId: `db-${n}`,
  dataSourceId: `ds-${n}`,
  title,
  match,
  missing,
});
const linked = (dataSourceId: string | null = null) => ({
  status: 'connected',
  direction: 'both',
  workspaceName: 'W',
  databaseId: dataSourceId && dataSourceId.replace('ds-', 'db-'),
  dataSourceId,
  lastSyncAt: null,
});

type Init = { method?: string; body?: string };
/** Scripts the Notion routes; `put` / `post` handle the write calls. */
function script(
  databases: Db[],
  opts: {
    connection?: ReturnType<typeof linked>;
    put?: () => unknown;
    post?: () => unknown;
    truncated?: boolean;
  } = {},
) {
  apiFetch.mockImplementation(async (url: string, init?: Init) => {
    if (url === '/notion/connection' && init?.method === 'PUT') return opts.put?.();
    if (url === '/notion/connection') return { connection: opts.connection ?? linked() };
    if (url === '/notion/databases' && init?.method === 'POST') return opts.post?.();
    if (url === '/notion/databases') return { databases, truncated: opts.truncated ?? false };
    throw new Error(`unscripted ${url}`);
  });
}
/** Makes one write (PUT connection or POST databases) throw, keeping the rest scripted. */
async function failWrite(
  method: 'PUT' | 'POST',
  url: string,
  code: string,
  status: number,
  details?: Record<string, unknown>,
  thrown?: unknown,
) {
  const err = thrown ?? (await apiError(code, status, details));
  const base = apiFetch.getMockImplementation()!;
  apiFetch.mockImplementation(async (u: string, init?: Init) => {
    if (u === url && init?.method === method) throw err;
    return base(u, init);
  });
}
const button = (el: HTMLElement, name: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
const waitButton = (el: HTMLElement, name: string) =>
  vi.waitFor(() => {
    const b = button(el, name);
    if (!b) throw new Error(`no ${name} button yet`);
    return b;
  });
const tableSelect = (el: HTMLElement) =>
  [...el.querySelectorAll('label')]
    .find((l) => l.textContent?.includes('Notion table'))
    ?.querySelector('select') as HTMLSelectElement;
const choose = (sel: HTMLSelectElement, value: string) => {
  sel.value = value;
  sel.dispatchEvent(new Event('change'));
};
const writes = (method: string) =>
  apiFetch.mock.calls.filter(([, init]) => (init as Init | undefined)?.method === method);
const listCalls = () =>
  apiFetch.mock.calls.filter(
    ([u, init]) => u === '/notion/databases' && !(init as Init | undefined)?.method,
  ).length;
const alertText = (el: HTMLElement) => el.querySelector('[role="alert"]')?.textContent ?? '';

describe('ConnectorsView link a table (spec 005 BUG-002 Story 5, T055)', () => {
  it('offers only ready and fixable tables and counts the skipped ones', async () => {
    script([
      db('Ready one', 'ready'),
      db('Fixable one', 'fixable', ['Currency']),
      db('Unrelated', 'none'),
      db('Other', 'none'),
    ]);
    const el = await mount();
    await vi.waitFor(() => expect(tableSelect(el)).toBeTruthy());
    const labels = [...tableSelect(el).options].map((o) => o.textContent).join('|');
    expect(labels).toContain('Ready one');
    expect(labels).toContain('Fixable one');
    expect(labels).not.toContain('Unrelated');
    expect(labels).not.toContain('Other');
    expect(el.textContent).toMatch(/2 shared tables skipped/);
    expect(el.textContent).not.toContain('incompatible');
  });

  it('preselects a lone ready table but links nothing until Link is pressed', async () => {
    script([db('Only', 'ready'), db('Skipped', 'none')], {
      put: () => ({ connection: linked('ds-Only') }),
    });
    const el = await mount();
    await vi.waitFor(() => expect(tableSelect(el)?.value).toBe('ds-Only'));
    expect(writes('PUT')).toHaveLength(0);
    (await waitButton(el, 'Link table')).click();
    await vi.waitFor(() => expect(writes('PUT')).toHaveLength(1));
    expect(JSON.parse((writes('PUT')[0]![1] as Init).body!)).toEqual({
      databaseId: 'db-Only',
      dataSourceId: 'ds-Only',
      direction: 'both',
    });
  });

  it('does not preselect when two tables are ready', async () => {
    script([db('A', 'ready'), db('B', 'ready')]);
    const el = await mount();
    await vi.waitFor(() => expect(tableSelect(el)).toBeTruthy());
    expect(tableSelect(el).value).toBe('');
    expect((await waitButton(el, 'Link table')).disabled).toBe(true);
  });

  it.each([
    [['Currency', 'Expense ID'], 'Desk will add Currency and Expense ID to this table.'],
    [['A', 'B', 'C'], 'Desk will add A, B and C to this table.'],
    [['Currency'], 'Desk will add Currency to this table.'],
  ])('a fixable table names its missing columns %j', async (missing, copy) => {
    script([db('Fix', 'fixable', missing), db('Ready', 'ready')]);
    const el = await mount();
    await vi.waitFor(() => expect(tableSelect(el)).toBeTruthy());
    expect(el.textContent).not.toContain('Desk will add');
    choose(tableSelect(el), 'ds-Fix');
    await vi.waitFor(() => expect(el.textContent).toContain(copy));
    choose(tableSelect(el), 'ds-Ready');
    await vi.waitFor(() => expect(el.textContent).not.toContain('Desk will add'));
  });

  const linkFailure = async (status: number, code: string) => {
    script([db('Fix', 'fixable', ['Currency'])]);
    await failWrite('PUT', '/notion/connection', code, status);
    const el = await mount();
    await vi.waitFor(() => expect(tableSelect(el)).toBeTruthy());
    choose(tableSelect(el), 'ds-Fix');
    (await waitButton(el, 'Link table')).click();
    return el;
  };

  it('403 says Desk needs edit access to that table', async () => {
    const el = await linkFailure(403, 'scope_denied');
    await vi.waitFor(() =>
      expect(alertText(el)).toContain('Desk needs edit access to that table in Notion.'),
    );
  });

  it('404 says the table is gone and reloads the list', async () => {
    const el = await linkFailure(404, 'not_found');
    await vi.waitFor(() =>
      expect(alertText(el)).toContain("That table isn't shared with Desk any more."),
    );
    await vi.waitFor(() => expect(listCalls()).toBeGreaterThan(1));
  });

  it('409 switches to the reconnect state', async () => {
    const el = await linkFailure(409, 'conflict');
    await vi.waitFor(() => expect(button(el, 'Reconnect Notion')).toBeTruthy());
  });

  const failLink = async (
    code: string,
    status: number,
    details?: Record<string, unknown>,
    thrown?: unknown,
  ) => {
    script([db('Fix', 'fixable', ['Currency'])]);
    await failWrite('PUT', '/notion/connection', code, status, details, thrown);
    const el = await mount();
    await vi.waitFor(() => expect(tableSelect(el)).toBeTruthy());
    choose(tableSelect(el), 'ds-Fix');
    const before = listCalls();
    (await waitButton(el, 'Link table')).click();
    return { el, before };
  };

  it.each([
    ['layout', "That table doesn't have the expense layout.", true],
    [
      'notion_rejected',
      'Notion refused that change. Check the table in Notion and try again.',
      false,
    ],
  ])('422 reason %s shows plain copy, never the server text', async (reason, copy, reloads) => {
    const { el, before } = await failLink('validation_failed', 422, { reason });
    await vi.waitFor(() => expect(alertText(el)).toContain(copy));
    expect(el.textContent).not.toContain('server said so');
    if (reloads) await vi.waitFor(() => expect(listCalls()).toBeGreaterThan(before));
    else expect(listCalls()).toBe(before);
  });

  it.each([
    ['422 without details', () => failLink('validation_failed', 422)],
    ['422 with another reason', () => failLink('validation_failed', 422, { reason: 'x' })],
    ['an unlisted code', () => failLink('internal', 500)],
    ['a non-ApiError', () => failLink('', 0, undefined, new Error('RAW SERVER TEXT'))],
  ])('%s gives the generic link copy and does not reload', async (_n, run) => {
    const { el, before } = await run();
    await vi.waitFor(() => expect(alertText(el)).toContain('Failed to link the Notion table.'));
    expect(el.textContent).not.toContain('server said so');
    expect(el.textContent).not.toContain('RAW SERVER TEXT');
    expect(listCalls()).toBe(before);
  });

  it('503 invites a retry and keeps Link available', async () => {
    const el = await linkFailure(503, 'source_unreachable');
    await vi.waitFor(() => expect(alertText(el)).toContain('Try again'));
    expect(button(el, 'Link table')!.disabled).toBe(false);
  });
});

describe('ConnectorsView truncated list', () => {
  const line =
    'Notion shares more than 1,000 tables with Desk, so only the first 1,000 are listed.';
  it.each([
    [true, true],
    [false, false],
  ])('truncated %s shows the line: %s', async (truncated, shown) => {
    script([db('Ready', 'ready')], { truncated });
    const el = await mount();
    await vi.waitFor(() => expect(tableSelect(el)).toBeTruthy());
    expect(el.textContent?.includes(line)).toBe(shown);
  });
});

describe('ConnectorsView create the table (spec 005 BUG-002 Story 6, T057)', () => {
  it('with no match explains why, counts skipped, and makes Create the main action', async () => {
    script([db('Unrelated', 'none'), db('Other', 'none'), db('Third', 'none')]);
    const el = await mount();
    const create = await waitButton(el, 'Create Expenses table in Notion');
    expect(el.textContent).toContain('None of the 3 shared tables has the expense layout.');
    expect(el.textContent).not.toMatch(/skipped/);
    expect(create.classList.contains('primary')).toBe(true);
    expect(tableSelect(el)).toBeFalsy();
    expect(button(el, 'Link table')).toBeUndefined();
  });

  it('create failing with 422 layout or rejected, or generically, never shows server text', async () => {
    for (const [details, copy] of [
      [
        { reason: 'notion_rejected' },
        'Notion refused that change. Check the table in Notion and try again.',
      ],
      [undefined, 'Failed to create the Notion table.'],
    ] as const) {
      apiFetch.mockReset();
      script([]);
      await failWrite('POST', '/notion/databases', 'validation_failed', 422, details);
      const el = await mount();
      (await waitButton(el, 'Create Expenses table in Notion')).click();
      await vi.waitFor(() => expect(alertText(el)).toContain(copy));
      expect(el.textContent).not.toContain('server said so');
    }
  });

  it('with one unmatched table uses the singular', async () => {
    script([db('Unrelated', 'none')]);
    const el = await mount();
    await waitButton(el, 'Create Expenses table in Notion');
    expect(el.textContent).toContain('None of the 1 shared table has the expense layout.');
  });

  it('with nothing shared says so, without a count', async () => {
    script([]);
    const el = await mount();
    await waitButton(el, 'Create Expenses table in Notion');
    expect(el.textContent).toContain('No tables are shared with Desk yet.');
    expect(el.textContent).not.toMatch(/skipped|None of the/);
  });

  it('after a failed Link the pressed button has focus again', async () => {
    let fail!: () => void;
    const gate = new Promise<void>((r) => (fail = r));
    script([db('Fix', 'fixable', ['Currency'])]);
    const base = apiFetch.getMockImplementation()!;
    const err = await apiError('source_unreachable', 503);
    apiFetch.mockImplementation(async (u: string, init?: Init) => {
      if (u === '/notion/connection' && init?.method === 'PUT') {
        await gate;
        throw err;
      }
      return base(u, init);
    });
    const el = await mount();
    await vi.waitFor(() => expect(tableSelect(el)).toBeTruthy());
    choose(tableSelect(el), 'ds-Fix');
    const link = await waitButton(el, 'Link table');
    link.focus();
    link.click();
    await vi.waitFor(() => expect(link.disabled).toBe(true));
    const refocus = vi.spyOn(link, 'focus'); // a browser drops focus from a control that becomes disabled
    fail();
    await vi.waitFor(() => expect(alertText(el)).toContain('Try again'));
    await vi.waitFor(() => expect(refocus).toHaveBeenCalled());
    expect(document.activeElement).toBe(link);
  });

  it('Create is disabled while it runs, then the linked state follows the 201', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    let created = false;
    apiFetch.mockImplementation(async (url: string, init?: Init) => {
      if (url === '/notion/databases' && init?.method === 'POST') {
        await gate;
        created = true;
        return { connection: linked('ds-new') };
      }
      if (url === '/notion/databases')
        return { databases: created ? [db('Expenses', 'ready', [], 'new')] : [] };
      return { connection: created ? linked('ds-new') : linked() };
    });
    const el = await mount();
    (await waitButton(el, 'Create Expenses table in Notion')).click();
    await vi.waitFor(() =>
      expect(button(el, 'Create Expenses table in Notion')!.disabled).toBe(true),
    );
    finish();
    await vi.waitFor(() => expect(tableSelect(el)?.value).toBe('ds-new'));
    expect(JSON.parse((writes('POST')[0]![1] as Init).body!)).toEqual({ direction: 'both' });
    expect(push).toHaveBeenCalled();
  });

  it('with matches, "Create a new table" is secondary, and Link and Create block each other', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    script([db('Ready', 'ready')], {
      post: async () => {
        await gate;
        return { connection: linked('ds-Ready') };
      },
    });
    const el = await mount();
    const create = await waitButton(el, 'Create a new table');
    expect(create.classList.contains('secondary')).toBe(true);
    expect(el.textContent).not.toContain('None of the tables shared with Desk');
    create.click();
    await vi.waitFor(() => expect(button(el, 'Link table')!.disabled).toBe(true));
    expect(button(el, 'Create a new table')!.disabled).toBe(true);
    finish();
  });

  it.each([
    [403, 'scope_denied', "Desk isn't allowed to create pages in your workspace."],
    [503, 'source_unreachable', 'Try again'],
  ])('create failing with %i shows its own copy and links nothing', async (status, code, copy) => {
    script([]);
    await failWrite('POST', '/notion/databases', code, status);
    const el = await mount();
    (await waitButton(el, 'Create Expenses table in Notion')).click();
    await vi.waitFor(() => expect(alertText(el)).toContain(copy));
    expect(writes('PUT')).toHaveLength(0);
    expect(button(el, 'Create Expenses table in Notion')!.disabled).toBe(false);
  });

  it('?notion=no_pages offers creating the table here or reconnecting', async () => {
    script([]);
    const el = await mount({ notion: 'no_pages' });
    await waitButton(el, 'Create Expenses table in Notion');
    expect(el.textContent).toContain(
      'No pages were shared with Desk. You can create the table here, or reconnect to share an existing one.',
    );
    expect(button(el, 'Reconnect to choose pages')).toBeTruthy();
  });
});

describe('ConnectorsView help link', () => {
  it('links to the Notion help section', async () => {
    apiFetch.mockImplementation(async () => ({ databases: [] }));
    const el = await mount();
    expect(el.querySelector('a[href="/help#notion"]')?.textContent).toBe('How Notion sync works');
  });
});
