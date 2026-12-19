import {
  NotionAuthError,
  NotionApiError,
  type NotionPageResult,
  type QueryDataSourceResult,
} from './client.js';
import { KNOWN_LAYOUT, NotionLayoutError, classifyLayout, expectedType } from './known-layout.js';
import queryFixture from './fixtures/query-data-source.json' with { type: 'json' };

let pageCounter = 0;

/** In-memory fake of NotionClient, seeded from the query-data-source fixture. Supports
 * injecting a 429-then-success or a 401 scenario via `failNextWith`, for contract tests and
 * for the (later) sync service's own tests without a real Notion workspace. */
export class FakeNotion {
  private readonly pages = new Map<string, NotionPageResult>();
  private readonly tables = new Map<string, FakeTable>();
  private tableCounter = 0;
  private failNext: 'rate_limited' | 'unauthorized' | FakeApiFailure | null = null;
  private failOauth: 'refresh_refused' | 'revoke_error' | null = null;
  private sharedContent = true;
  private truncated = false;
  private tokenCounter = 0;

  constructor(seed: NotionPageResult[] = queryFixture.response.body.results as NotionPageResult[]) {
    for (const p of seed) this.pages.set(p.id, p);
    this.resetTables();
  }

  /** Added column names of each PATCH the fake received, in order (assert "only X was added"). */
  readonly patches: string[][] = [];
  /** The parent of the last createDatabase call. */
  lastCreateParent: Record<string, unknown> | null = null;

  /** Back to the one default shared table: like Rostom's, Expense/Amount/Date only (fixable). */
  resetTables(): void {
    this.tables.clear();
    this.tables.set('fake-db-1', {
      databaseId: 'fake-db-1',
      dataSourceId: 'fake-db-1',
      title: '💷 Expenses',
      properties: typed(CORE),
      inTrash: false,
    });
  }

  clearTables(): void {
    this.tables.clear();
  }

  /** Scripts a shared table: ready (every column), fixable (core three), none (a `Name` title
   * only, can't be fixed) or trashed (ready, but in the bin). */
  addTable(title: string, kind: 'ready' | 'fixable' | 'none' | 'trashed'): FakeIds {
    this.tableCounter += 1;
    const ids = {
      databaseId: `fake-db-s${this.tableCounter}`,
      dataSourceId: `fake-ds-${this.tableCounter}`,
    };
    this.tables.set(ids.dataSourceId, {
      ...ids,
      title,
      properties:
        kind === 'fixable'
          ? typed(CORE)
          : kind === 'none'
            ? { Name: { type: 'title' } }
            : typed(Object.keys(KNOWN_LAYOUT)),
      inTrash: kind === 'trashed',
    });
    return ids;
  }

  /** A data source's typed columns. An id the fake doesn't know is a ready table. */
  describeTable(dataSourceId: string): Record<string, { type: string }> {
    this.maybeFail();
    return this.tables.get(dataSourceId)?.properties ?? typed(Object.keys(KNOWN_LAYOUT));
  }

  /** Makes the next call throw/behave as if Notion returned this status once. */
  failNextWith(
    kind: 'rate_limited' | 'unauthorized' | 'refresh_refused' | 'revoke_error' | FakeApiFailure,
  ): void {
    if (kind === 'refresh_refused' || kind === 'revoke_error') this.failOauth = kind;
    else this.failNext = kind;
  }

  setTruncated(v: boolean): void {
    this.truncated = v;
  }

  setSharedContent(shared: boolean): void {
    this.sharedContent = shared;
  }

  /** Tokens passed to refreshToken / revokeToken, in call order, for tests to assert on. */
  readonly refreshed: string[] = [];
  readonly revoked: string[] = [];

  async refreshToken(
    refreshToken: string,
  ): Promise<{ access_token: string; refresh_token: string }> {
    this.refreshed.push(refreshToken);
    if (this.failOauth === 'refresh_refused') {
      this.failOauth = null;
      throw new NotionAuthError('Notion refused the refresh token');
    }
    this.tokenCounter += 1;
    return {
      access_token: `fake-notion-access-token-${this.tokenCounter}`,
      refresh_token: `fake-notion-refresh-token-${this.tokenCounter}`,
    };
  }

  async revokeToken(token: string): Promise<void> {
    this.revoked.push(token);
    if (this.failOauth === 'revoke_error') {
      this.failOauth = null;
      throw new NotionApiError('Notion revoke 500', 500);
    }
  }

  /** Test helper: overrides a page's last_edited_time (create/update stamp "now"). */
  setEditTime(pageId: string, iso: string): void {
    const p = this.pages.get(pageId);
    if (p) this.pages.set(pageId, { ...p, last_edited_time: iso });
  }

