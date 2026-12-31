<script setup lang="ts">
// All positions run from 0 (left end of the track) to 1 (right end).
withDefaults(
  defineProps<{
    from: number;
    to: number;
    color: string;
    at?: number | null;
    mark?: 'knob' | 'tick';
  }>(),
  { at: null, mark: 'knob' },
);
const pct = (share: number) => `${share * 100}%`;
</script>

<template>
  <div class="desk-range-bar" aria-hidden="true">
    <span
      v-if="to > 0 && to >= from"
      class="desk-range-bar-fill"
      :style="{
        left: pct(from),
        right: pct(1 - to),
        background: color,
        '--from': from,
        '--span': pct(to - from),
      }"
    />
    <span
      v-if="at !== null"
      :class="`desk-range-bar-${mark}`"
      :style="{ left: pct(at), '--at': at }"
    />
  </div>
</template>

<style scoped>
.desk-range-bar {
  position: relative;
  height: var(--space-2);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-fg) 16%, transparent);
}
span {
  position: absolute;
  forced-color-adjust: none;
}
/* A stretch shorter than 4px grows to 4px, shared between its two sides by where it starts, so it
   never leaves the track at either end. */
.desk-range-bar-fill {
  top: 0;
  bottom: 0;
  margin-left: calc(max(0%, var(--space-1) - var(--span)) * (0 - var(--from)));
  margin-right: calc(max(0%, var(--space-1) - var(--span)) * (var(--from) - 1));
  border-radius: var(--radius-md);
}
.desk-range-bar-knob {
  top: -3px;
  box-sizing: border-box;
  width: 14px;
  height: 14px;
  /* Inside the track at either end, as the tick is. */
  translate: calc(var(--at) * -100%);
  border: 2.5px solid var(--marker-ring);
  border-radius: 50%;
  background: var(--marker-fill);
  box-shadow: 0 0 0 1.5px var(--marker-fill);
}
.desk-range-bar-tick {
  top: -3px;
  width: 2px;
  height: 14px;
  /* Centred in the middle, flush at either end: half a mark past the track would scroll the body. */
  translate: calc(var(--at) * -100%);
  background: var(--color-fg);
}
@media (forced-colors: active) {
  /* Forced colours drop the tinted track: outline it. */
  .desk-range-bar {
    outline: 1px solid CanvasText;
  }
  .desk-range-bar-tick {
    background: CanvasText;
  }
}
</style>
