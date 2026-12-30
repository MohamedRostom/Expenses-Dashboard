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
    <!-- Two cities can share a name (Manchester here and there), so the row is keyed by place. -->
    <li v-for="(r, i) in rows" :key="i">
      <span class="desk-clock-name">{{ r.name }}</span>
      <span v-if="r.time" class="desk-clock-time desk-clock-num">{{ r.time }}</span>
      <span v-else class="desk-clock-time">not available</span>
      <span v-if="r.difference" class="desk-clock-diff"
        ><span v-if="r.difference === 'Same time'">Same time</span
        ><span v-else class="desk-clock-num">{{ r.difference }}</span
        ><template v-if="r.day">, {{ r.day }}</template></span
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
.desk-clock-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-clock-time {
  font-weight: 600;
  text-align: end;
}
.desk-clock-diff {
  grid-column: 1 / -1;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
</style>
