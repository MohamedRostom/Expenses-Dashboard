<script setup lang="ts">
import { computed } from 'vue';
import type { StocksListingFiguresT } from '@desk/contracts';
import { change, formatPercent, formatPrice } from '@desk/core';
import DirectionIcon from './DirectionIcon.vue';

const props = defineProps<{ listing: StocksListingFiguresT }>();

const price = (u: number) => formatPrice(u, props.listing.unit);
const latest = computed(() => props.listing.closes.at(-1) ?? null);
// Since the previous close; the widget holds no more than two closes.
const day = computed(() => {
  const c = props.listing.closes;
  return c.length < 2 ? null : change(c[c.length - 2]![1], c[c.length - 1]![1]);
});
const amount = computed(() =>
  day.value
    ? `${day.value.units < 0 ? '-' : day.value.units > 0 ? '+' : ''}${price(Math.abs(day.value.units))}`
    : '',
);
</script>

<template>
  <li class="desk-tile">
    <p class="desk-tile-ticker">{{ listing.ticker }}</p>
    <p class="desk-tile-name" :title="listing.name">{{ listing.name }}</p>
    <template v-if="latest">
      <p class="desk-tile-close">{{ price(latest[1]) }}</p>
      <p v-if="day" class="desk-tile-change" :data-direction="day.direction">
        <span class="desk-tile-nw">
          <DirectionIcon :direction="day.direction" />
          {{ day.direction === 'unchanged' ? day.direction : `${day.direction} ${amount}` }}
        </span>
        {{ ' ' }}
        <span class="desk-tile-nw">({{ formatPercent(day.bp) }})</span>
      </p>
    </template>
    <p v-else class="desk-tile-note">No prices yet</p>
    <!-- Notes come last so the closes of tiles in a row line up. -->
    <p v-if="listing.status === 'gone'" class="desk-tile-note">no longer available</p>
    <p v-else-if="listing.status === 'stale'" class="desk-tile-note">prices may be out of date</p>
  </li>
</template>

<style scoped>
.desk-tile {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-inline-size: 0;
  padding: var(--space-2);
  border-radius: var(--radius-field);
  background: color-mix(in srgb, var(--color-fg) 5%, transparent);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  list-style: none;
}
.desk-tile p {
  margin: 0;
}
.desk-tile-ticker {
  font-size: var(--text-xs);
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  font-weight: 600;
  color: var(--color-fg-muted);
}
.desk-tile-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.desk-tile-note {
  font-size: var(--text-xs);
  color: var(--color-fg-muted);
}
.desk-tile-close,
.desk-tile-change {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-tile-close {
  white-space: nowrap;
  font-size: var(--text-lg);
  font-weight: 600;
}
.desk-tile-change {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--space-2);
  font-size: var(--text-xs);
}
.desk-tile-nw {
  white-space: nowrap;
}
</style>
