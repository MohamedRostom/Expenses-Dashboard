import { describe, expect, it } from 'vitest';
import { diff, type InvalidRemoteRow, type LocalRow, type RemoteRow } from './diff.js';

function localRow(overrides: Partial<LocalRow> = {}): LocalRow {
  return {
    id: 'exp-1',
    notionPageId: null,
    updatedAt: '2026-09-10T10:00:00.000Z',
    deletedAt: null,
    description: 'Coffee',
    amountOriginal: 350,
    currencyOriginal: 'GBP',
    expenseDate: '2026-09-10',
    categoryName: 'Eating out',
    paidWith: 'Card',
    kind: 'Variable',
    notes: null,
    addedVia: 'Dashboard',
    ...overrides,
  };
}

function remoteRow(overrides: Partial<RemoteRow> = {}): RemoteRow {
  return {
    pageId: 'page-1',
    lastEditedTime: '2026-09-10T10:00:00.000Z',
    archived: false,
    description: 'Coffee',
    amountOriginal: 350,
    currencyOriginal: 'GBP',
    expenseDate: '2026-09-10',
    categoryName: 'Eating out',
    paidWith: 'Card',
    kind: 'Variable',
    notes: null,
    addedVia: 'Notion',
    expenseId: null,
    ...overrides,
  };
}

