import { vi } from 'vitest';
import { resolveAllFlags, resolveFlag, setGlobalFlag, setUserFlag } from '@desk/db';
import { startHarness, type ApiClient, type Harness } from './harness.js';

/**
 * T042a: proves the flags-cli logic (packages/db/src/flags-cli.ts, built on
 * packages/db/src/flags.ts) writes rows that `resolveFlag` picks up immediately in the same
 * process — no restart (other processes see a global change within 60 s). There is no
 * `GET /flags` route yet (that's T042), so this proves the effective flag resolution logic a
 * later route handler will call directly.
 */
describe('flags: operator switch reflects on the next read', () => {
  let harness: Harness;
  let user: ApiClient & { userId: string };

  beforeAll(async () => {
    harness = await startHarness();
    user = await harness.asUser('flags-user@example.com');
  }, 120_000);

  afterAll(async () => {
    await harness?.close();
  });

  it('an unknown flag resolves false', async () => {
    expect(await resolveFlag(harness.db, user.userId, 'never-seen')).toBe(false);
  });

  it('--global on turns the flag on for everyone, then --global off turns it back off', async () => {
    await setGlobalFlag(harness.db, 'new-dashboard', true);
    expect(await resolveFlag(harness.db, user.userId, 'new-dashboard')).toBe(true);

    await setGlobalFlag(harness.db, 'new-dashboard', false);
    expect(await resolveFlag(harness.db, user.userId, 'new-dashboard')).toBe(false);
  });

  it('--user overrides the global default for that user only', async () => {
    await setGlobalFlag(harness.db, 'beta-import', false);
    const otherUser = await harness.asUser('flags-other@example.com');

    await setUserFlag(harness.db, 'flags-user@example.com', 'beta-import', true);

    expect(await resolveFlag(harness.db, user.userId, 'beta-import')).toBe(true);
    expect(await resolveFlag(harness.db, otherUser.userId, 'beta-import')).toBe(false);
  });

  // Global flag rows change only by deploy or the flags CLI, yet every gated request reads them.
  it('reads the global flag rows once a minute, not on every request', async () => {
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(1_000_000);
      await setGlobalFlag(harness.db, 'cached-flag', true); // clears this process's copy
      await resolveAllFlags(harness.db, user.userId); // loads it

      let before = harness.queries();
      expect((await resolveAllFlags(harness.db, user.userId))['cached-flag']).toBe(true);
      expect(await resolveFlag(harness.db, user.userId, 'cached-flag')).toBe(true);
      expect(harness.queries() - before).toBe(2); // the two per-user override reads only

      await setGlobalFlag(harness.db, 'cached-flag', false); // shows on the very next read
      expect(await resolveFlag(harness.db, user.userId, 'cached-flag')).toBe(false);

      now.mockReturnValue(1_000_000 + 60_000); // a minute on: reload (another process may have written)
      before = harness.queries();
      await resolveAllFlags(harness.db, user.userId);
      expect(harness.queries() - before).toBe(2);
    } finally {
      now.mockRestore();
    }
  });
});

describe('GET /flags and the stocks key', () => {
  it('reports widgets.stocks false without a source key even when the flag row is on, true with one', async () => {
    const without = await startHarness(undefined, { omitStocks: true });
    try {
      await setGlobalFlag(without.db, 'widgets.stocks', true);
      const u = await without.asUser('flags-nokey@example.com');
      const body = (await (await u.get('/flags')).json()) as { flags: Record<string, boolean> };
      expect(body.flags['widgets.stocks']).toBe(false);
    } finally {
      await without.close();
    }
    const withKey = await startHarness();
    try {
      await setGlobalFlag(withKey.db, 'widgets.stocks', true);
      const u = await withKey.asUser('flags-key@example.com');
      const body = (await (await u.get('/flags')).json()) as { flags: Record<string, boolean> };
      expect(body.flags['widgets.stocks']).toBe(true);
    } finally {
      await withKey.close();
    }
  }, 180_000);
});
