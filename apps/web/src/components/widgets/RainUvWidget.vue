<script setup lang="ts">
import { computed } from 'vue';
import { vArrive } from '@desk/ui';
import type { WidgetT } from '@desk/contracts';
import { UV_STOPS, uvAdvice, uvPosition } from '@desk/core';
import ScaleDial from './ScaleDial.vue';
import { uvReading } from './widget-summary.js';

const props = defineProps<{
  figures: NonNullable<Extract<WidgetT, { kind: 'rain_uv' }>['figures']>;
}>();

// Green upwards: the UV scale starts one step after the air quality one.
const segments = UV_STOPS.map((to, i) => ({ to, color: `var(--scale-${i + 2})` }));
const today = computed(() => props.figures.days[0]);
// The marker sits at the raw index; the figure and word use the rounded one.
const uv = computed(() => {
  const index = today.value?.uvIndex ?? null;
  return index === null
    ? null
    : { ...uvReading(index), at: uvPosition(index), advice: uvAdvice(index) };
});
const weekday = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString([], { weekday: 'short', timeZone: 'UTC' });
</script>

<template>
  <div v-if="today" class="desk-rain">
    <div class="desk-rain-top">
      <ScaleDial :segments="segments" :at="uv?.at ?? null">
        <template v-if="uv">
          <!-- A new day at midnight is not new data: it is part of the scope. -->
          <span
            v-arrive="{ value: String(uv.index), scope: `${figures.place} ${today.date}` }"
            class="desk-rain-num desk-rain-index"
            >{{ uv.index }}</span
          >{{ ' ' }}<strong>{{ uv.band }} UV</strong>
        </template>
        <strong v-else class="desk-rain-missing">UV not available</strong>
      </ScaleDial>
      <div class="desk-rain-forecast">
        <span class="desk-rain-caption" aria-hidden="true">Rain %</span>
        <ul class="desk-rain-days">
          <li v-for="d in figures.days.slice(0, 4)" :key="d.date">
            <span class="desk-sr-only"
              >{{ weekday(d.date) }},
              {{
                d.rainChancePct === null
                  ? 'rain not available'
                  : `${d.rainChancePct}% chance of rain`
              }}</span
            >
            <span v-if="d.rainChancePct !== null" class="desk-rain-num" aria-hidden="true">{{
              d.rainChancePct
            }}</span>
            <span v-else class="desk-rain-dash" aria-hidden="true"></span>
            <span class="desk-rain-bar" aria-hidden="true">
              <span
                v-if="d.rainChancePct !== null"
                :style="{ height: `${d.rainChancePct}%` }"
              ></span>
            </span>
            <span class="desk-rain-day" aria-hidden="true">{{ weekday(d.date) }}</span>
          </li>
        </ul>
      </div>
    </div>
    <p v-if="uv" class="desk-rain-advice">{{ uv.advice }}</p>
  </div>
  <p v-else class="desk-rain-none">Forecast not available</p>
</template>

<style scoped>
.desk-rain {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-sm);
  line-height: var(--leading-xs);
}
.desk-rain p {
  margin: 0;
}
.desk-rain-top {
  display: grid;
  grid-template-columns: 5.5rem 1fr;
  gap: var(--space-2);
  align-items: start;
}
.desk-rain-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-rain-index {
  font-size: var(--text-2xl);
  line-height: var(--text-2xl);
}
.desk-rain strong {
  font-weight: 600;
}
/* No figure to hold up in the arc: the words go under it. */
.desk-rain-missing {
  margin-top: var(--space-6);
}
.desk-rain-forecast {
  font-size: var(--text-xs);
  text-align: center;
}
.desk-rain-caption,
.desk-rain-day {
  color: var(--color-fg-muted);
}
/* Four columns whatever the count: passed days are dropped, the rest keep their place. */
.desk-rain-days {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin: 0;
  padding: 0;
  list-style: none;
}
.desk-rain-days li {
  position: relative; /* holds the hidden sentence inside the scrolling body */
  display: flex;
  flex-direction: column;
  align-items: center;
}
/* A long day name (some locales have no short one) is cut inside its own column. */
.desk-rain-day {
  min-inline-size: 0;
  max-inline-size: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.desk-rain-dash::before {
  content: '–';
}
.desk-rain-bar {
  display: flex;
  align-items: flex-end;
  width: 7px;
  height: 34px;
  margin-block: var(--space-1);
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--weather-water) 22%, transparent);
}
.desk-rain-bar span {
  width: 100%;
  border-radius: var(--radius-pill);
  background: var(--weather-water);
  forced-color-adjust: none;
}
/* Forced colours drop the tinted track: outline it. */
@media (forced-colors: active) {
  .desk-rain-bar {
    outline: 1px solid CanvasText;
  }
}
.desk-rain-advice {
  font-size: var(--text-xs);
}
.desk-rain-none {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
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
