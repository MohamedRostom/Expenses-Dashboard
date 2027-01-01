<script setup lang="ts">
import { computed } from 'vue';
import { vArrive } from '@desk/ui';
import type { StocksListingFiguresT } from '@desk/contracts';
import { change, formatPercent, formatPrice } from '@desk/core';
import { formatTradingDay } from '../../utils/format.js';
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
      <p v-arrive="price(latest[1])" class="desk-tile-close">{{ price(latest[1]) }}</p>
      <p class="desk-tile-date">{{ formatTradingDay(latest[0]) }}</p>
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
    <p v-else-if="listing.status === 'stale'" class="desk-tile-note">
      prices{{ latest ? ` from ${formatTradingDay(latest[0])}` : '' }} may be out of date
    </p>
  </li>
</template>

<style scoped>
.desk-tile {
  /* Below 1024: one tile per line, words left, figures right. */
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    'ticker close'
    'name date'
    'change change'
    'note note';
  column-gap: var(--space-3);
  row-gap: var(--space-1);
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
  grid-area: ticker;
  font-size: var(--text-xs);
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  font-weight: 600;
  color: var(--color-fg-muted);
}
.desk-tile-name {
  grid-area: name;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.desk-tile-note {
  grid-area: note;
  font-size: var(--text-xs);
  color: var(--color-fg-muted);
}
.desk-tile-close,
.desk-tile-date,
.desk-tile-change {
  justify-self: end;
  text-align: end;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-tile-close {
  grid-area: close;
  white-space: nowrap;
  font-size: var(--text-lg);
  font-weight: 600;
}
.desk-tile-date {
  grid-area: date;
  font-size: var(--text-xs);
  color: var(--color-fg-muted);
}
.desk-tile-change {
  grid-area: change;
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  column-gap: var(--space-2);
  font-size: var(--text-xs);
}
.desk-tile-nw {
  white-space: nowrap;
}
/* From 1024 the tiles sit in one scrolling row (StocksWidget). Each is at least 11rem including
   padding (fits "$12,345.67 USD" in the mono text-lg close), grows to fill the row when they all
   fit, and stops at 15rem so one or two companies don't stretch across it. */
@media (min-width: 1024px) {
  .desk-tile {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    flex: 1 0 11rem;
    max-inline-size: 15rem;
    scroll-snap-align: start;
  }
  .desk-tile-close,
  .desk-tile-date,
  .desk-tile-change {
    justify-self: auto;
    text-align: start;
    justify-content: flex-start;
  }
  /* Amount on one line, percent on the next, so every tile has the same two lines. */
  .desk-tile-change {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
