<script setup lang="ts">
import { computed } from 'vue';
import type { WidgetT } from '@desk/contracts';
import RangeBar from './RangeBar.vue';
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
      <span class="desk-clock-name"
        ><strong>{{ r.name }}</strong
        >{{ ' '
        }}<span v-if="r.difference" class="desk-clock-diff"
          ><span v-if="r.difference === 'Same time'">Same time</span
          ><span v-else class="desk-clock-num">{{ r.difference }}</span
          ><template v-if="r.day">, {{ r.day }}</template></span
        ></span
      >
      <span v-if="r.time" class="desk-clock-time desk-clock-num">{{ r.time }}</span>
      <span v-else class="desk-clock-time">not available</span>
      <!-- Daylight from 06:00 to 18:00, and the city's time of day on it. -->
      <RangeBar
        v-if="r.dayFraction !== null"
        class="desk-clock-bar"
        :from="0.25"
        :to="0.75"
        color="var(--weather-sun)"
        :at="r.dayFraction"
      />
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
  gap: var(--space-1);
  font-size: var(--text-sm);
  line-height: var(--leading-xs); /* three cities, each with a second line, fit the frame */
}
.desk-clock li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  column-gap: var(--space-2);
}
.desk-clock-name {
  overflow-wrap: anywhere;
}
.desk-clock-name strong {
  font-weight: 600;
}
.desk-clock-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-clock-time {
  font-weight: 600;
  text-align: end;
  white-space: nowrap;
}
.desk-clock-diff {
  display: inline-block; /* drops under the name whole, never "+5 h 30" and then "min" */
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
.desk-clock-bar {
  grid-column: 1 / -1;
  margin-block: var(--space-1); /* room for the knob, which stands proud of the track */
}
</style>
