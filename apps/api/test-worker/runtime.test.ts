import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import postgres from 'postgres';
import { unstable_dev, type Unstable_DevWorker } from 'wrangler';
import { runMigrations } from '@desk/db/migrate';
import { passwordHasher } from '../src/adapters/password.js';

const repo = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const HYPERDRIVE_VAR = 'CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE';
const PASSWORD = 'a-long-Probe-pass-9471';

let pg: StartedPostgreSqlContainer;
let sql: postgres.Sql;
let worker: Unstable_DevWorker;

beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:16-alpine').start();
  await runMigrations(pg.getConnectionUri());
  sql = postgres(pg.getConnectionUri(), { onnotice: () => {} });
  process.env[HYPERDRIVE_VAR] = pg.getConnectionUri();
  worker = await unstable_dev(repo('apps/api/src/worker.ts'), {
    config: repo('infra/cloudflare/wrangler.toml'),
    local: true,
    persist: false,
    logLevel: 'error',
    vars: { SECRET_BOX_KEY: Buffer.alloc(32, 7).toString('base64') },
    experimental: { disableExperimentalWarning: true, testScheduled: true },
  });
});

afterAll(async () => {
  delete process.env[HYPERDRIVE_VAR];
  await worker?.stop();
  await sql?.end();
  await pg?.stop();
});

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return worker.fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: '__Host-desk_csrf=t',
      'x-csrf-token': 't',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const register = (email: string) =>
  post('/auth/register', {
    email,
    password: PASSWORD,
    defaultCurrency: 'GBP',
    timeZone: 'Europe/London',
  });

const dbStatus = async () => ((await (await worker.fetch('/healthz')).json()) as { db: string }).db;

describe('the Worker in workerd', () => {
  it('reaches the database from requests that arrive together, first ones included', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, dbStatus));
    expect(all).toEqual(Array(10).fill('ok'));
  });

  it('reaches the database from requests that follow each other', async () => {
    const all: string[] = [];
    for (let i = 0; i < 10; i++) all.push(await dbStatus());
    expect(all).toEqual(Array(10).fill('ok'));
  });

  it('signs up, signs in and reads the account back', async () => {
    expect((await register('new@example.com')).status).toBe(202);
    await sql`UPDATE users SET email_verified_at = now() WHERE email = 'new@example.com'`;

    const wrong = await post('/auth/login', {
      email: 'new@example.com',
      password: 'not-it-at-all',
    });
    expect(wrong.status).toBe(401);

    const login = await post('/auth/login', { email: 'new@example.com', password: PASSWORD });
    expect(login.status).toBe(200);
    const session = /__Host-desk_session=[^;]+/.exec(login.headers.get('set-cookie') ?? '')?.[0];
    const reads = await Promise.all(
      ['/me', '/flags', '/categories', '/me', '/flags', '/categories'].map((path) =>
        worker.fetch(path, { headers: { cookie: session! } }),
      ),
    );
    expect(reads.map((r) => r.status)).toEqual(Array(6).fill(200));
  });

  it('shares password hashes with the Node server, both ways', async () => {
    expect((await register('hash@example.com')).status).toBe(202);
    const [row] = await sql`SELECT password_hash FROM users WHERE email = 'hash@example.com'`;
    expect(await passwordHasher.verify(PASSWORD, row!.password_hash)).toBe(true);

    const fromNode = await passwordHasher.hash('made-by-Node-4471');
    await sql`UPDATE users SET password_hash = ${fromNode}, email_verified_at = now()
              WHERE email = 'hash@example.com'`;
    const login = await post('/auth/login', {
      email: 'hash@example.com',
      password: 'made-by-Node-4471',
    });
    expect(login.status).toBe(200);
  });

  it('ignores a fly-client-ip header, which only Fly sets honestly', async () => {
    await post(
      '/auth/login',
      { email: 'ip@example.com', password: PASSWORD },
      { 'fly-client-ip': '198.51.100.77' },
    );
    const rows = await sql`SELECT 1 FROM rate_limits WHERE key LIKE '%198.51.100.77%'`;
    expect(rows).toHaveLength(0);
  });

  it('runs due jobs on the cron trigger and still serves requests after', async () => {
    const res = await worker.fetch('/cdn-cgi/local/scheduled');
    expect(res.status).toBe(200);
    const [row] = await sql`SELECT count(*)::int AS n FROM jobs WHERE status = 'done'`;
    expect(row!.n).toBeGreaterThan(0);
    expect(await dbStatus()).toBe('ok');
  });

  it.each(['/', '/login', '/index.html'])(
    'serves the app at %s with the CSP nonce',
    async (path) => {
      const res = await worker.fetch(path, {
        headers: { accept: 'text/html' },
        redirect: 'manual',
      });
      expect(res.status).toBe(200);
      const html = await res.text();
      const nonce = /nonce="([^"]+)"/.exec(html)?.[1];
      expect(html).not.toContain('%NONCE%');
      expect(res.headers.get('content-security-policy')).toContain(`'nonce-${nonce}'`);
      expect(res.headers.get('cache-control')).toBe('no-cache');
    },
  );

  it('serves hashed files as immutable and answers unknown API paths with JSON', async () => {
    const js = readdirSync(repo('apps/web/dist/assets')).find((f) => f.endsWith('.js'));
    const asset = await worker.fetch(`/assets/${js}`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toContain('javascript');
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(asset.headers.get('x-content-type-options')).toBe('nosniff');

    const missing = await worker.fetch('/nope', { headers: { accept: 'application/json' } });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: 'not_found' } });
  });
});
