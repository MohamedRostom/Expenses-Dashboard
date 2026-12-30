<script setup lang="ts">
import { computed } from 'vue';
import type { WidgetT } from '@desk/contracts';
import { cityRows } from './widget-summary.js';

const props = defineProps<{
  figures: NonNullable<Extract<WidgetT, { kind: 'world_clock' }>['figures']>;
  /** The strip ticks it on each minute. Nothing here is a live region, so ticks stay quiet. */
  now: Date;
}>();

const rows = computed(() => cityRows(props.figures, props.now));
</script>

<template>
  <ul class="desk-clock">
    <li v-for="r in rows" :key="r.name">
      <span class="desk-clock-name">{{ r.name }}</span>
      <span class="desk-clock-time">{{ r.time ?? 'not available' }}</span>
      <span v-if="r.difference" class="desk-clock-diff"
        >{{ r.difference }}<template v-if="r.day">, {{ r.day }}</template></span
      >
    </li>
  </ul>
</template>

<style scoped>
.desk-clock {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-clock li {
  display: grid;
  grid-template-columns: 1fr auto;
  column-gap: var(--space-2);
}
.desk-clock-name {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.desk-clock-time {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  text-align: end;
}
.desk-clock-diff {
  grid-column: 1 / -1;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
</style>
