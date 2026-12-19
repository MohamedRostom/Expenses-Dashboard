<script setup lang="ts">
/** The Stocks tab (spec 008): one glass panel per company on the person's list, four to a row at most. */
import { computed, onMounted, ref } from 'vue';
import { Button, Dialog, EmptyState, PanelFrame } from '@desk/ui';
import type { ListingResultT, StocksBoardT, StocksPeriodT } from '@desk/contracts';
import { ApiError } from '../api/client.js';
import {
  addToStockList,
  getStockList,
  removeFromStockList,
  setStocksPeriod,
} from '../api/stocks.js';
import { toPanelErrorKind, type PanelErrorKind } from '../utils/errors.js';
import { CAUSE_COPY } from '../components/widgets/cause-copy.js';
import ListingPicker, { stocksWriteError } from '../components/widgets/ListingPicker.vue';
import PeriodPicker from '../components/widgets/PeriodPicker.vue';
import StockRow from '../components/widgets/StockRow.vue';

const board = ref<StocksBoardT | null>(null);
const loadError = ref<PanelErrorKind | null>(null);
const period = ref<StocksPeriodT>('1M');
const writeError = ref('');
const busy = ref(false);
const pickerOpen = ref(false);
// A newer write wins: an answer for an older one is dropped.
let seq = 0;

const held = computed(() => board.value?.listings.length ?? 0);
const cap = computed(() => board.value?.cap ?? 0);
const full = computed(() => held.value >= cap.value);
const heldIds = computed(() => board.value?.listings.map((l) => l.id) ?? []);

/** Copy for a failed write, by the API's error code; add errors reuse the picker's copy. */
function errorCopy(err: unknown, fallback: string): string {
  if (!(err instanceof ApiError)) return fallback;
  if (err.code === 'feature_unavailable') return "The stock list isn't available on this server.";
  return stocksWriteError(err);
}

onMounted(async () => {
  try {
    const b = await getStockList();
    board.value = b;
    period.value = b.period;
  } catch (err) {
    loadError.value = toPanelErrorKind(err);
  }
});

async function choosePeriod(p: StocksPeriodT) {
  period.value = p; // the panels redraw first; a failed save keeps the choice
  writeError.value = '';
  try {
    await setStocksPeriod(p);
  } catch (err) {
    writeError.value = errorCopy(err, 'Failed to save the period.');
  }
}

async function add(picked: ListingResultT[]) {
  if (busy.value) return;
  busy.value = true;
  writeError.value = '';
  const mine = ++seq;
  try {
    const b = await addToStockList(picked.map((l) => l.id));
    if (mine === seq) board.value = b;
    pickerOpen.value = false;
  } catch (err) {
    writeError.value = errorCopy(err, 'Failed to add company.');
    pickerOpen.value = false;
  } finally {
    busy.value = false;
  }
}

async function remove(id: string) {
  writeError.value = '';
  const mine = ++seq;
  const before = board.value;
  if (before) board.value = { ...before, listings: before.listings.filter((l) => l.id !== id) };
  try {
    await removeFromStockList(id);
  } catch (err) {
    if (mine === seq) board.value = before;
    writeError.value = errorCopy(err, 'Failed to remove company.');
  }
}
</script>

<template>
  <main class="desk-stocks-view">
    <PanelFrame v-if="loadError" kind="error" :code="loadError" title="Stocks" />
    <PanelFrame v-else-if="!board" kind="loading" title="Stocks" />
    <template v-else>
      <header class="desk-stocks-head">
        <PeriodPicker :model-value="period" @update:model-value="choosePeriod" />
        <Button type="button" :disabled="full" @click="pickerOpen = true">Add company</Button>
      </header>
      <p v-if="full" role="status" class="desk-stocks-note">
        Your list is full: {{ cap }} companies. Remove one to add another.
      </p>
      <p v-if="board.cause" role="status" class="desk-stocks-note">{{ CAUSE_COPY[board.cause] }}</p>
      <p v-if="writeError" role="alert" class="desk-stocks-error">{{ writeError }}</p>

      <EmptyState
        v-if="board.listings.length === 0"
        title="No companies yet"
        description="Add a US or London company to follow its closing prices."
      />
      <template v-else>
        <ul class="desk-stocks-grid">
          <StockRow v-for="l in board.listings" :key="l.id" :listing="l" :period="period" panel>
            <template #actions>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                :aria-label="`Remove ${l.name}`"
                @click="remove(l.id)"
              >
                Remove
              </Button>
            </template>
          </StockRow>
        </ul>
        <footer class="desk-stocks-foot">
          <span>End-of-day closes, for information only.</span>
          <span>Data by {{ board.attribution }}</span>
        </footer>
      </template>

      <Dialog :open="pickerOpen" title="Add company" placement="sheet" @close="pickerOpen = false">
        <ListingPicker
          :exclude="heldIds"
          :cap="cap"
          :max="Math.max(0, cap - held)"
          :busy="busy"
          @add="add"
        />
      </Dialog>
    </template>
  </main>
</template>

<style scoped>
.desk-stocks-view {
  padding: var(--space-4) var(--gutter);
  max-width: var(--content-max);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.desk-stocks-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.desk-stocks-note,
.desk-stocks-error {
  margin: 0;
  font-size: var(--text-sm);
}
.desk-stocks-note {
  color: var(--color-fg-muted);
}
/* Four columns from 1024 px, two from 640 px, one below. */
.desk-stocks-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-4);
  list-style: none;
  margin: 0;
  padding: 0;
}
@media (min-width: 640px) {
  .desk-stocks-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (min-width: 1024px) {
  .desk-stocks-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.desk-stocks-foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--text-xs);
  color: var(--color-fg-muted);
}
</style>
