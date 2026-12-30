<script setup lang="ts">
import { computed } from 'vue';
import type { WidgetT } from '@desk/contracts';
import { aqiBand } from '@desk/core';

const props = defineProps<{
  figures: NonNullable<Extract<WidgetT, { kind: 'air_quality' }>['figures']>;
}>();

// A missing value says so: it is never shown as 0.
const pollutants = computed(() => [
  { name: 'PM2.5', value: props.figures.pm25 },
  { name: 'PM10', value: props.figures.pm10 },
  { name: 'NO₂', value: props.figures.no2 },
  { name: 'Ozone', value: props.figures.o3 },
]);
</script>

<template>
  <div class="desk-air">
    <p class="desk-air-headline">
      <template v-if="figures.index !== null">
        European AQI <span class="desk-air-num">{{ figures.index }}</span> ·
        {{ aqiBand(figures.index) }}
      </template>
      <template v-else>European AQI not available</template>
    </p>
    <ul class="desk-air-list">
      <li v-for="p in pollutants" :key="p.name">
        <span class="desk-air-name">{{ p.name }}</span
        >{{ ' ' }}
        <span v-if="p.value !== null"
          ><span class="desk-air-num">{{ p.value.toFixed(1) }}</span> µg/m³</span
        >
        <span v-else>not available</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.desk-air {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-air p {
  margin: 0;
}
.desk-air-headline {
  font-weight: 600;
}
.desk-air-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-air-list {
  list-style: none;
  margin: var(--space-1) 0 0;
  padding: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  /* The figures line up beside their names, however wide the tile is. */
  display: grid;
  grid-template-columns: auto 1fr;
  column-gap: var(--space-4);
}
.desk-air-list li {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}
/* Decimal points and units line up down the column. */
.desk-air-list .desk-air-num {
  display: inline-block;
  min-inline-size: 5ch;
  text-align: end;
}
.desk-air-name {
  color: var(--color-fg-muted);
}
</style>
