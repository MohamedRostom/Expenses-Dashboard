<script setup lang="ts">
import { computed } from 'vue';
import type { PrayerTimesFiguresT } from '@desk/contracts';
import ScaleDial from './ScaleDial.vue';
import { NO_TIMES, prayerNow, timeIn } from './prayer-times.js';
import { minutesLeft } from './widget-time.js';

const props = defineProps<{
  figures: PrayerTimesFiguresT;
  /** The strip ticks it on each minute. Nothing here is a live region, so ticks stay quiet. */
  now: Date;
}>();

const state = computed(() => prayerNow(props.figures, props.now));
const time = (at: Date) => timeIn(props.figures.placeTimeZone, at);
// Split so that only the digits take the mono font: all of it would not fit the dial's column.
const left = computed(() =>
  state.value?.next ? minutesLeft(state.value.next.at, props.now).split(/(\d+)/) : [],
);
const note = computed(() =>
  [
    state.value?.tomorrow ? 'Tomorrow' : '',
    // The city, not the whole zone name: a long one would lose its end in a narrow tile.
    props.figures.showZone
      ? `${props.figures.placeTimeZone.split('/').pop()!.replaceAll('_', ' ')} time`
      : '',
  ]
    .filter(Boolean)
    .join(' · '),
);
// From the previous prayer to the next, in the text colour: no scale or weather colour here.
const segments = computed(() => [
  { to: state.value?.fraction ?? 0, color: 'var(--color-fg)' },
  { to: 1, color: 'color-mix(in srgb, var(--color-fg) 16%, transparent)' },
]);
</script>

<template>
  <div class="desk-prayer">
    <p v-if="!state">Prayer times not available</p>
    <template v-else>
      <div class="desk-prayer-top">
        <ScaleDial v-if="state.next" :segments="segments" :at="state.fraction">
          <span class="desk-prayer-num desk-prayer-lead">{{ time(state.next.at) }}</span
          >{{ ' ' }}<strong>{{ state.next.label }}</strong
          >{{ ' '
          }}<span class="desk-prayer-left"
            >in
            <span v-for="(part, i) in left" :key="i" :class="{ 'desk-prayer-num': i % 2 }">{{
              part
            }}</span></span
          >
        </ScaleDial>
        <p v-else>{{ NO_TIMES }}</p>
        <ul>
          <li
            v-for="e in state.day"
            :key="e.key"
            :aria-current="e.key === state.next?.key ? 'time' : undefined"
          >
            <span class="desk-prayer-name">{{ e.label }}</span
            >{{ ' ' }}
            <span v-if="e.at" class="desk-prayer-num">{{ time(e.at) }}</span>
            <span v-else
              ><span class="desk-prayer-dash" aria-hidden="true"></span
              ><span class="desk-sr-only">not available</span></span
            >
          </li>
        </ul>
      </div>
      <p v-if="note" class="desk-prayer-note">{{ note }}</p>
    </template>
  </div>
</template>

<style scoped>
.desk-prayer {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
}
.desk-prayer p,
.desk-prayer ul {
  margin: 0;
  padding: 0;
}
.desk-prayer ul {
  list-style: none;
}
.desk-prayer-top {
  display: grid;
  grid-template-columns: 5.75rem minmax(0, 12rem);
  gap: var(--space-2);
  align-items: start;
}
.desk-prayer li {
  line-height: var(--leading-sm);
  display: flex;
  justify-content: space-between;
  gap: var(--space-1);
  padding-inline: var(--space-1);
  border-radius: var(--radius-md);
}
.desk-prayer-name {
  color: var(--color-fg-muted);
}
.desk-prayer li[aria-current] {
  background: var(--color-selection);
  font-weight: 600;
}
.desk-prayer li[aria-current] .desk-prayer-name {
  color: var(--color-fg);
}
.desk-prayer-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-prayer-lead {
  font-size: var(--text-lg);
  line-height: var(--leading-lg);
}
.desk-prayer-lead,
.desk-prayer strong {
  font-weight: 600;
}
.desk-prayer-left {
  white-space: nowrap;
}
.desk-prayer-note {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-fg-muted);
}
.desk-prayer-dash::before {
  content: '–';
}
.desk-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (forced-colors: active) {
  .desk-prayer .desk-scale-dial {
    --color-fg: CanvasText; /* the arcs keep their own colours, so give them the system's */
  }
  .desk-prayer li[aria-current] {
    outline: 1px solid CanvasText;
    outline-offset: -1px;
  }
}
</style>