  async hasSharedContent(): Promise<boolean> {
    this.maybeFail();
    return this.sharedContent;
  }

  private maybeFail(): void {
    if (this.failNext === 'unauthorized') {
      this.failNext = null;
      throw new NotionAuthError();
    }
    if (
      this.failNext === 'forbidden' ||
      this.failNext === 'not_found' ||
      this.failNext === 'server_error' ||
      this.failNext === 'bad_request'
    ) {
      const status = { forbidden: 403, not_found: 404, server_error: 500, bad_request: 400 }[
        this.failNext
      ];
      this.failNext = null;
      throw new NotionApiError(`Notion ${status}`, status);
    }
    if (this.failNext === 'rate_limited') {
      // A real 429 is retried once by NotionClient and then succeeds — the fake models that
      // "already retried" outcome by just clearing the flag and proceeding, since it has no
      // network layer to actually delay. A test asserting the 429 itself uses the fixture and
      // the real NotionClient with a scripted fetch instead (see client.test.ts).
      this.failNext = null;
    }
  }

  async queryDataSource(_dataSourceId: string, cursor?: string): Promise<QueryDataSourceResult> {
    this.maybeFail();
    // Real Notion's data source query excludes archived pages by default — returning them here
    // would let contract tests pass against a fake that behaves differently from the real API.
    const all = [...this.pages.values()].filter((p) => !p.archived);
    if (!cursor) {
      return { results: all, next_cursor: null, has_more: false };
    }
    return { results: [], next_cursor: null, has_more: false };
  }

  async createPage(
    _databaseId: string,
    properties: Record<string, unknown>,
  ): Promise<NotionPageResult> {
    this.maybeFail();
    pageCounter += 1;
    const page: NotionPageResult = {
      id: `fake-page-${pageCounter}`,
      last_edited_time: new Date().toISOString(),
      archived: false,
      properties,
    };
    this.pages.set(page.id, page);
    return page;
  }

  async updatePage(pageId: string, properties: Record<string, unknown>): Promise<NotionPageResult> {
    this.maybeFail();
    const existing = this.pages.get(pageId);
    if (!existing) throw new NotionApiError(`no such page: ${pageId}`, 404);
    const updated: NotionPageResult = {
      ...existing,
      properties: { ...existing.properties, ...properties },
      last_edited_time: new Date().toISOString(),
    };
    this.pages.set(pageId, updated);
    return updated;
  }

  async archivePage(pageId: string): Promise<NotionPageResult> {
    this.maybeFail();
    const existing = this.pages.get(pageId);
    if (!existing) throw new NotionApiError(`no such page: ${pageId}`, 404);
    const updated: NotionPageResult = {
      ...existing,
      archived: true,
      last_edited_time: new Date().toISOString(),
    };
    this.pages.set(pageId, updated);
    return updated;
  }

  async searchDatabases(): Promise<{
    databases: Array<{
      databaseId: string;
      dataSourceId: string;
      title: string;
      properties: Record<string, { type: string }>;
      inTrash: boolean;
    }>;
    truncated: boolean;
  }> {
    this.maybeFail();
    return {
      databases: [...this.tables.values()].map((t) => ({ ...t, properties: { ...t.properties } })),
      truncated: this.truncated,
    };
  }

  async createDatabase(
    title: string,
    parent: Record<string, unknown> = { type: 'workspace', workspace: true },
  ): Promise<{ id: string; dataSourceId: string }> {
    this.maybeFail();
    this.lastCreateParent = parent;
    const ids = this.addTable(title, 'ready');
    return { id: ids.databaseId, dataSourceId: ids.dataSourceId };
  }

  async ensureLayout(dataSourceId: string): Promise<{ added: string[] }> {
    this.maybeFail();
    const table = this.tables.get(dataSourceId);
    if (!table) return { added: [] }; // an unknown id is a ready table
    const { match, missing } = classifyLayout(table.properties);
    if (match === 'none') throw new NotionLayoutError();
    if (missing.length === 0) return { added: [] };
    Object.assign(table.properties, typed(missing));
    this.patches.push(missing);
    return { added: missing };
  }
}

type FakeApiFailure = 'forbidden' | 'not_found' | 'server_error' | 'bad_request';
type FakeIds = { databaseId: string; dataSourceId: string };
type FakeTable = FakeIds & {
  title: string;
  properties: Record<string, { type: string }>;
  inTrash: boolean;
};
const CORE = ['Expense', 'Amount', 'Date'];
const typed = (names: string[]): Record<string, { type: string }> =>
  Object.fromEntries(names.map((n) => [n, { type: expectedType(n) }]));
