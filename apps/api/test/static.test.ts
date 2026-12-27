import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Hono } from 'hono';
import { cacheControlFor } from '../src/lib/web-app.js';
import { mountStatic } from '../src/static.js';

describe('cacheControlFor', () => {
  it('marks hashed assets immutable', () => {
    expect(cacheControlFor('/assets/app-abc123.js')).toBe('public, max-age=31536000, immutable');
  });
  it('never caches the shell, worker or manifest', () => {
    for (const p of [
      '/index.html',
      '/sw.js',
      '/registerSW.js',
      '/manifest.webmanifest',
      '/icon.png',
    ])
      expect(cacheControlFor(p)).toBe('no-cache');
  });
});

describe('mountStatic', () => {
  const root = mkdtempSync(join(tmpdir(), 'desk-static-'));
  const js = 'console.log("hello");\n'.repeat(200);
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'assets', 'app-abc123.js'), js);
  writeFileSync(join(root, 'sw.js'), 'self.skipWaiting();');
  writeFileSync(join(root, 'index.html'), '<html></html>');
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const app = new Hono();
  mountStatic(app, root);

  it('serves assets immutable and gzipped', async () => {
    const res = await app.request('/assets/app-abc123.js', {
      headers: { 'accept-encoding': 'gzip' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('content-encoding')).toBe('gzip');
    expect(gunzipSync(Buffer.from(await res.arrayBuffer())).toString()).toBe(js);
  });

  it('serves sw.js with no-cache', async () => {
    const res = await app.request('/sw.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });
});
