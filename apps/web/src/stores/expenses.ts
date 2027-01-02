import { defineStore } from 'pinia';
import type {
  CreateExpenseRequestT,
  ExpenseResponseT,
  MonthSummaryT,
  PatchExpenseRequestT,
} from '@desk/contracts';
import { apiFetch, ApiError } from '../api/client.js';
import { useToast } from '@desk/ui';
import { uuidv7 } from '../offline/uuid.js';

/** YYYY-MM for the current month, in the viewer's local time. */
export function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

let loadMonthSeq = 0;
/** Deleted ids, each with the last load that may still hold the row: every one while the DELETE is
 * out (Infinity), afterwards only those started before the server confirmed. */
const deleted = new Map<string, number>();

export const useExpensesStore = defineStore('expenses', {
  state: () => ({
    expenses: [] as ExpenseResponseT[],
    /** Set when the month has more entries than the first page, which is all `expenses` holds. */
    nextCursor: null as string | null,
    summary: null as MonthSummaryT | null,
    currentMonth: currentMonth(),
    loading: false,
    error: null as string | null,
  }),
  actions: {
    async loadMonth(month?: string) {
      if (month) this.currentMonth = month;
      // Request sequencing: rapid prev/next clicks fire overlapping loads, and a slower earlier
      // response resolving after a faster later one would otherwise overwrite the current
      // month's data with a different month's — only the most recently *started* call may
      // apply its result.
      const seq = ++loadMonthSeq;
      this.loading = true;
      this.error = null;
      try {
        const res = await apiFetch<{
          expenses: ExpenseResponseT[];
          summary: MonthSummaryT;
          nextCursor?: string | null;
        }>(`/expenses?month=${encodeURIComponent(this.currentMonth)}`);
        if (seq !== loadMonthSeq) return;
        this.expenses = res.expenses.filter((e) => seq > (deleted.get(e.id) ?? 0));
        this.summary = res.summary;
        this.nextCursor = res.nextCursor ?? null;
      } catch (err) {
        if (seq !== loadMonthSeq) return;
        this.error = err instanceof ApiError ? err.code : String(err);
        // Another month's figures must not sit under the month now asked for.
        if (this.summary?.month !== this.currentMonth) {
          this.summary = null;
          this.expenses = [];
          this.nextCursor = null;
        }
      } finally {
        if (seq === loadMonthSeq) this.loading = false;
      }
    },

    /** Optimistic create: id is generated client-side (uuid v7, time-ordered — same
     * generator the offline queue uses, apps/web/src/offline/uuid.ts) so the row appears
     * immediately; rolled back with an undo toast on failure, and offered an "Undo" action
     * on success (delete-within-a-few-seconds). */
    async create(input: Omit<CreateExpenseRequestT, 'id'>) {
      const id = uuidv7();
      const optimistic: ExpenseResponseT = {
        id,
        description: input.description,
        date: input.date,
        categoryId: input.categoryId,
        paidWith: input.paidWith,
        kind: input.kind,
        notes: input.notes ?? null,
        amountOriginal: input.amount.minor,
        currencyOriginal: input.amount.currency,
        rateToDefault: null,
        rateDate: null,
        rateSource: null,
        amountDefault: null,
        rateOverridden: false,
        addedVia: 'dashboard',
        deletedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      this.expenses = [optimistic, ...this.expenses];

      const toast = useToast();
      try {
        const res = await apiFetch<{ expense: ExpenseResponseT }>('/expenses', {
          method: 'POST',
          body: JSON.stringify({ ...input, id }),
        });
        const i = this.expenses.findIndex((e) => e.id === id);
        if (i !== -1) this.expenses[i] = res.expense;
        void this.loadMonth();
        const toastId = toast.push('Expense added', 'info', 6000);
        // ponytail: real undo action wiring belongs to the Toast component's
        // click handler; expose the remove() call here for MonthView/ExpenseForm
        // to bind an "Undo" button to for this toastId.
        return { expense: res.expense, toastId, undo: () => this.remove(res.expense.id) };
      } catch (err) {
        this.expenses = this.expenses.filter((e) => e.id !== id);
        toast.push('Could not save expense — please retry', 'critical');
        throw err;
      }
    },

    /** Optimistic: the edit shows at once. A new amount, date or rate leaves the converted figure
     * pending (as a new expense does) until the server answers; a failed save restores the row. */
    async update(id: string, patch: PatchExpenseRequestT) {
      const i = this.expenses.findIndex((e) => e.id === id);
      const before = this.expenses[i];
      if (before) {
        const { amount } = patch;
        // Plain fields copy across as sent; amount and rateOverride are not row fields.
        const fields = Object.fromEntries(
          Object.entries(patch).filter(
            ([k, v]) => v !== undefined && k !== 'amount' && k !== 'rateOverride',
          ),
        ) as Partial<ExpenseResponseT>;
        // The edit form sends the amount and date every time: only a real change reconverts.
        const { date, rateOverride } = patch;
        const reconvert =
          (amount !== undefined &&
            (amount.minor !== before.amountOriginal ||
              amount.currency !== before.currencyOriginal)) ||
          (date !== undefined && date !== before.date) ||
          (rateOverride === null && before.rateOverridden) ||
          (!!rateOverride &&
            (!before.rateOverridden || Number(rateOverride.rate) !== Number(before.rateToDefault)));
        this.expenses[i] = {
          ...before,
          ...fields,
          ...(amount && { amountOriginal: amount.minor, currencyOriginal: amount.currency }),
          ...(reconvert && {
            amountDefault: null,
            rateToDefault: null,
            rateDate: null,
            rateSource: null,
          }),
        };
      }
      try {
        const res = await apiFetch<{ expense: ExpenseResponseT }>(`/expenses/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        const j = this.expenses.findIndex((e) => e.id === id);
        if (j !== -1) this.expenses[j] = res.expense;
        return res.expense;
      } catch (err) {
        const j = this.expenses.findIndex((e) => e.id === id);
        if (before && j !== -1) this.expenses[j] = before;
        throw err;
      }
    },

    /** Soft delete — used both by "delete" in MonthView and by the create-undo toast. Optimistic:
     * the row goes at once and returns to its place if the server refuses, unless the list is
     * another month's by then or a load has already brought it back. */
    async remove(id: string) {
      const i = this.expenses.findIndex((e) => e.id === id);
      const gone = this.expenses[i];
      const month = this.summary?.month;
      deleted.set(id, Infinity);
      this.expenses = this.expenses.filter((e) => e.id !== id);
      try {
        await apiFetch<void>(`/expenses/${id}`, { method: 'DELETE' });
        deleted.set(id, loadMonthSeq);
      } catch (err) {
        deleted.delete(id);
        if (gone && this.summary?.month === month && !this.expenses.some((e) => e.id === id)) {
          this.expenses.splice(Math.min(i, this.expenses.length), 0, gone);
        }
        throw err;
      }
    },

    async restore(id: string) {
      const res = await apiFetch<{ expense: ExpenseResponseT }>(`/expenses/${id}/restore`, {
        method: 'POST',
      });
      return res.expense;
    },
  },
});
