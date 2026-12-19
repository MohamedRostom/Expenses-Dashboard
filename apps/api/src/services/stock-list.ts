import { and, asc, eq, sql } from 'drizzle-orm';
import { auditLog, stockListEntries, users, type Db } from '@desk/db';
import type { StocksBoardT, StocksPeriodT } from '@desk/contracts';
import { isListingId } from '@desk/core';
import { ApiError } from '../lib/api-error.js';
import type { SessionUser } from '../middleware/session.js';
import type { StocksService } from './stocks.js';
import { listingFigures, stocksCause } from './widget-figures.js';

/** A person's period and listing ids, in position order. */
export async function stockListOf(
  db: Db,
  userId: string,
): Promise<{ period: StocksPeriodT; listings: string[] }> {
  const [[u], rows] = await Promise.all([
    db.select({ period: users.stocksPeriod }).from(users).where(eq(users.id, userId)).limit(1),
    db
      .select({ id: stockListEntries.listingId })
      .from(stockListEntries)
      .where(eq(stockListEntries.userId, userId))
      .orderBy(asc(stockListEntries.position), asc(stockListEntries.addedAt)),
  ]);
  return { period: (u?.period ?? '1M') as StocksPeriodT, listings: rows.map((r) => r.id) };
}

/** The Stocks tab's list (spec 008). Reads never call the source; only an add's fetch does. */
export function createStockListService(deps: {
  db: Db;
  stocks: StocksService;
  clock: { now(): Date };
  maxListings: number;
}) {
  const { db, stocks, clock, maxListings } = deps;

  async function board(user: SessionUser): Promise<StocksBoardT> {
    const { period, listings: ids } = await stockListOf(db, user.id);
    const now = clock.now();
    const [listings, cause] = await Promise.all([
      ids.length > 0 ? listingFigures(db, ids, now) : [],
      stocksCause(db, now, stocks),
    ]);
    return {
      period,
      cap: maxListings,
      attribution: 'EODHD',
      listings,
      // stocksCause only ever answers one of these two.
      ...(cause && { cause: cause as NonNullable<StocksBoardT['cause']> }),
    };
  }

  async function add(user: SessionUser, ids: string[]): Promise<StocksBoardT> {
    const bad = ids.find((id) => !isListingId(id));
    if (bad !== undefined) {
      throw new ApiError('validation_failed', `${bad} is not a valid listing`, 422);
    }
    const { listings: have } = await stockListOf(db, user.id);
    const fresh = [...new Set(ids)].filter((id) => !have.includes(id));
    if (fresh.length > 0) {
      // A list already above a lowered cap stays as it is; it just cannot grow.
      if (have.length + fresh.length > maxListings) {
        throw new ApiError('list_full', 'Your list is full', 409, { cap: maxListings });
      }
      await stocks.ensureListings(fresh);
      // ponytail: count-then-insert can race two adds past the cap; accepted, as the per-person cap
      // does not guard the source budget (ensureListings' global count and the daily budget do) and
      // the web's busy flag blocks double clicks.
      // ponytail: two concurrent adds can take the same position, and order then falls back to added_at; add a unique (user_id, position) constraint if order ever matters more.
      await db.transaction(async (tx) => {
        const [top] = await tx
          .select({ n: sql<number>`coalesce(max(${stockListEntries.position}), -1)::int` })
          .from(stockListEntries)
          .where(eq(stockListEntries.userId, user.id));
        await tx
          .insert(stockListEntries)
          .values(
            fresh.map((listingId, i) => ({
              userId: user.id,
              listingId,
              position: (top?.n ?? -1) + 1 + i,
            })),
          )
          .onConflictDoNothing();
        await tx.insert(auditLog).values({
          userId: user.id,
          actor: 'user',
          action: 'stocks.list.add',
          subject: user.id,
          details: { ids: fresh }, // listing ids only, never prices
        });
      });
    }
    return board(user);
  }

  async function remove(user: SessionUser, id: string): Promise<void> {
    await db.transaction(async (tx) => {
      const gone = await tx
        .delete(stockListEntries)
        .where(and(eq(stockListEntries.userId, user.id), eq(stockListEntries.listingId, id)))
        .returning({ id: stockListEntries.listingId });
      if (gone.length === 0) throw new ApiError('not_found', 'Listing not on your list', 404);
      await tx.insert(auditLog).values({
        userId: user.id,
        actor: 'user',
        action: 'stocks.list.remove',
        subject: id,
        details: { id },
      });
    });
  }

  async function setPeriod(user: SessionUser, period: StocksPeriodT): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.update(users).set({ stocksPeriod: period }).where(eq(users.id, user.id));
      await tx.insert(auditLog).values({
        userId: user.id,
        actor: 'user',
        action: 'stocks.period.set',
        subject: user.id,
        details: { period },
      });
    });
  }

  return { board, add, remove, setPeriod };
}

export type StockListService = ReturnType<typeof createStockListService>;
