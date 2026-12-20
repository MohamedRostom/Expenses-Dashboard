<script setup lang="ts">
import { useId } from 'vue';

type Period = '1W' | '1M' | '6M' | '1Y';
const PERIODS: Period[] = ['1W', '1M', '6M', '1Y'];

defineProps<{ modelValue: Period }>();
const emit = defineEmits<{ 'update:modelValue': [value: Period] }>();
// A shared name makes the browser move between the radios with the arrow keys.
const name = `period-${useId()}`;
</script>

<template>
  <div class="desk-period" role="radiogroup" aria-label="Period">
    <label v-for="p in PERIODS" :key="p" class="desk-period-pill">
      <input
        type="radio"
        :name="name"
        :value="p"
        :checked="modelValue === p"
        @change="emit('update:modelValue', p)"
      />
      <span>{{ p }}</span>
    </label>
  </div>
</template>

<style scoped>
.desk-period {
  display: inline-flex;
  gap: var(--space-1);
}
.desk-period-pill {
  position: relative;
  display: inline-flex;
}
.desk-period-pill input {
  position: absolute;
  inset: 0;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.desk-period-pill span {
  display: inline-flex;
  align-items: center;
  min-block-size: var(--target-min);
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface-raised);
  color: var(--color-fg);
  font-size: var(--text-sm);
  letter-spacing: var(--tracking-wide);
  font-variant-numeric: tabular-nums;
}
/* Selection is the accent fill, not a status colour. */
.desk-period-pill input:checked + span {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-accent-fg);
}
.desk-period-pill input:focus-visible + span {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
/* The fill is dropped in forced colours, so mark the selection with an outline. */
@media (forced-colors: active) {
  .desk-period-pill input:checked + span {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }
}
</style>
