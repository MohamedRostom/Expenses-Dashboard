<script setup lang="ts">
/** This-month-vs-last-month deltas: total and top categories, via /summary/compare. */
import { computed, onMounted, ref } from 'vue';
import type { CategoryResponseT, CompareSummaryT } from '@desk/contracts';
import { DataTable, PanelFrame, type BoardColumn } from '@desk/ui';
import { apiFetch } from '../api/client.js';
import { formatMoney } from '../utils/format.js';
import { currentMonth } from '../stores/expenses.js';
import { useSessionStore } from '../stores/session.js';
import { toPanelErrorKind, type PanelErrorKind } from '../utils/errors.js';

const session = useSessionStore();
const currency = computed(() => session.user?.defaultCurrency ?? 'GBP');
const compare = ref<CompareSummaryT | null>(null);
const categoryNames = ref<Record<string, string>>({});
const loading = ref(false);
const errorKind = ref<PanelErrorKind | null>(null);

function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m! - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function categoryLabel(id: string): string {
  return categoryNames.value[id] ?? id;
}

async function load() {
  loading.value = true;
  errorKind.value = null;
  try {
    const a = currentMonth();
    const b = previousMonth(a);
    const [compareRes, categoriesRes] = await Promise.all([
      apiFetch<CompareSummaryT>(`/summary/compare?a=${a}&b=${b}`),
      apiFetch<{ categories: CategoryResponseT[] }>('/categories'),
    ]);
    compare.value = compareRes;
    categoryNames.value = Object.fromEntries(categoriesRes.categories.map((c) => [c.id, c.name]));
  } catch (err) {
    errorKind.value = toPanelErrorKind(err);
  } finally {
    loading.value = false;
  }
}

onMounted(load);

const total = computed(() => compare.value?.byCategory.reduce((acc, c) => acc + c.delta, 0) ?? 0);

const topCategories = computed(() =>
  [...(compare.value?.byCategory ?? [])]
    .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
    .slice(0, 3),
);

const columns: BoardColumn[] = [
  { key: 'name', label: 'Category' },
  { key: 'delta', label: 'Change', align: 'end', width: 'amount' },
];
const signed = (minor: number) => `${minor >= 0 ? '+' : ''}${formatMoney(minor, currency.value)}`;

defineExpose({ load });
</script>

<template>
  <div data-testid="month-compare">
    <PanelFrame
      heading="This month vs last month"
      :kind="loading ? 'loading' : errorKind ? 'error' : undefined"
      :code="errorKind ?? undefined"
    >
      <DataTable v-if="compare" :columns="columns" dense :caption="`${compare.a} vs ${compare.b}`">
        <tr>
          <td>Total</td>
          <td class="desk-col--amount">{{ signed(total) }}</td>
        </tr>
        <tr v-for="c in topCategories" :key="c.categoryId">
          <td>{{ categoryLabel(c.categoryId) }}</td>
          <td class="desk-col--amount">{{ signed(c.delta) }}</td>
        </tr>
      </DataTable>
    </PanelFrame>
  </div>
</template>

<style scoped>
/* Two columns only, so a signed sum in a lettered currency gets its width on a phone too. */
@media (max-width: 767.98px) {
  :root:not([data-design]) [data-testid='month-compare'] :deep(.desk-data-table .desk-col--amount) {
    width: 10rem;
  }
}
</style>