describe('diff', () => {
  it('create both sides: unlinked local row -> toNotion create, unlinked remote row -> toLocal create', () => {
    const local = [localRow({ id: 'local-only', notionPageId: null })];
    const remote = [remoteRow({ pageId: 'remote-only' })];
    const cursor = { lastSyncAt: '2026-09-09T00:00:00.000Z' };

    const result = diff(local, remote, cursor, 'both');

    expect(result.toNotion).toEqual([{ row: local[0], op: 'create' }]);
    expect(result.toLocal).toEqual([{ row: remote[0], op: 'create' }]);
    expect(result.conflicts).toEqual([]);
    expect(result.skipped).toEqual([]);
  });

  it('edit both sides since cursor: matched pair, only local changed -> toNotion update only', () => {
    const cursor = { lastSyncAt: '2026-09-10T00:00:00.000Z' };
    const local = [localRow({ notionPageId: 'page-1', updatedAt: '2026-09-11T00:00:00.000Z' })];
    const remote = [
      remoteRow({
        pageId: 'page-1',
        lastEditedTime: '2026-09-05T00:00:00.000Z',
        description: 'Tea',
      }),
    ];

    const result = diff(local, remote, cursor, 'both');

    expect(result.toNotion).toEqual([{ row: local[0], op: 'update' }]);
    expect(result.toLocal).toEqual([]);
    expect(result.conflicts).toEqual([]);
  });

  it('edit both sides since cursor: matched pair, both changed -> conflict, later edit wins', () => {
    const cursor = { lastSyncAt: '2026-09-10T00:00:00.000Z' };
    const local = [localRow({ notionPageId: 'page-1', updatedAt: '2026-09-11T00:00:00.000Z' })];
    const remote = [
      remoteRow({
        pageId: 'page-1',
        lastEditedTime: '2026-09-12T00:00:00.000Z',
        description: 'Tea',
      }),
    ];

    const result = diff(local, remote, cursor, 'both');

    expect(result.conflicts).toEqual([{ local: local[0], remote: remote[0], winner: 'remote' }]);
    expect(result.toLocal).toEqual([{ row: remote[0], op: 'update' }]);
    expect(result.toNotion).toEqual([]);
  });

  it('delete one side: local row linked to a page no longer in the (complete) remote list -> toLocal delete', () => {
    const cursor = { lastSyncAt: '2026-09-10T00:00:00.000Z' };
    const local = [localRow({ notionPageId: 'page-gone', updatedAt: '2026-09-11T00:00:00.000Z' })];

    const result = diff(local, [], cursor, 'both');

    expect(result.toLocal).toHaveLength(1);
    expect(result.toLocal[0]?.op).toBe('delete');
    expect(result.toLocal[0]?.row.pageId).toBe('page-gone');
  });

  it('delete one side: to_notion-only direction does not act on a remote-side delete', () => {
    const cursor = { lastSyncAt: '2026-09-10T00:00:00.000Z' };
    const local = [localRow({ notionPageId: 'page-gone', updatedAt: '2026-09-11T00:00:00.000Z' })];

    const result = diff(local, [], cursor, 'to_notion');

    expect(result.toLocal).toEqual([]);
  });

  it('clock skew: remote clock ahead of wall time still compares correctly as ISO strings', () => {
    const cursor = { lastSyncAt: '2026-09-10T00:00:00.000Z' };
    const local = [localRow({ notionPageId: 'page-1', updatedAt: '2026-09-11T00:00:00.000Z' })];
    // Remote's clock is far ahead (a skewed server) but still later in ISO terms -> remote wins.
    const remote = [
      remoteRow({
        pageId: 'page-1',
        lastEditedTime: '2099-01-01T00:00:00.000Z',
        description: 'Tea',
      }),
    ];

    const result = diff(local, remote, cursor, 'both');

    expect(result.conflicts[0]?.winner).toBe('remote');
  });

  it('tie goes to Desk: identical timestamps on both sides resolve to local', () => {
    const cursor = { lastSyncAt: '2026-09-10T00:00:00.000Z' };
    const ts = '2026-09-11T00:00:00.000Z';
    const local = [localRow({ notionPageId: 'page-1', updatedAt: ts })];
    const remote = [remoteRow({ pageId: 'page-1', lastEditedTime: ts, description: 'Tea' })];

    const result = diff(local, remote, cursor, 'both');

    expect(result.conflicts).toEqual([{ local: local[0], remote: remote[0], winner: 'local' }]);
    expect(result.toNotion).toEqual([{ row: local[0], op: 'update' }]);
    expect(result.toLocal).toEqual([]);
  });

  it('invalid remote row is skipped with a reason, never thrown', () => {
    const invalid: InvalidRemoteRow = {
      invalid: true,
      reason: 'missing or invalid Amount',
      raw: { id: 'page-bad' },
    };
    const cursor = { lastSyncAt: '2026-09-10T00:00:00.000Z' };

    const result = diff([], [invalid], cursor, 'both');

    expect(result.skipped).toEqual([
      { remote: { id: 'page-bad' }, reason: 'missing or invalid Amount' },
    ]);
    expect(result.toLocal).toEqual([]);
  });

  it('first sync (cursor null) imports all pre-existing unmatched remote rows, not just recently edited ones', () => {
    const remote = [
      remoteRow({ pageId: 'old-1', lastEditedTime: '2020-01-01T00:00:00.000Z' }),
      remoteRow({ pageId: 'old-2', lastEditedTime: '2021-06-15T00:00:00.000Z' }),
    ];

    const result = diff([], remote, null, 'from_notion');

    expect(result.toLocal).toEqual([
      { row: remote[0], op: 'create' },
      { row: remote[1], op: 'create' },
    ]);
  });

  it('direction change semantics: a prior to_notion-only local row now also considered for from_notion once direction includes it', () => {
    // Simulates: connection was to_notion only (this local row was pushed and linked); user
    // switches to `both`. The very next diff call passes cursor: null to force the reconcile.
    // Content genuinely differs (description) so this exercises conflict *resolution*, not just
    // the "changed since" bookkeeping — a full reconcile with identical content is covered
    // separately below and must NOT report a conflict.
    const local = [
      localRow({
        notionPageId: 'page-1',
        updatedAt: '2026-09-01T00:00:00.000Z',
        description: 'Coffee (local)',
      }),
    ];
    const remote = [
      remoteRow({
        pageId: 'page-1',
        lastEditedTime: '2026-09-05T00:00:00.000Z',
        description: 'Coffee (remote)',
      }),
    ];

    const result = diff(local, remote, null, 'both');

    // Both sides differ (full reconcile treats both as "changed"): conflict, remote is later.
    expect(result.conflicts).toEqual([{ local: local[0], remote: remote[0], winner: 'remote' }]);
    expect(result.toLocal).toEqual([{ row: remote[0], op: 'update' }]);
  });

  it('full reconcile of a matched pair with identical content reports no conflict', () => {
    // C2/Important-list fix: cursor === null used to mean "every matched row is a conflict",
    // regardless of whether the two sides actually agree — writing two sync_conflict versions
    // per expense on every single first sync.
    const local = [localRow({ notionPageId: 'page-1', updatedAt: '2020-01-01T00:00:00.000Z' })];
    const remote = [remoteRow({ pageId: 'page-1', lastEditedTime: '2021-01-01T00:00:00.000Z' })];

    const result = diff(local, remote, null, 'both');

    expect(result.conflicts).toEqual([]);
    expect(result.toLocal).toEqual([]);
    expect(result.toNotion).toEqual([]);
  });

  it('full reconcile on switch to both: pre-existing unlinked remote rows are imported even though direction was from_notion-exclusive before', () => {
    const local = [localRow({ id: 'already-synced', notionPageId: 'page-synced' })];
    const remote = [
      remoteRow({ pageId: 'page-synced' }),
      remoteRow({ pageId: 'page-new', lastEditedTime: '2019-01-01T00:00:00.000Z' }),
    ];

    const result = diff(local, remote, null, 'both');

    expect(result.toLocal.some((e) => e.row.pageId === 'page-new' && e.op === 'create')).toBe(true);
  });

  describe('BUG-009', () => {
    const cursor = { lastSyncAt: '2026-09-10T12:00:00.000Z' };

    it('imports an unmatched remote row with lastEditedTime <= cursor for both and from_notion, never for to_notion', () => {
      const old = remoteRow({ pageId: 'old', lastEditedTime: '2026-09-10T11:59:00.000Z' });
      const atCursor = remoteRow({ pageId: 'at', lastEditedTime: cursor.lastSyncAt });
      for (const d of ['both', 'from_notion'] as const) {
        const r = diff([], [old, atCursor], cursor, d);
        expect(r.toLocal).toEqual([
          { row: old, op: 'create' },
          { row: atCursor, op: 'create' },
        ]);
      }
      expect(diff([], [old], cursor, 'to_notion').toLocal).toEqual([]);
    });

    it('links a remote row whose expenseId names a live local row with no notionPageId onto toLink, with no toLocal or toNotion create', () => {
      const l = localRow({ id: 'exp-9' });
      const r = remoteRow({
        pageId: 'p9',
        expenseId: 'exp-9',
        lastEditedTime: '2026-09-10T11:00:00.000Z',
      });
      const result = diff([l], [r], cursor, 'both');
      expect(result.toLink).toEqual([
        { localId: 'exp-9', pageId: 'p9', lastEditedTime: '2026-09-10T11:00:00.000Z' },
      ]);
      expect(result.toLocal).toEqual([]);
      expect(result.toNotion).toEqual([]);
    });

    it('does not link when the local row is deleted or already linked', () => {
      const r = remoteRow({ pageId: 'p9', expenseId: 'exp-9' });
      const deleted = diff(
        [localRow({ id: 'exp-9', deletedAt: '2026-09-09T00:00:00.000Z' })],
        [r],
        cursor,
        'both',
      );
      expect(deleted.toLink).toEqual([]);
      expect(deleted.toLocal).toEqual([{ row: r, op: 'create' }]);

      const linked = diff([localRow({ id: 'exp-9', notionPageId: 'other' })], [r], cursor, 'both');
      expect(linked.toLink).toEqual([]);
      expect(linked.toLocal.filter((e) => e.op === 'create')).toEqual([{ row: r, op: 'create' }]);
    });

    it('a linked row whose page failed mapping is skipped, never deleted (both and from_notion)', () => {
      const l = localRow({ notionPageId: 'page-bad' });
      const invalid: InvalidRemoteRow = {
        invalid: true,
        reason: 'missing or invalid Amount',
        raw: { id: 'page-bad' },
        pageId: 'page-bad',
      };
      for (const d of ['both', 'from_notion'] as const) {
        const result = diff([l], [invalid], cursor, d);
        expect(result.toLocal.filter((e) => e.op === 'delete')).toEqual([]);
        expect(result.skipped).toEqual([
          { remote: { id: 'page-bad' }, reason: 'missing or invalid Amount' },
        ]);
      }
    });

    it('a linked row whose page is absent still gets a delete (guard for the invalid-page skip)', () => {
      const l = localRow({ notionPageId: 'page-gone' });
      const other: InvalidRemoteRow = {
        invalid: true,
        reason: 'x',
        raw: {},
        pageId: 'page-other',
      };
      const result = diff([l], [other], cursor, 'from_notion');
      expect(result.toLocal.map((e) => e.op)).toEqual(['delete']);
    });

    it('relinks onto toLink with no create under to_notion and from_notion', () => {
      const l = localRow({ id: 'exp-9' });
      const r = remoteRow({
        pageId: 'p9',
        expenseId: 'exp-9',
        lastEditedTime: '2026-09-10T11:00:00.000Z',
      });
      for (const d of ['to_notion', 'from_notion'] as const) {
        const result = diff([l], [r], cursor, d);
        expect(result.toLink).toEqual([
          { localId: 'exp-9', pageId: 'p9', lastEditedTime: '2026-09-10T11:00:00.000Z' },
        ]);
        expect(result.toNotion.filter((e) => e.op === 'create')).toEqual([]);
        expect(result.toLocal.filter((e) => e.op === 'create')).toEqual([]);
      }
    });

    it('skips a matched pair with equal content when both sides changed since the cursor — no entry, no conflict', () => {
      const l = localRow({ notionPageId: 'page-1', updatedAt: '2026-09-11T00:00:00.000Z' });
      const r = remoteRow({ pageId: 'page-1', lastEditedTime: '2026-09-12T00:00:00.000Z' });
      const result = diff([l], [r], cursor, 'both');
      expect(result.toNotion).toEqual([]);
      expect(result.toLocal).toEqual([]);
      expect(result.conflicts).toEqual([]);
    });

    it('a deleted local row whose linked remote page has equal content still produces an archive', () => {
      const l = localRow({
        notionPageId: 'page-1',
        deletedAt: '2026-09-11T00:00:00.000Z',
        updatedAt: '2026-09-11T00:00:00.000Z',
      });
      const r = remoteRow({ pageId: 'page-1', lastEditedTime: '2026-09-12T00:00:00.000Z' });
      const result = diff([l], [r], cursor, 'both');
      expect(result.toNotion).toEqual([{ row: l, op: 'archive' }]);
    });

    describe('relinked and stale pairs', () => {
      const old = '2026-09-01T00:00:00.000Z';

      it('compares a relinked pair in the same pass: remote newer -> conflict and a local update, no creates', () => {
        const l = localRow({ id: 'exp-9', updatedAt: '2026-09-02T00:00:00.000Z' });
        const r = remoteRow({
          pageId: 'p9',
          expenseId: 'exp-9',
          lastEditedTime: '2026-09-03T00:00:00.000Z',
          amountOriginal: 999,
        });
        const result = diff([l], [r], null, 'both');
        expect(result.toLink).toHaveLength(1);
        expect(result.conflicts).toEqual([{ local: l, remote: r, winner: 'remote' }]);
        expect(result.toLocal).toEqual([{ row: r, op: 'update' }]);
        expect(result.toNotion).toEqual([]);
      });

      it('a relinked pair Desk wins carries the page id on the toNotion update row', () => {
        const l = localRow({ id: 'exp-9', updatedAt: '2026-09-03T00:00:00.000Z' });
        const r = remoteRow({
          pageId: 'p9',
          expenseId: 'exp-9',
          lastEditedTime: '2026-09-02T00:00:00.000Z',
          amountOriginal: 999,
        });
        const result = diff([l], [r], null, 'both');
        expect(result.conflicts).toHaveLength(1);
        expect(result.toNotion).toEqual([{ row: { ...l, notionPageId: 'p9' }, op: 'update' }]);
        expect(result.toLocal).toEqual([]);
      });

      it('a stale pair (both sides before the cursor, content differs) is settled', () => {
        const l = localRow({ notionPageId: 'page-1', updatedAt: old, amountOriginal: 1 });
        const r = remoteRow({ pageId: 'page-1', lastEditedTime: '2026-09-02T00:00:00.000Z' });
        const both = diff([l], [r], cursor, 'both');
        expect(both.conflicts).toEqual([{ local: l, remote: r, winner: 'remote' }]);
        expect(both.toLocal).toEqual([{ row: r, op: 'update' }]);

        const toNotion = diff([l], [r], cursor, 'to_notion');
        expect(toNotion.toNotion).toEqual([{ row: l, op: 'update' }]);
        expect(toNotion.conflicts).toEqual([]);
        expect(toNotion.toLocal).toEqual([]);

        const fromNotion = diff([l], [r], cursor, 'from_notion');
        expect(fromNotion.toLocal).toEqual([{ row: r, op: 'update' }]);
        expect(fromNotion.conflicts).toEqual([]);
        expect(fromNotion.toNotion).toEqual([]);
      });

      it('converges: once the loser holds the winner content, the next diff has no writes or conflicts', () => {
        for (const direction of ['both', 'to_notion', 'from_notion'] as const) {
          const l = localRow({ notionPageId: 'page-1', updatedAt: old, amountOriginal: 1 });
          const r = remoteRow({ pageId: 'page-1', lastEditedTime: '2026-09-02T00:00:00.000Z' });
          const first = diff([l], [r], cursor, direction);
          const writesLocal = first.toLocal.length > 0;
          const l2 = writesLocal ? { ...l, amountOriginal: r.amountOriginal } : l;
          const r2 = writesLocal ? r : { ...r, amountOriginal: l.amountOriginal };
          const second = diff([l2], [r2], cursor, direction);
          expect(second.toNotion).toEqual([]);
          expect(second.toLocal).toEqual([]);
          expect(second.conflicts).toEqual([]);
        }
      });

      it('duplicate Expense IDs: the older page (then the smaller page id) is relinked, whatever the input order', () => {
        const l = localRow({ id: 'exp-9' });
        const a = remoteRow({
          pageId: 'pa',
          expenseId: 'exp-9',
          lastEditedTime: '2026-09-03T00:00:00.000Z',
        });
        const b = remoteRow({
          pageId: 'pb',
          expenseId: 'exp-9',
          lastEditedTime: '2026-09-02T00:00:00.000Z',
        });
        const c = remoteRow({
          pageId: 'pc',
          expenseId: 'exp-9',
          lastEditedTime: '2026-09-02T00:00:00.000Z',
        });
        const forward = diff([l], [a, b, c], cursor, 'both');
        const backward = diff([l], [c, b, a], cursor, 'both');
        expect(forward.toLink).toEqual([
          { localId: 'exp-9', pageId: 'pb', lastEditedTime: '2026-09-02T00:00:00.000Z' },
        ]);
        expect(backward.toLink).toEqual(forward.toLink);
        expect(forward.toLocal.filter((e) => e.op === 'create').map((e) => e.row.pageId)).toEqual([
          'pa',
          'pc',
        ]);
        expect(backward.toLocal.filter((e) => e.op === 'create').map((e) => e.row.pageId)).toEqual([
          'pc',
          'pa',
        ]);
      });
    });
  });
});
