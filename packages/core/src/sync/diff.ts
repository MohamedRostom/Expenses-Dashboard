import type { MappedRemote } from './mapping.js';

export interface LocalRow {
  id: string;
  notionPageId: string | null;
  updatedAt: string; // ISO timestamp
  deletedAt: string | null;
  description: string;
  amountOriginal: number;
  currencyOriginal: string;
  expenseDate: string;
  categoryName: string | null;
  paidWith: string;
  kind: string;
  notes: string | null;
  addedVia: string;
}

export type RemoteRow = MappedRemote;

/** A remote row that failed mapping (see mapping.ts `fromNotionProperties`) — the caller
 * passes these through untouched so diff() can report them, never crash on them. */
export interface InvalidRemoteRow {
  invalid: true;
  reason: string;
  raw: unknown;
  pageId?: string;
}

export type Direction = 'to_notion' | 'from_notion' | 'both';

export interface SyncCursor {
  lastSyncAt: string; // ISO timestamp
}

export interface ToNotionEntry {
  row: LocalRow;
  op: 'create' | 'update' | 'archive';
}

export interface ToLocalEntry {
  row: RemoteRow;
  op: 'create' | 'update' | 'delete';
}

export interface Conflict {
  local: LocalRow;
  remote: RemoteRow;
  winner: 'local' | 'remote';
}

/** A remote row whose Expense ID names a live local row that has lost its link: store the page id
 * on that row instead of creating a copy on either side. */
export interface ToLink {
  localId: string;
  pageId: string;
  lastEditedTime: string;
}

export interface Skipped {
  remote: unknown;
  reason: string;
}

export interface DiffResult {
  toNotion: ToNotionEntry[];
  toLocal: ToLocalEntry[];
  conflicts: Conflict[];
  skipped: Skipped[];
  toLink: ToLink[];
}

/** True when a matched local/remote pair have the same expense content — ignores id/pageId/
 * timestamps, which by definition differ (or are irrelevant) between the two sides. */
function contentEqual(l: LocalRow, r: RemoteRow): boolean {
  return (
    l.description === r.description &&
    l.amountOriginal === r.amountOriginal &&
    l.currencyOriginal === r.currencyOriginal &&
    l.expenseDate === r.expenseDate &&
    l.categoryName === r.categoryName &&
    l.paidWith === r.paidWith &&
    l.kind === r.kind &&
    l.notes === r.notes
  );
}

function includes(direction: Direction, side: 'to_notion' | 'from_notion'): boolean {
  return direction === 'both' || direction === side;
}

/**
 * Pure diff between local expense rows and remote Notion pages. No I/O.
 *
 * `cursor`: the connection's last successful sync time, or `null`. Passing `null` forces a
 * FULL RECONCILE pass — incremental "changed since cursor" filtering is bypassed and every
 * matched/unmatched row is considered. The caller passes `null` on: the very first sync for a
 * connection ("first sync imports existing rows"), and the sync immediately after `direction`
 * changes to include a side it didn't before ("full reconcile on switch to both" /
 * "direction change semantics") — both are the same signal to this function.
 *
 * Matching key: `local.notionPageId` <-> `remote.pageId`. An unmatched remote row whose
 * `expenseId` names a live local row with no link is matched to it (`toLink`) before anything
 * is created, so a lost link never makes a copy.
 *
 * Every unmatched remote row is imported when the direction includes `from_notion`, whatever its
 * edit time: the cursor only decides which matched pairs changed. A matched pair whose content
 * is already equal is skipped on every pass. A relinked pair is compared in the same pass as its
 * link. When content differs and neither side moved since the cursor, the pair is settled now:
 * newer side wins under `both`, the allowed side is written under a one-way direction (no conflict
 * is recorded there, since the other side may never be written).
 */
