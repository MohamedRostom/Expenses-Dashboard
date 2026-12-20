<script setup lang="ts">
/**
 * Price line for the stocks widget. Hand-written SVG, single hue, no chart library, in the style
 * of CategoryBars.vue and TrendSparkline.vue (CLAUDE.md chart rules: one accent, no colour
 * literals, status never a chart series). Unlike TrendSparkline (zero-based), the line is
 * min-max scaled so a small move in a steady price stays visible. `points` are close units,
 * oldest first; the floats below are display coordinates only, never money.
 */
const props = withDefaults(
  defineProps<{
    points: number[];
    label: string;
    /** CSS length, rem by default; readable at 360 px. */
    height?: string;
  }>(),
  { height: '2.5rem' },
);

const VIEW_W = 100;
const VIEW_H = 24;

function pathD(): string {
  const n = props.points.length;
  if (n < 2) return '';
  const min = Math.min(...props.points);
  const range = Math.max(...props.points) - min;
  return props.points
    .map((v, i) => {
      const x = (i * VIEW_W) / (n - 1);
      const y = range === 0 ? VIEW_H / 2 : VIEW_H - ((v - min) / range) * VIEW_H;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(' ');
}

defineExpose({ pathD });
</script>

<template>
  <svg
    class="desk-price-line"
    :style="{ height }"
    :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`"
    preserveAspectRatio="none"
    role="img"
    :aria-label="label"
  >
    <path v-if="points.length > 1" :d="pathD()" class="desk-price-line-path" fill="none" />
  </svg>
</template>

<style scoped>
.desk-price-line {
  width: 100%;
}
.desk-price-line-path {
  stroke: var(--color-accent);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}
</style>
