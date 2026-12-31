<script setup lang="ts">
import { computed } from 'vue';

// `to` and `at` run from 0 (left end of the arc) to 1 (right end).
const props = defineProps<{ segments: { to: number; color: string }[]; at: number | null }>();

const GAP = 0.008;
const point = (share: number) =>
  `${50 - 40 * Math.cos(Math.PI * share)} ${46 - 40 * Math.sin(Math.PI * share)}`;

// The gap is split between the two segments that meet, so the ends of the arc stay whole.
const arcs = computed(() =>
  props.segments.flatMap(({ to, color }, i) => {
    const start = props.segments[i - 1]?.to ?? 0;
    const from = start > 0 ? start + GAP / 2 : 0;
    const end = to < 1 ? to - GAP / 2 : 1;
    return end > from ? [{ d: `M${point(from)}A40 40 0 0 1 ${point(end)}`, color }] : [];
  }),
);
</script>

<template>
  <div class="desk-scale-dial">
    <svg viewBox="4 0 92 50" aria-hidden="true">
      <path v-for="arc in arcs" :key="arc.d" :d="arc.d" :style="{ stroke: arc.color }" />
      <circle
        v-if="at !== null"
        data-testid="dial-marker"
        cx="10"
        cy="46"
        r="5.2"
        :style="{ transform: `rotate(${180 * at}deg)` }"
      />
    </svg>
    <div class="desk-scale-dial-reading"><slot /></div>
  </div>
</template>

<style scoped>
svg {
  display: block;
  width: 100%;
  overflow: visible; /* the marker reaches below the arc at both ends */
}
path {
  fill: none;
  stroke-width: 7;
  forced-color-adjust: none;
}
circle {
  fill: var(--marker-fill);
  stroke: var(--marker-ring);
  stroke-width: 2;
  transform-origin: 50px 46px;
  forced-color-adjust: none;
}
@media (prefers-reduced-motion: no-preference) {
  circle {
    transition: transform var(--motion-base) var(--ease-standard);
  }
}
.desk-scale-dial-reading {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: calc(-1 * var(--space-6)); /* up into the arc */
  text-align: center;
}
</style>
