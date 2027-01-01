<script setup lang="ts">
import { computed } from 'vue';
import { vArrive } from '@desk/ui';
import type { TemperatureUnitT, WidgetT } from '@desk/contracts';
import RangeBar from './RangeBar.vue';
import WeatherIcon from './WeatherIcon.vue';

type Figures = NonNullable<Extract<WidgetT, { kind: 'weather' }>['figures']>;
const props = defineProps<{ figures: Figures; unit: TemperatureUnitT }>();

/** Celsius is what the server stores; Fahrenheit is derived here and rounded for display only. */
const show = (c: number) => Math.round(props.unit === 'F' ? (c * 9) / 5 + 32 : c);
const day = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString([], { weekday: 'short', timeZone: 'UTC' });

// One scale for every bar, in Celsius whatever unit is shown: the coldest to the warmest of all the
// lows, highs and the temperature now.
const scale = computed(() => {
  const f = props.figures;
  const all = [
    f.temperatureC,
    f.todayMinC,
    f.todayMaxC,
    ...f.outlook.flatMap((d) => [d.minC, d.maxC]),
  ];
  const min = Math.min(...all);
  return { min, span: Math.max(...all) - min || 1 };
});
const share = (c: number) => (c - scale.value.min) / scale.value.span;

// Today leads the outlook, with the icon shown above and the only mark of the temperature now.
const rows = computed(() => {
  const f = props.figures;
  const today = {
    date: '',
    label: 'Today',
    icon: f.icon,
    condition: f.condition,
    minC: f.todayMinC,
    maxC: f.todayMaxC,
  };
  return [today, ...f.outlook.map((d) => ({ ...d, label: day(d.date) }))];
});
</script>

<template>
  <div class="desk-weather">
    <div class="desk-weather-now">
      <WeatherIcon
        class="desk-weather-icon"
        :icon="figures.icon"
        :label="figures.condition"
        :size="36"
      />
      <strong
        v-arrive="{ value: String(show(figures.temperatureC)), scope: `${unit} ${figures.place}` }"
        class="desk-weather-temp"
        >{{ show(figures.temperatureC) }}°{{ unit }}</strong
      >
      <p class="desk-weather-condition">{{ figures.condition }}</p>
    </div>
    <ul class="desk-weather-outlook" data-layout="row">
      <!-- The to of a bar is never 0: a flat day at the coldest value still shows a stretch. -->
      <li v-for="(d, i) in rows" :key="d.date" :data-testid="i ? 'outlook-day' : undefined">
        <span class="desk-weather-day">{{ d.label }}</span>
        {{ ' ' }}
        <WeatherIcon :icon="d.icon" :label="d.condition" :size="18" />
        <span class="desk-weather-low">
          <span class="desk-sr-only">low</span>{{ ' ' }}
          <span class="desk-weather-num">{{ show(d.minC) }}°</span>
        </span>
        <RangeBar
          :from="share(d.minC)"
          :to="Math.max(share(d.maxC), 0.01)"
          :at="i ? null : share(figures.temperatureC)"
          color="var(--weather-water)"
        />
        {{ ' ' }}
        <span class="desk-weather-high">
          <span class="desk-sr-only">high</span>{{ ' ' }}
          <span class="desk-weather-num">{{ show(d.maxC) }}°</span>
        </span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.desk-weather {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-weather p {
  margin: 0;
}
.desk-weather-now {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
/* The icon gives way first, so a long condition never overflows. */
.desk-weather-icon {
  flex: 0 1 36px;
  min-width: 16px;
}
.desk-weather-temp,
.desk-weather-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-weather-temp {
  flex: none;
  white-space: nowrap;
  font-size: var(--text-2xl);
  line-height: var(--text-2xl);
  font-weight: 500;
}
.desk-weather-condition {
  flex: 1 1 0;
  min-width: min-content;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
/* One set of columns for every row, so they line up however many days there are. */
.desk-weather-outlook {
  display: grid;
  grid-template-columns: auto auto auto minmax(0, 1fr) auto;
  gap: var(--space-1) var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
}
.desk-weather-outlook li {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: center;
}
.desk-weather-day,
.desk-weather-low {
  color: var(--color-fg-muted);
}
.desk-weather-outlook li:first-child .desk-weather-day {
  color: var(--color-fg);
}
.desk-weather-low,
.desk-weather-high {
  position: relative; /* holds the hidden word inside the scrolling body */
  text-align: end;
}
.desk-sr-only {
  position: absolute;
  inset-inline-end: 0;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
