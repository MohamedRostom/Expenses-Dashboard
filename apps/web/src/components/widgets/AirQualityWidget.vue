<script setup lang="ts">
import { computed } from 'vue';
import { vArrive } from '@desk/ui';
import type { WidgetT } from '@desk/contracts';
import { AQI_STOPS, aqiAdvice, aqiBand, aqiPosition } from '@desk/core';
import ScaleDial from './ScaleDial.vue';

const props = defineProps<{
  figures: NonNullable<Extract<WidgetT, { kind: 'air_quality' }>['figures']>;
}>();

const segments = AQI_STOPS.map((to, i) => ({ to, color: `var(--scale-${i + 1})` }));
const aqi = computed(() => {
  const { index } = props.figures;
  return index === null
    ? null
    : { index, band: aqiBand(index), at: aqiPosition(index), advice: aqiAdvice(index) };
});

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
    <div class="desk-air-top">
      <ScaleDial :segments="segments" :at="aqi?.at ?? null">
        <template v-if="aqi">
          <span
            v-arrive="{ value: String(aqi.index), scope: figures.place }"
            class="desk-air-num desk-air-index"
            >{{ aqi.index }}</span
          >{{ ' ' }}<strong>{{ aqi.band }}</strong>
        </template>
        <strong v-else class="desk-air-missing">Not available</strong>{{ ' '
        }}<span class="desk-air-scale">European AQI</span>
      </ScaleDial>
      <div class="desk-air-pollutants">
        <span class="desk-air-unit" aria-hidden="true">µg/m³</span>
        <ul class="desk-air-list">
          <li v-for="p in pollutants" :key="p.name">
            <span class="desk-air-name">{{ p.name }}</span
            >{{ ' ' }}
            <template v-if="p.value !== null">
              <span
                ><span class="desk-air-num">{{ p.value.toFixed(1) }}</span
                ><span class="desk-sr-only"> µg/m³</span></span
              >
            </template>
            <template v-else>
              <span class="desk-air-dash" aria-hidden="true"></span>
              <span class="desk-sr-only">not available</span>
            </template>
          </li>
        </ul>
      </div>
    </div>
    <p v-if="aqi" class="desk-air-advice">{{ aqi.advice }}</p>
  </div>
</template>

<style scoped>
.desk-air {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-sm);
  line-height: var(--leading-xs);
}
.desk-air p {
  margin: 0;
}
.desk-air-top {
  display: grid;
  grid-template-columns: 6.5rem 1fr;
  gap: var(--space-2);
  align-items: start;
}
.desk-air-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-air-index {
  font-size: var(--text-2xl);
  line-height: var(--text-2xl);
}
.desk-air strong {
  font-weight: 600;
}
/* No figure to hold up in the arc: the words go under it. */
.desk-air-missing {
  margin-top: var(--space-8);
}
.desk-air-scale,
.desk-air-pollutants,
.desk-air-advice {
  font-size: var(--text-xs);
}
.desk-air-scale,
.desk-air-unit,
.desk-air-name {
  color: var(--color-fg-muted);
}
.desk-air-pollutants {
  display: flex;
  flex-direction: column;
  line-height: var(--leading-xs);
}
.desk-air-unit {
  text-align: end;
}
.desk-air-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.desk-air-list li {
  position: relative; /* holds the hidden words inside the scrolling body */
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
}
.desk-air-dash::before {
  content: '–';
}
.desk-sr-only {
  position: absolute;
  inset-inline-end: 0; /* at the right edge it would otherwise widen the body by its 1px */
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