export function diff(
  local: LocalRow[],
  remote: (RemoteRow | InvalidRemoteRow)[],
  cursor: SyncCursor | null,
  direction: Direction,
): DiffResult {
  const toNotion: ToNotionEntry[] = [];
  const toLocal: ToLocalEntry[] = [];
  const conflicts: Conflict[] = [];
  const skipped: Skipped[] = [];
  const toLink: ToLink[] = [];

  const validRemote: RemoteRow[] = [];
  const invalidPageIds = new Set<string>();
  for (const r of remote) {
    if ('invalid' in r && r.invalid) {
      if (r.pageId) invalidPageIds.add(r.pageId);
      skipped.push({ remote: r.raw, reason: r.reason });
    } else if ((r as RemoteRow).archived) {
      // Real Notion's data source query excludes archived pages by default, so a linked local
      // row whose remote page got archived shows up here as simply *absent* — the existing
      // "linked pageId no longer present" branch below already handles that as a delete. A
      // caller (or a fake/mock) that includes archived rows anyway must not have diff() match
      // them as if they still existed.
      continue;
    } else {
      validRemote.push(r as RemoteRow);
    }
  }

  const linkedPageIds = new Set(local.map((l) => l.notionPageId).filter(Boolean));
  const relinkable = new Map(
    local.filter((l) => !l.notionPageId && !l.deletedAt).map((l) => [l.id, l]),
  );
  const linkedLocalIds = new Set<string>();
  // Duplicate Expense IDs: the oldest page (then the smallest page id) is the one relinked, so
  // the choice doesn't depend on Notion's return order. Imports keep that order.
  const candidates = [...validRemote].sort(
    (a, b) =>
      (a.lastEditedTime < b.lastEditedTime ? -1 : a.lastEditedTime > b.lastEditedTime ? 1 : 0) ||
      (a.pageId < b.pageId ? -1 : a.pageId > b.pageId ? 1 : 0),
  );
  for (const r of candidates) {
    const l = r.expenseId ? relinkable.get(r.expenseId) : undefined;
    if (!l || linkedPageIds.has(r.pageId) || linkedLocalIds.has(l.id)) continue;
    linkedLocalIds.add(l.id);
    toLink.push({ localId: l.id, pageId: r.pageId, lastEditedTime: r.lastEditedTime });
  }
  const relinkPage = new Map(toLink.map((t) => [t.localId, t.pageId]));

  const remoteByPageId = new Map(validRemote.map((r) => [r.pageId, r]));
  const matchedPageIds = new Set<string>();

  const changedSince = (iso: string) => cursor === null || iso > cursor.lastSyncAt;

  for (const l0 of local) {
    // A row being relinked this pass is compared against its page like any matched pair.
    const relinked = l0.notionPageId ? undefined : relinkPage.get(l0.id);
    const l = relinked ? { ...l0, notionPageId: relinked } : l0;
    if (!l.notionPageId) {
      // No remote link yet: a create candidate for Notion.
      if (includes(direction, 'to_notion') && !l.deletedAt) {
        toNotion.push({ row: l, op: 'create' });
      }
      continue;
    }

    const r = remoteByPageId.get(l.notionPageId);
    if (!r) {
      // A page Desk can't read is not a deleted page.
      if (invalidPageIds.has(l.notionPageId)) continue;
      // Linked pageId no longer present in the (complete) remote list: deleted on Notion's side.
      if (includes(direction, 'from_notion')) {
        toLocal.push({
          row: {
            pageId: l.notionPageId,
            lastEditedTime: l.updatedAt,
            archived: true,
            description: l.description,
            amountOriginal: l.amountOriginal,
            currencyOriginal: l.currencyOriginal,
            expenseDate: l.expenseDate,
            categoryName: l.categoryName,
            paidWith: l.paidWith,
            kind: l.kind,
            notes: l.notes,
            addedVia: l.addedVia,
            expenseId: l.id,
          },
          op: 'delete',
        });
      }
      continue;
    }

    matchedPageIds.add(r.pageId);

    if (l.deletedAt) {
      if (includes(direction, 'to_notion')) toNotion.push({ row: l, op: 'archive' });
      continue;
    }

    // A pair that already agrees has nothing to write, whichever side moved since the cursor.
    // Without this, a full reconcile (no cursor) made a conflict of every pair, and the
    // cursor's two-minute overlap would bounce each pass's own writes back and forth.
    if (contentEqual(l, r)) continue;

    const localChanged = changedSince(l.updatedAt);
    const remoteChanged = changedSince(r.lastEditedTime);
    // Neither side moved since the cursor yet the content differs: a pair never compared since
    // its link was made, or a write that failed. Settle it now or it would differ for good.
    const stale = !localChanged && !remoteChanged;

    if ((localChanged && remoteChanged) || (stale && direction === 'both')) {
      // Both sides moved since the cursor, or this is a full reconcile, or (under `both`) neither
      // side moved but the content differs (`stale`): compare timestamps directly. Tie goes to
      // Desk (local). Comparison is on ISO strings, which sort lexicographically the same as
      // chronologically — correct regardless of which machine's clock is skewed.
      const winner: 'local' | 'remote' = l.updatedAt >= r.lastEditedTime ? 'local' : 'remote';
      conflicts.push({ local: l0, remote: r, winner });
      if (winner === 'local' && includes(direction, 'to_notion')) {
        toNotion.push({ row: l, op: 'update' });
      } else if (winner === 'remote' && includes(direction, 'from_notion')) {
        toLocal.push({ row: r, op: 'update' });
      }
    } else if ((localChanged || stale) && includes(direction, 'to_notion')) {
      toNotion.push({ row: l, op: 'update' });
    } else if ((remoteChanged || stale) && includes(direction, 'from_notion')) {
      toLocal.push({ row: r, op: 'update' });
    }
  }

  if (includes(direction, 'from_notion')) {
    for (const r of validRemote) {
      if (matchedPageIds.has(r.pageId)) continue;
      // Unmatched remote row: always an import. Its edit time says nothing about whether Desk
      // has seen it (a row can be edited before the pass that would have found it).
      toLocal.push({ row: r, op: 'create' });
    }
  }

  return { toNotion, toLocal, conflicts, skipped, toLink };
}
