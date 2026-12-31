<script setup lang="ts">
import { computed } from 'vue';
import type { WidgetT } from '@desk/contracts';
import ScaleDial from './ScaleDial.vue';
import { daylightFraction, duration, nextSunEvent } from './widget-summary.js';

const props = defineProps<{
  figures: NonNullable<Extract<WidgetT, { kind: 'sunrise' }>['figures']>;
  /** Now as "YYYY-MM-DDTHH:MM" wall time in the place's zone (the strip ticks it each minute). */
  now: string;
}>();

// Times arrive already in the place's zone ("YYYY-MM-DDTHH:MM"); show them as given, never convert.
const hhmm = (s: string) => s.slice(11, 16);
const length = computed(() => duration(Math.round(props.figures.daylightSeconds / 60)));
const next = computed(() => nextSunEvent(props.figures, props.now));
const fraction = computed(() => daylightFraction(props.figures, props.now));
// Daylight gone in the sun's colour, daylight to come in the colour of an empty track.
const segments = computed(() => [
  { to: fraction.value, color: 'var(--weather-sun)' },
  { to: 1, color: 'color-mix(in srgb, var(--color-fg) 16%, transparent)' },
]);
</script>

<template>
  <div class="desk-sunrise">
    <p v-if="figures.showZone" class="desk-sunrise-meta">{{ figures.placeTimeZone }}</p>
    <p v-if="figures.polar === 'day'">Sun up all day</p>
    <p v-else-if="figures.polar === 'night'">Sun down all day</p>
    <template v-else-if="figures.sunrise && figures.sunset">
      <div class="desk-sunrise-top">
        <ScaleDial data-testid="daylight-arc" :segments="segments" :at="fraction">
          <span class="desk-sunrise-num desk-sunrise-lead">{{
            next?.at ?? hhmm(figures.sunset)
          }}</span
          >{{ ' ' }}<strong>{{ next?.label ?? 'Sunset' }}</strong>
        </ScaleDial>
        <dl class="desk-sunrise-times">
          <div>
            <dt>Rise</dt>
            {{ ' ' }}
            <dd class="desk-sunrise-num">{{ hhmm(figures.sunrise) }}</dd>
          </div>
          <div>
            <dt>Set</dt>
            {{ ' ' }}
            <dd class="desk-sunrise-num">{{ hhmm(figures.sunset) }}</dd>
          </div>
        </dl>
      </div>
      <p v-if="next">
        {{ next.label }} in <span class="desk-sunrise-num">{{ next.in }}</span>
      </p>
    </template>
    <p class="desk-sunrise-length">
      Day length <span class="desk-sunrise-num">{{ length }}</span>
    </p>
  </div>
</template>

<style scoped>
.desk-sunrise {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-sunrise p,
.desk-sunrise dl,
.desk-sunrise dd {
  margin: 0;
}
.desk-sunrise-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-sunrise-meta,
.desk-sunrise-length {
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
}
.desk-sunrise-meta,
.desk-sunrise-length,
.desk-sunrise dt {
  color: var(--color-fg-muted);
}
.desk-sunrise-top {
  display: grid;
  grid-template-columns: 6.5rem 1fr;
  gap: var(--space-2);
  align-items: start;
}
.desk-sunrise-lead {
  font-size: var(--text-lg);
  line-height: var(--leading-lg);
}
.desk-sunrise-lead,
.desk-sunrise strong {
  font-weight: 600;
}
.desk-sunrise-times div {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
}
</style>
