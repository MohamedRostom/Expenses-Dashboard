import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { runMigrations } from '@desk/db/migrate';
import { createDb } from '@desk/db';

const MIGRATIONS = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));

describe('0023 moves stock lists out of widget settings', () => {
  let container: StartedPostgreSqlContainer;
  let tmp: string;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    const url = container.getConnectionUri();
    // A folder whose journal stops at idx 21, i.e. the schema before the list table.
    tmp = mkdtempSync(join(tmpdir(), 'mig-'));
    mkdirSync(join(tmp, 'meta'));
    const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as {
      entries: { idx: number; tag: string }[];
    };
    const old = journal.entries.filter((e) => e.idx <= 21);
    for (const e of old) cpSync(join(MIGRATIONS, `${e.tag}.sql`), join(tmp, `${e.tag}.sql`));
    writeFileSync(join(tmp, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: old }));
    await runMigrations(url, tmp);

    const { db, close } = createDb(url);
    try {
      const q = async (s: ReturnType<typeof sql>) =>
        (await db.execute(s)) as unknown as { id: string }[];
      const user = async (email: string) =>
        (
          (
            await q(
              sql`INSERT INTO users (email, default_currency) VALUES (${email}, 'GBP') RETURNING id`,
            )
          )[0] as { id: string }
        ).id;
      const b17 = Array.from({ length: 17 }, (_, i) => `B${String(i).padStart(2, '0')}.US`);
      for (const id of ['AAPL.US', 'VOD.LSE', ...b17]) {
        await q(
          sql`INSERT INTO stock_listings (id, ticker, exchange, name, unit) VALUES (${id}, ${id.split('.')[0]}, ${id.split('.')[1]}, ${id}, 'USD')`,
        );
      }
      const widget = async (u: string, pos: number, settings: object) =>
        q(
          sql`INSERT INTO widgets (user_id, kind, position, settings) VALUES (${u}, 'stocks', ${pos}, ${JSON.stringify(settings)}::jsonb)`,
        );
      const a = await user('a@mig.test');
      await widget(a, 0, { listings: ['AAPL.US', 'GONE.US'], period: '6M' });
      await widget(a, 1, { listings: ['VOD.LSE', 'AAPL.US'], period: '1Y' });
      const b = await user('b@mig.test');
      await widget(b, 0, { listings: b17.slice(0, 10), period: 'bogus' });
      await widget(b, 1, { listings: b17.slice(10) });
      await user('c@mig.test');
    } finally {
      await close();
    }
    await runMigrations(url);
  }, 120_000);

  afterAll(async () => {
    await container?.stop();
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  const rows = async <T>(s: ReturnType<typeof sql>): Promise<T[]> => {
    const { db, close } = createDb(container.getConnectionUri());
    try {
      return (await db.execute(s)) as unknown as T[];
    } finally {
      await close();
    }
  };
  const list = (email: string) =>
    rows<{ listing_id: string; position: number }>(
      sql`SELECT s.listing_id, s.position FROM stock_list_entries s JOIN users u ON u.id = s.user_id WHERE u.email = ${email} ORDER BY s.position`,
    );

  it('dedupes by widget then list order, skips a purged id, keeps the first widget period', async () => {
    expect(await list('a@mig.test')).toEqual([
      { listing_id: 'AAPL.US', position: 0 },
      { listing_id: 'VOD.LSE', position: 1 },
    ]);
    const [u] = await rows<{ stocks_period: string }>(
      sql`SELECT stocks_period FROM users WHERE email = 'a@mig.test'`,
    );
    expect(u!.stocks_period).toBe('6M');
  });

  it('caps a person at 15, in widget-then-list order', async () => {
    const got = await list('b@mig.test');
    expect(got.map((r) => r.listing_id)).toEqual(
      Array.from({ length: 15 }, (_, i) => `B${String(i).padStart(2, '0')}.US`),
    );
    expect(got.map((r) => r.position)).toEqual(Array.from({ length: 15 }, (_, i) => i));
    const [u] = await rows<{ stocks_period: string }>(
      sql`SELECT stocks_period FROM users WHERE email = 'b@mig.test'`,
    );
    expect(u!.stocks_period).toBe('1M'); // an invalid period is ignored
  });

  it('leaves a person without a stocks widget alone, and empties every widget settings', async () => {
    expect(await list('c@mig.test')).toEqual([]);
    const [c] = await rows<{ stocks_period: string }>(
      sql`SELECT stocks_period FROM users WHERE email = 'c@mig.test'`,
    );
    expect(c!.stocks_period).toBe('1M');
    const w = await rows<{ settings: object }>(
      sql`SELECT settings FROM widgets WHERE kind = 'stocks'`,
    );
    expect(w).toHaveLength(4);
    for (const r of w) expect(r.settings).toEqual({});
  });
});
