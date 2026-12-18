<script setup lang="ts">
import { ref, watch } from 'vue';
import { EmptyState, PanelFrame } from '@desk/ui';
import type { StocksFiguresT, StocksPeriodT, WidgetPatchT } from '@desk/contracts';
import { toPanelErrorKind, type PanelErrorKind } from '../../utils/errors.js';
import PeriodPicker from './PeriodPicker.vue';
import StockRow from './StockRow.vue';

const props = defineProps<{
  figures: StocksFiguresT;
  patch: (body: WidgetPatchT) => Promise<unknown>;
}>();

const period = ref<StocksPeriodT>(props.figures.period);
const error = ref<PanelErrorKind | null>(null);
// While a save is pending, figures from an earlier save must not undo the newer choice.
// ponytail: saves that reach the server out of order can leave it on an older period until the next
// change or reload; send a sequence number with the patch if that is ever seen.
let saving = 0;
watch(
  () => props.figures.period,
  (p) => {
    if (saving === 0) period.value = p;
  },
);

// The charts redraw from the local value at once; saving the choice follows and may fail alone.
async function choose(p: StocksPeriodT) {
  period.value = p;
  error.value = null;
  saving++;
  try {
    await props.patch({
      settings: { listings: props.figures.listings.map((l) => l.id), period: p },
    });
  } catch (err) {
    error.value = toPanelErrorKind(err);
  } finally {
    saving--;
  }
}
</script>

<template>
  <div class="desk-stocks">
    <EmptyState
      v-if="figures.listings.length === 0"
      title="No stocks yet"
      description="Add a listing from the widget settings."
    />
    <template v-else>
      <PeriodPicker :model-value="period" @update:model-value="choose" />
      <p v-if="error === 'offline'" role="status" class="desk-stocks-note">
        Period not saved, you appear to be offline.
      </p>
      <PanelFrame v-else-if="error" kind="error" :code="error" />
      <ul class="desk-stocks-list">
        <StockRow v-for="l in figures.listings" :key="l.id" :listing="l" :period="period" />
      </ul>
    </template>
    <p class="desk-stocks-note">End-of-day closes, for information only.</p>
  </div>
</template>

<style scoped>
.desk-stocks {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.desk-stocks-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.desk-stocks-note {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
</style>
