<script setup lang="ts">
/** The Stocks tab (spec 008): one glass panel per company on the person's list, four to a row at most. */
import { computed, nextTick, onMounted, onUnmounted, ref, useId } from 'vue';
import { Button, Dialog, EmptyState, PanelFrame, useToast } from '@desk/ui';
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
import { isGone, markRemoved, reconcile, restore, sent, visible } from '../stores/stockRemovals.js';

const POLL_MS = 5 * 60 * 1000;

const board = ref<StocksBoardT | null>(null);
const loadError = ref<PanelErrorKind | null>(null);
const period = ref<StocksPeriodT>('1M');
const writeError = ref('');
const busy = ref(false);
const pickerOpen = ref(false);
const viewEl = ref<HTMLElement | null>(null);
// Writes in flight. When the last one settles the view must equal the server's list: one write that
// succeeded already tells us how (an add returns the board, a remove was applied optimistically);
// anything else (overlap, or a failure) is settled by reading the list once. GET /stocks/list reads
// cached closes, with no source call.
let inflight = 0;
let writes = 0;
let writeGen = 0; // bumped by every write, so a read that began earlier can be told apart
const noteId = `stocks-full-${useId()}`;

// Pending removals (toast open) still count toward the cap; deleted ones (`gone`) don't, even if a stale board lists them.
const live = computed(() => (board.value?.listings ?? []).filter((l) => !isGone(l.id)));
const held = computed(() => live.value.length);
const cap = computed(() => board.value?.cap ?? 0);
const full = computed(() => held.value >= cap.value);
const shown = computed(() => visible(board.value?.listings ?? []));
const heldIds = computed(() => live.value.map((l) => l.id));

/** Copy for a failed write, by the API's error code; only adds reuse the picker's add copy. */
function errorCopy(err: unknown, fallback: string, isAdd = false): string {
  if (!(err instanceof ApiError)) return fallback;
  if (err.code === 'feature_unavailable') return "The stock list isn't available on this server.";
  return isAdd ? stocksWriteError(err) : fallback;
}

let unmounted = false;
let pollHandle: ReturnType<typeof setTimeout> | null = null;

/** Every board from the server goes through here, so a pending or just-sent removal stays hidden. */
function setBoard(b: StocksBoardT) {
  board.value = b;
  reconcile(b.listings);
}

/** The tab re-reads the stored closes (GET /stocks/list, never a source call) while it is visible. */
async function reload() {
  if (document.visibilityState === 'hidden' || inflight > 0 || unmounted) return;
  try {
    const gen = writeGen;
    const fresh = await getStockList();
    if (gen !== writeGen || inflight > 0 || unmounted) return; // a write started meanwhile: its settle reads the truth
    setBoard(fresh);
  } catch {
    /* silent: keep the current board */
  }
}
function tick() {
  void reload();
  pollHandle = setTimeout(tick, POLL_MS);
}
const onVisibility = () => {
  if (document.visibilityState === 'visible') void reload();
};

onMounted(async () => {
  try {
    const b = await getStockList();
    setBoard(b);
    period.value = b.period;
  } catch (err) {
    loadError.value = toPanelErrorKind(err);
  }
  if (unmounted) return;
  pollHandle = setTimeout(tick, POLL_MS);
  document.addEventListener('visibilitychange', onVisibility);
});
onUnmounted(() => {
  unmounted = true;
  if (pollHandle) clearTimeout(pollHandle);
  document.removeEventListener('visibilitychange', onVisibility);
});

function openPicker() {
  if (!full.value) pickerOpen.value = true;
}

async function choosePeriod(p: StocksPeriodT) {
  period.value = p; // the panels redraw first; a failed save keeps the choice
  writeError.value = '';
  try {
    await setStocksPeriod(p);
  } catch (err) {
    writeError.value = errorCopy(err, 'Failed to save the period.');
  }
}

function begin() {
  inflight++;
  writes++;
  writeGen++;
}

async function settle(onlyWrite: () => void) {
  if (--inflight > 0) return;
  const solo = writes === 1;
  writes = 0;
  if (solo) return onlyWrite();
  try {
    const fresh = await getStockList();
    // A write that started meanwhile is not in this read yet: keep the view, and let the next settle re-read.
    if (inflight === 0) setBoard(fresh);
    else writes++;
  } catch {
    writeError.value = "Couldn't refresh the list. Reload to see it.";
  }
}

async function add(picked: ListingResultT[]) {
  if (busy.value) return;
  busy.value = true;
  writeError.value = '';
  begin();
  let result: StocksBoardT | null = null;
  for (const l of picked) restore(l.id); // re-adding a company that was just removed
  try {
    result = await addToStockList(picked.map((l) => l.id));
  } catch (err) {
    writeError.value = errorCopy(err, 'Failed to add company.', true);
  } finally {
    busy.value = false;
    pickerOpen.value = false;
  }
  await settle(() => {
    if (result) setBoard(result);
  });
}

