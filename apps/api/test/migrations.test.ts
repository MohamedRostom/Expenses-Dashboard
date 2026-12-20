import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { runMigrations } from '@desk/db/migrate';
import { createDb, users } from '@desk/db';
import postgres from 'postgres';

// Proves the migration pipeline from scratch on a throwaway Postgres 16, as every API test will.
describe('migrations', () => {
  let container: StartedPostgreSqlContainer;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
  });

  afterAll(async () => {
    await container?.stop();
  });

  it('serialises concurrent runs so two booting containers cannot race', async () => {
    const container2 = await new PostgreSqlContainer('postgres:16-alpine').start();
    try {
      const url = container2.getConnectionUri();
      await expect(
        Promise.all([runMigrations(url), runMigrations(url), runMigrations(url)]),
      ).resolves.toBeDefined();
    } finally {
      await container2.stop();
    }
  });

  it('applies from an empty database and is idempotent', async () => {
    const url = container.getConnectionUri();
    await runMigrations(url);
    await runMigrations(url);

    const { db, close } = createDb(url);
    try {
      const [row] = await db
        .insert(users)
        .values({ email: 'a@example.com', defaultCurrency: 'GBP' })
        .returning();
      expect(row?.id).toMatch(/^[0-9a-f-]{36}$/);
      // Drizzle wraps driver errors; 23505 is Postgres' unique_violation.
      await expect(
        db.insert(users).values({ email: 'a@example.com', defaultCurrency: 'GBP' }),
      ).rejects.toMatchObject({
        cause: { code: '23505' },
      });
    } finally {
      await close();
    }
  });

  // Migration 0021 (0020 until spec 009 merged first): stock listings, closes and the search cache (spec 008).
  it('creates the stock tables with their checks and cascade', async () => {
    const url = container.getConnectionUri();
    await runMigrations(url);
    const sql = postgres(url);
    const listing = (id: string, exchange: string, unit: string) =>
      sql`INSERT INTO stock_listings (id, ticker, exchange, name, unit) VALUES (${id}, 'X', ${exchange}, 'X plc', ${unit})`;
    try {
      const tables = await sql`
        SELECT table_name FROM information_schema.tables
        WHERE table_name IN ('stock_listings', 'stock_closes', 'stock_search_cache')`;
      expect(tables).toHaveLength(3);

      await expect(listing('A.XX', 'XX', 'USD')).rejects.toMatchObject({ code: '23514' });
      await expect(listing('A.US', 'US', 'EUR')).rejects.toMatchObject({ code: '23514' });
      await listing('VOD.LSE', 'LSE', 'GBX');

      const close = (units: number, date = '2026-12-01') =>
        sql`INSERT INTO stock_closes (listing_id, trade_date, close_units) VALUES ('VOD.LSE', ${date}, ${units})`;
      await expect(close(0)).rejects.toMatchObject({ code: '23514' });
      await expect(close(-1)).rejects.toMatchObject({ code: '23514' });
      await close(7200);
      await expect(close(7300)).rejects.toMatchObject({ code: '23505' });

      await sql`DELETE FROM stock_listings WHERE id = 'VOD.LSE'`;
      const left = await sql`SELECT 1 FROM stock_closes WHERE listing_id = 'VOD.LSE'`;
      expect(left).toHaveLength(0);
    } finally {
      await sql.end();
    }
  });

  // Migration 0022: the per-person stock list and the chosen period (spec 008 Stocks tab).
  it('creates stock_list_entries and users.stocks_period with its check', async () => {
    const url = container.getConnectionUri();
    await runMigrations(url);
    const sql = postgres(url);
    try {
      const tables = await sql`
        SELECT table_name FROM information_schema.tables WHERE table_name = 'stock_list_entries'`;
      expect(tables).toHaveLength(1);
      const [u] = await sql`
        INSERT INTO users (email, default_currency) VALUES ('period@example.com', 'GBP')
        RETURNING id, stocks_period`;
      expect(u!.stocks_period).toBe('1M');
      await expect(
        sql`UPDATE users SET stocks_period = '2Y' WHERE id = ${u!.id}`,
      ).rejects.toMatchObject({ code: '23514' });
      await sql`UPDATE users SET stocks_period = '1W' WHERE id = ${u!.id}`;
    } finally {
      await sql.end();
    }
  });

  // Migration 0017: Notion refresh token, nullable so existing connections stay valid.
  it('adds a nullable bytea notion_connections.refresh_token_enc', async () => {
    const url = container.getConnectionUri();
    await runMigrations(url);
    const sql = postgres(url);
    try {
      const rows = await sql<{ data_type: string; is_nullable: string }[]>`
        SELECT data_type, is_nullable FROM information_schema.columns
        WHERE table_name = 'notion_connections' AND column_name = 'refresh_token_enc'`;
      expect(rows).toEqual([{ data_type: 'bytea', is_nullable: 'YES' }]);
    } finally {
      await sql.end();
    }
  });

  // Migration 0016: an index behind each column a query filters, ranges or sorts on.
  it('indexes the columns queries search and sort by', async () => {
    const url = container.getConnectionUri();
    await runMigrations(url);
    const sql = postgres(url);
    try {
      const rows = await sql<{ indexdef: string }[]>`
        SELECT indexdef FROM pg_indexes WHERE schemaname = 'public'`;
      const defs = rows.map((r) => r.indexdef.replace(/"/g, ''));
      for (const want of [
        'ON public.expenses USING btree (user_id, id)', // list keyset paging, currency re-derive
        'ON public.fx_rates USING btree (base, quote, rate_date)', // rate lookup, newest first
        'ON public.cached_events USING btree (account_id, starts_at)', // refresh window prune
        'ON public.connected_accounts USING btree (next_refresh_at)', // scheduler due scan
        'ON public.jobs USING btree (name, status)', // "already queued?" checks
        'ON public.users USING btree (last_active_at)', // idle purge
        'ON public.users USING btree (created_at) WHERE (email_verified_at IS NULL)', // unverified sweep
        'ON public.audit_log USING btree (created_at)', // retention delete
        'ON public.expense_versions USING btree (expense_id, created_at)', // history, oldest first
        'ON public.expense_versions USING btree (created_at)', // retention delete
        'ON public.rate_limits USING btree (window_start)', // expired-window sweep
      ]) {
        expect(
          defs.some((d) => d.endsWith(want)),
          want,
        ).toBe(true);
      }
    } finally {
      await sql.end();
    }
  });
});
