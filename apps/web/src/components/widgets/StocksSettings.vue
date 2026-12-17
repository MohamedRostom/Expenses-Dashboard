<script setup lang="ts">
import { computed, ref } from 'vue';
import { Button } from '@desk/ui';
import type { ListingResultT, WidgetPatchT, WidgetT } from '@desk/contracts';
import ListingPicker, { STOCKS_CAP, stocksWriteError } from './ListingPicker.vue';

const props = defineProps<{ widget: WidgetT; patch: (body: WidgetPatchT) => Promise<unknown> }>();

const ids = computed(() => (props.widget.settings['listings'] as string[] | undefined) ?? []);
const period = computed(() => (props.widget.settings['period'] as string | undefined) ?? '1M');
const names = computed(() => {
  const f = props.widget.kind === 'stocks' ? props.widget.figures?.listings : undefined;
  return new Map((f ?? []).map((l) => [l.id, l.name]));
});
const nameOf = (id: string) => names.value.get(id) ?? id;

const error = ref('');
const announcement = ref('');
const busy = ref(false);

async function save(next: string[], said: string) {
  error.value = '';
  busy.value = true;
  try {
    await props.patch({ settings: { listings: next, period: period.value } });
    announcement.value = said;
  } catch (err) {
    error.value = stocksWriteError(err);
  } finally {
    busy.value = false;
  }
}

function move(i: number, dir: -1 | 1) {
  const next = [...ids.value];
  const to = i + dir;
  next.splice(to, 0, next.splice(i, 1)[0]!);
  return save(next, `${nameOf(ids.value[i]!)} moved to position ${to + 1} of ${next.length}`);
}
const remove = (i: number) =>
  save(
    ids.value.filter((_, j) => j !== i),
    `${nameOf(ids.value[i]!)} removed`,
  );
const addMore = (picks: ListingResultT[]) =>
  save([...ids.value, ...picks.map((p) => p.id)], `${picks.length} added`);
</script>

<template>
  <div class="desk-stocks-settings">
    <ul v-if="ids.length" class="desk-stocks-held">
      <li v-for="(id, i) in ids" :key="id" class="desk-stocks-held-row">
        <span class="desk-stocks-held-name">{{ nameOf(id) }}</span>
        <Button
          variant="secondary"
          :aria-label="`Move ${nameOf(id)} up`"
          :disabled="i === 0 || busy"
          @click="move(i, -1)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" class="desk-chevron">
            <path d="m6 15 6-6 6 6" />
          </svg>
        </Button>
        <Button
          variant="secondary"
          :aria-label="`Move ${nameOf(id)} down`"
          :disabled="i === ids.length - 1 || busy"
          @click="move(i, 1)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" class="desk-chevron">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </Button>
        <Button
          variant="secondary"
          :aria-label="`Remove ${nameOf(id)}`"
          :disabled="busy"
          @click="remove(i)"
        >
          Remove
        </Button>
      </li>
    </ul>
    <p v-else>No stocks yet. Search below to add one.</p>

    <p v-if="ids.length >= STOCKS_CAP">A stocks widget holds up to {{ STOCKS_CAP }} listings.</p>
    <ListingPicker
      v-else
      :exclude="ids"
      :max="STOCKS_CAP - ids.length"
      :busy="busy"
      @add="addMore"
    />

    <p v-if="error" role="alert">{{ error }}</p>
    <p class="desk-sr-only" role="status" aria-live="polite">{{ announcement }}</p>
  </div>
</template>

<style scoped>
.desk-stocks-settings {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.desk-stocks-held {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.desk-stocks-held-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.desk-stocks-held-name {
  flex: 1 1 8rem;
  font-weight: 600;
}
.desk-stocks-held-row :deep(button) {
  min-inline-size: var(--target-min);
  min-block-size: var(--target-min);
}
.desk-chevron {
  inline-size: 1.25rem;
  block-size: 1.25rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.desk-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
