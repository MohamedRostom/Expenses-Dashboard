<script setup lang="ts">
import { computed } from 'vue';
import type { WidgetT } from '@desk/contracts';
import { uvReading } from './widget-summary.js';

const props = defineProps<{
  figures: NonNullable<Extract<WidgetT, { kind: 'rain_uv' }>['figures']>;
}>();

const today = computed(() => props.figures.days[0]);
const uv = (index: number | null) => (index === null ? null : uvReading(index));
const weekday = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString([], { weekday: 'short', timeZone: 'UTC' });
</script>

<template>
  <div v-if="today" class="desk-rain">
    <p class="desk-rain-headline">
      <template v-if="today.rainChancePct !== null">
        <span class="desk-rain-num">{{ today.rainChancePct }}%</span> chance of rain
      </template>
      <template v-else>Rain not available</template>
    </p>
    <p>
      <template v-if="today.uvIndex !== null">
        UV <span class="desk-rain-num">{{ uv(today.uvIndex)!.index }}</span> ·
        {{ uv(today.uvIndex)!.band }}
      </template>
      <template v-else>UV not available</template>
    </p>
    <ul class="desk-rain-days">
      <li v-for="d in figures.days.slice(1, 4)" :key="d.date">
        <span class="desk-rain-day">{{ weekday(d.date) }}</span>
        <span v-if="d.rainChancePct !== null"
          >Rain <span class="desk-rain-num">{{ d.rainChancePct }}%</span></span
        >
        <span v-else>Rain not available</span>
        <span v-if="d.uvIndex !== null"
          >UV <span class="desk-rain-num">{{ uv(d.uvIndex)!.index }}</span> ·
          {{ uv(d.uvIndex)!.band }}</span
        >
        <span v-else>UV not available</span>
      </li>
    </ul>
  </div>
  <p v-else class="desk-rain-headline">Forecast not available</p>
</template>

<style scoped>
.desk-rain {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-rain p {
  margin: 0;
}
.desk-rain-headline {
  margin: 0;
  font-weight: 600;
}
.desk-rain-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-rain-days {
  list-style: none;
  margin: var(--space-1) 0 0;
  padding: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  /* The three days share their columns; the last takes what is left and wraps inside it. */
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  column-gap: var(--space-4);
}
.desk-rain-days li {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
.desk-rain-day {
  color: var(--color-fg-muted);
}
</style>
