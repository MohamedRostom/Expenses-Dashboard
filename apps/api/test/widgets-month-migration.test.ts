import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { runMigrations } from '@desk/db/migrate';
import { createDb } from '@desk/db';

const MIGRATIONS = fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url));

describe('0026 gives widgets a Month position', () => {
  let container: StartedPostgreSqlContainer;
  let tmp: string;

  const exec = async <T>(s: ReturnType<typeof sql>): Promise<T[]> => {
    const { db, close } = createDb(container.getConnectionUri());
    try {
      return (await db.execute(s)) as unknown as T[];
    } finally {
      await close();
    }
  };

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    const url = container.getConnectionUri();
    // A folder whose journal stops at idx 25, i.e. the schema before month_position.
    tmp = mkdtempSync(join(tmpdir(), 'mig-'));
    mkdirSync(join(tmp, 'meta'));
    const journal = JSON.parse(readFileSync(join(MIGRATIONS, 'meta/_journal.json'), 'utf8')) as {
      entries: { idx: number; tag: string }[];
    };
    const old = journal.entries.filter((e) => e.idx <= 25);
    for (const e of old) cpSync(join(MIGRATIONS, `${e.tag}.sql`), join(tmp, `${e.tag}.sql`));
    writeFileSync(join(tmp, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: old }));
    await runMigrations(url, tmp);

    const [u] = await exec<{ id: string }>(
      sql`INSERT INTO users (email, default_currency) VALUES ('a@mig.test', 'GBP') RETURNING id`,
    );
    for (const position of [0, 2, 5]) {
      await exec(
        sql`INSERT INTO widgets (user_id, kind, position) VALUES (${u!.id}, 'spend_pace', ${position})`,
      );
    }
    await runMigrations(url);
  }, 120_000);

  afterAll(async () => {
    await container?.stop();
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  });

  /** Sets month_position of the three widgets (in position order) in one statement. */
  const setMonthPosition = ([a, b, c]: (number | null)[]) =>
    exec(
      sql`UPDATE widgets SET month_position = CASE position WHEN 0 THEN ${a}::int WHEN 2 THEN ${b}::int ELSE ${c}::int END`,
    );

  it('stars every existing widget in its current order', async () => {
    const rows = await exec<{ position: number; month_position: number }>(
      sql`SELECT position, month_position FROM widgets ORDER BY position`,
    );
    expect(rows.map((r) => [r.position, r.month_position])).toEqual([
      [0, 0],
      [2, 2],
      [5, 5],
    ]);
  });

  it('lets many widgets be unstarred but refuses two in one Month place', async () => {
    await expect(setMonthPosition([null, null, 5])).resolves.toBeDefined();
    await expect(setMonthPosition([5, null, 5])).rejects.toMatchObject({
      cause: { code: '23505' },
    });
  });
});