/** The removed panel's Remove button is gone: focus the next panel's, else the previous one's, else Add company. */
async function moveFocus(index: number) {
  await nextTick();
  const removes = viewEl.value?.querySelectorAll<HTMLElement>('.desk-stocks-grid li button') ?? [];
  const target =
    removes[index] ??
    removes[index - 1] ??
    viewEl.value?.querySelector<HTMLElement>('.desk-stocks-add-btn');
  target?.focus();
}

const toast = useToast();

/** Remove hides the panel now and sends the DELETE when the undo toast closes without Undo. */
function remove(id: string, event: MouseEvent) {
  writeError.value = '';
  const name = board.value?.listings.find((l) => l.id === id)?.name ?? id;
  const index = shown.value.findIndex((l) => l.id === id);
  const keyboard = event.detail === 0;
  const toastId = toast.push(
    `Removed ${name}`,
    'info',
    undefined,
    () => restore(id),
    (undone) => void closed(id, name, index, undone),
  );
  // pagehide closes the toast early so the DELETE goes out before the page is gone.
  markRemoved(id, () => toast.dismiss(toastId));
  if (!keyboard) return void moveFocus(index);
  // The toast is at the end of the tab order and closes on a timer, which the focus pauses.
  void nextTick().then(() => {
    const undo = document.querySelector<HTMLElement>(`[data-toast-undo="${toastId}"]`);
    if (undo) undo.focus();
    else void moveFocus(index);
  });
}

/** Focus is lost (body) or still in the toast stack: send it back to the panels. */
function focusLost() {
  const a = document.activeElement;
  return !a || a === document.body || !!a.closest('.desk-toast-stack');
}

async function closed(id: string, name: string, index: number, undone: boolean) {
  if (undone) {
    if (!unmounted && focusLost()) {
      await nextTick();
      const label = `Remove ${name}`;
      [...(viewEl.value?.querySelectorAll<HTMLElement>('.desk-stocks-grid li button') ?? [])]
        .find((b) => b.getAttribute('aria-label') === label)
        ?.focus();
    }
    return;
  }
  if (unmounted) {
    // Leaving the tab within the window still sends the delete; only a failure needs a voice.
    try {
      await removeFromStockList(id);
      sent(id);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_found') return sent(id);
      restore(id);
      toast.push(`Failed to remove ${name}.`, 'critical');
    }
    return;
  }
  const moveOn = focusLost();
  begin();
  let failed = false;
  try {
    await removeFromStockList(id);
    sent(id);
  } catch (err) {
    // 404: already removed elsewhere, so the panel stays gone.
    if (err instanceof ApiError && err.code === 'not_found') sent(id);
    else {
      failed = true;
      restore(id);
      if (!unmounted) writeError.value = errorCopy(err, 'Failed to remove company.');
    }
  }
  if (unmounted) return;
  await settle(() => {
    if (!failed && board.value) {
      setBoard({ ...board.value, listings: board.value.listings.filter((l) => l.id !== id) });
    }
  });
  if (moveOn && !unmounted && focusLost()) void moveFocus(index);
}
</script>

<template>
  <main ref="viewEl" class="desk-stocks-view">
    <PanelFrame v-if="loadError" kind="error" :code="loadError" title="Stocks" />
    <PanelFrame v-else-if="!board" kind="loading" title="Stocks" />
    <template v-else>
      <header class="desk-stocks-head">
        <PeriodPicker :model-value="period" @update:model-value="choosePeriod" />
        <div class="desk-stocks-add">
          <Button
            type="button"
            class="desk-stocks-add-btn"
            :aria-disabled="full ? 'true' : undefined"
            :aria-describedby="full ? noteId : undefined"
            @click="openPicker"
          >
            Add company
          </Button>
          <p v-if="full" :id="noteId" role="status" class="desk-stocks-note">
            Your list is full: {{ cap }} companies. Remove one to add another.
          </p>
        </div>
      </header>
      <p v-if="board.cause" role="status" class="desk-stocks-note">{{ CAUSE_COPY[board.cause] }}</p>
      <p v-if="writeError" role="alert" class="desk-stocks-error">{{ writeError }}</p>

      <EmptyState
        v-if="shown.length === 0"
        title="No companies yet"
        description="Add a US or London company to follow its closing prices."
      />
      <template v-else>
        <ul class="desk-stocks-grid">
          <StockRow v-for="l in shown" :key="l.id" :listing="l" :period="period">
            <template #actions>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                :aria-label="`Remove ${l.name}`"
                @click="remove(l.id, $event)"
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
/* As many per row as fit at 15rem or wider, at most four: the sidebar makes 1024 px a narrow width. */
.desk-stocks-grid {
  display: grid;
  grid-template-columns: repeat(
    auto-fill,
    minmax(max(15rem, calc((100% - 3 * var(--space-4)) / 4)), 1fr)
  );
  gap: var(--space-4);
  list-style: none;
  margin: 0;
  padding: 0;
}
.desk-stocks-add {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--space-1);
}
/* aria-disabled keeps the button focusable so its reason is reachable; it must still look inert. */
.desk-stocks-add-btn[aria-disabled='true'] {
  opacity: 0.55;
  cursor: default;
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
