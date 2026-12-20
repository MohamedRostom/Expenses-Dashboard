<script setup lang="ts">
/** A direction arrow drawn like the nav icons; the words beside it carry the meaning (FR-007). */
defineProps<{ direction: 'up' | 'down' | 'unchanged' }>();
const PATHS = {
  up: 'M12 19V5M5 12l7-7 7 7',
  down: 'M12 5v14M19 12l-7 7-7-7',
  unchanged: 'M5 12h14',
};
</script>

<template>
  <svg class="desk-direction-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path :d="PATHS[direction]" />
  </svg>
</template>

<style scoped>
.desk-direction-icon {
  inline-size: 1em;
  block-size: 1em;
  vertical-align: -0.125em;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
