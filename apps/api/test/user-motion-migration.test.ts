import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { readFileSync } from 'node:fs';
import { CORNER_IDS, DESIGN_IDS, MOTION_PRESET_IDS, SPACING_IDS } from '@desk/contracts';
import { eq, sql } from 'drizzle-orm';
import { runMigrations } from '@desk/db/migrate';
import { createDb, flags, users } from '@desk/db';

describe('users motion columns migration', () => {
  let container: StartedPostgreSqlContainer;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    await runMigrations(container.getConnectionUri());
  });

  afterAll(async () => {
    await container?.stop();
  });

  it('defaults new rows and rejects bad preset and colour', async () => {
    const { db, close } = createDb(container.getConnectionUri());
    try {
      const [u] = await db
        .insert(users)
        .values({ email: 'motion@desk.test', defaultCurrency: 'GBP' })
        .returning();
      expect(u!.motionPreset).toBe('particles');
      expect(u!.motionColour).toBe('#7fd1a8');
      expect(u!.panelsTranslucent).toBe(true);
      expect(u!.motionPaused).toBe(false);
      expect(u!.panelOpacity).toBe(100);
      for (const id of MOTION_PRESET_IDS) {
        await db.update(users).set({ motionPreset: id }).where(eq(users.id, u!.id));
      }
      await expect(
        db.update(users).set({ motionPreset: 'sparkle' }).where(eq(users.id, u!.id)),
      ).rejects.toThrow();
      await expect(
        db.update(users).set({ motionColour: '#FFF' }).where(eq(users.id, u!.id)),
      ).rejects.toThrow();
      await expect(
        db.update(users).set({ motionColour: '#7FD1A8' }).where(eq(users.id, u!.id)),
      ).rejects.toThrow();
    } finally {
      await close();
    }
  });

  // Lives here, not in contracts, because contracts has no node types.
  it.each([
    ['motion_preset', MOTION_PRESET_IDS],
    ['design', DESIGN_IDS],
    ['corners', CORNER_IDS],
    ['spacing', SPACING_IDS],
  ])('0031 CHECK for %s lists exactly the contract ids', (column, ids) => {
    const text = readFileSync(
      new URL('../../../packages/db/migrations/0031_looks.sql', import.meta.url),
      'utf8',
    );
    const list = new RegExp(`"users_${column}_check" CHECK \\("${column}" IN \\(([^)]*)\\)`).exec(
      text,
    )?.[1];
    expect(list?.split(',').map((v) => v.trim().slice(1, -1))).toEqual([...ids]);
  });

  it('0031 defaults a new row and rejects unknown looks, and 0032 switches the flag on', async () => {
    const { db, close } = createDb(container.getConnectionUri());
    try {
      const [u] = await db
        .insert(users)
        .values({ email: 'looks@desk.test', defaultCurrency: 'GBP' })
        .returning();
      expect([u!.design, u!.corners, u!.spacing]).toEqual(['glassy', 'own', 'comfortable']);
      for (const col of ['design', 'corners', 'spacing'] as const) {
        await expect(
          db
            .update(users)
            .set({ [col]: 'sparkle' })
            .where(eq(users.id, u!.id)),
        ).rejects.toThrow();
      }
      const [f] = await db.select().from(flags).where(eq(flags.key, 'appearance.looks'));
      expect(f?.defaultOn).toBe(true);
    } finally {
      await close();
    }
  });

  it('0018 accepts event-horizon, rejects unknown ids, and adds the flag off', async () => {
    const url = container.getConnectionUri();
    const { db, close } = createDb(url);
    try {
      const [u] = await db
        .insert(users)
        .values({ email: 'horizon@desk.test', defaultCurrency: 'GBP' })
        .returning();
      await db
        .update(users)
        .set({ motionPreset: 'event-horizon' as never })
        .where(eq(users.id, u!.id));
      await expect(
        db.update(users).set({ motionPreset: 'sparkle' }).where(eq(users.id, u!.id)),
      ).rejects.toThrow();
      const [f] = await db.select().from(flags).where(eq(flags.key, 'appearance.event_horizon'));
      expect(f?.defaultOn).toBe(false);
      // Re-running the migration's INSERT must not change a flag someone switched on.
      await db
        .update(flags)
        .set({ defaultOn: true })
        .where(eq(flags.key, 'appearance.event_horizon'));
      const migration = readFileSync(
        new URL('../../../packages/db/migrations/0018_event_horizon.sql', import.meta.url),
        'utf8',
      );
      expect(migration).not.toContain('UPDATE "users"');
      const insert = migration
        .split('--> statement-breakpoint')
        .find((st) => /INSERT INTO "flags"/.test(st))!;
      await db.execute(sql.raw(insert));
      const [again] = await db
        .select()
        .from(flags)
        .where(eq(flags.key, 'appearance.event_horizon'));
      expect(again?.defaultOn).toBe(true);
    } finally {
      await close();
    }
  });
});

describe('users free colours migration (0013)', () => {
  let container: StartedPostgreSqlContainer;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    await runMigrations(container.getConnectionUri());
  });

  afterAll(async () => {
    await container?.stop();
  });

  it('defaults to NULL and rejects anything but lowercase #rrggbb', async () => {
    const { db, close } = createDb(container.getConnectionUri());
    try {
      const [u] = await db
        .insert(users)
        .values({ email: 'free@desk.test', defaultCurrency: 'GBP' })
        .returning();
      expect([u!.accentCustom, u!.groundTint, u!.navColour]).toEqual([null, null, null]);
      await db
        .update(users)
        .set({ accentCustom: '#aabbcc', groundTint: '#000000', navColour: '#ffffff' })
        .where(eq(users.id, u!.id));
      await db
        .update(users)
        .set({ accentCustom: null, groundTint: null, navColour: null })
        .where(eq(users.id, u!.id));
      for (const bad of ['#FFF', '#AABBCC', 'red', '']) {
        for (const col of ['accentCustom', 'groundTint', 'navColour'] as const) {
          await expect(
            db
              .update(users)
              .set({ [col]: bad })
              .where(eq(users.id, u!.id)),
          ).rejects.toThrow();
        }
      }
    } finally {
      await close();
    }
  });
});
