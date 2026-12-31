<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ icon: string; label: string; size: number }>();

const CLOUD = 'M7 18a4 4 0 010-8 5 5 0 019.5 1A3.5 3.5 0 0116 18z';
const RAIN_CLOUD = 'M7 14a4 4 0 010-8 5 5 0 019.5 1A3.5 3.5 0 0116 14z';

// Each part is [path, paint]. Names mirror WEATHER_ICONS in @desk/connectors/open-meteo/wmo (not a
// web dependency).
const ICONS: Record<string, [string, string][]> = {
  sun: [
    ['M12 7a5 5 0 100 10 5 5 0 000-10z', 'sun'],
    [
      'M12 1.5v2.5M12 20v2.5M1.5 12H4M20 12h2.5M4.6 4.6l1.7 1.7M17.7 17.7l1.7 1.7M4.6 19.4l1.7-1.7M17.7 6.3l1.7-1.7',
      'ray',
    ],
  ],
  'partly-cloudy': [
    ['M16.5 3.5a4 4 0 100 8 4 4 0 000-8z', 'sun'],
    ['M16.5 1v1M22.5 7.5h.5M21 3l.7-.7', 'ray'],
    [CLOUD, 'cloud'],
  ],
  cloud: [[CLOUD, 'cloud']],
  fog: [['M4 9h16M2 13h18M5 17h16', 'fog']],
  drizzle: [
    [RAIN_CLOUD, 'cloud'],
    ['M9 17v2M13 17v2', 'water'],
  ],
  rain: [
    [RAIN_CLOUD, 'cloud'],
    ['M8 17l-1 4M12 17l-1 4M16 17l-1 4', 'water'],
  ],
  snow: [['M12 2v20M3 7l18 10M21 7L3 17', 'water']],
  thunder: [
    [RAIN_CLOUD, 'cloud'],
    ['M12.5 12l-3 5h3l-1.5 5 4.5-6.5h-3l1.5-3.5z', 'bolt'],
  ],
};
const parts = computed(() => ICONS[props.icon] ?? ICONS.cloud);
</script>

<template>
  <svg
    :data-icon="icon"
    viewBox="0 0 24 24"
    :width="size"
    :height="size"
    fill="none"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    role="img"
    :aria-label="label"
  >
    <path v-for="[d, paint] in parts" :key="d" :d="d" :class="`desk-weather-${paint}`" />
  </svg>
</template>

<style scoped>
.desk-weather-sun,
.desk-weather-bolt {
  fill: var(--weather-sun);
  stroke: var(--weather-sun);
  stroke-width: 0.6;
}
.desk-weather-ray {
  stroke: var(--weather-sun);
}
.desk-weather-water {
  stroke: var(--weather-water);
}
.desk-weather-cloud {
  fill: var(--weather-cloud);
  stroke: var(--color-fg-muted);
  stroke-width: 1.2;
}
.desk-weather-fog {
  stroke: var(--color-fg-muted);
}
</style>
