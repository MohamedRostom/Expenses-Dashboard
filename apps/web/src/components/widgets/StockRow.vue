<script setup lang="ts">
import { computed } from 'vue';
import type { StocksListingFiguresT, StocksPeriodT } from '@desk/contracts';
import { change, formatPercent, formatPrice, periodStats, slicePeriod } from '@desk/core';
import { PriceLine } from '@desk/ui';
import DirectionIcon from './DirectionIcon.vue';

const props = defineProps<{
  listing: StocksListingFiguresT;
  period: StocksPeriodT;
  panel?: boolean;
}>();

const price = (u: number) => formatPrice(u, props.listing.unit);
// Anchored on the latest trade date, so a stale listing still shows its last window.
const slice = computed(() =>
  props.listing.asOf ? slicePeriod(props.listing.closes, props.period, props.listing.asOf) : [],
);
const stats = computed(() => periodStats(slice.value));
// Short history: when every held close is inside the period, name the date it really starts from.
const since = computed(() => {
  const first = props.listing.closes[0];
  return first && slice.value[0] === first ? first[0] : null;
});
const latest = computed(() => props.listing.closes.at(-1) ?? null);
// Since the previous close, over the whole history rather than the plotted period.
const day = computed(() => {
  const c = props.listing.closes;
  return c.length < 2 ? null : change(c[c.length - 2]![1], c[c.length - 1]![1]);
});
const signed = (c: { units: number; bp: number }) =>
  `${c.units < 0 ? '-' : c.units > 0 ? '+' : ''}${price(Math.abs(c.units))} (${formatPercent(c.bp)})`;

const label = computed(() => {
  const s = stats.value;
  if (!s) return `${props.listing.ticker}: no prices`;
  const d = s.change ? `${s.change.direction} ${signed(s.change)}` : 'no change';
  return `${props.listing.ticker} ${props.period}${since.value ? ` since ${since.value}` : ''}: first close ${price(s.first)}, last close ${price(s.last)}, ${d}, high ${price(s.high)}, low ${price(s.low)}`;
});
</script>

<template>
  <li class="desk-stock-row" :class="{ surface: panel, 'desk-stock-row--panel': panel }">
    <div class="desk-stock-top">
      <strong class="desk-stock-name">{{ listing.name }}</strong>
      <span class="desk-stock-ticker">{{ listing.ticker }} · {{ listing.exchange }}</span>
      <span class="desk-stock-actions"><slot name="actions" /></span>
    </div>
    <p v-if="listing.status === 'gone'" class="desk-stock-note">no longer available</p>
    <p v-else-if="listing.status === 'stale'" class="desk-stock-note">
      prices may be out of date, last fetched {{ listing.fetchedAt?.slice(0, 10) ?? 'never' }}
    </p>
    <p v-if="!latest" class="desk-stock-note">No prices yet</p>
    <template v-else>
      <div class="desk-stock-quote">
        <span class="desk-stock-close">{{ price(latest[1]) }}</span>
        <span class="desk-stock-date">{{ listing.asOf }}</span>
        <span v-if="day" class="desk-stock-change" :data-direction="day.direction">
          <DirectionIcon :direction="day.direction" />
          {{ day.direction }} {{ signed(day) }}
        </span>
      </div>
      <PriceLine :points="slice.map((c) => c[1])" :label="label" />
      <dl v-if="stats" class="desk-stock-range">
        <dt>High</dt>
        <dd>{{ price(stats.high) }}</dd>
        <dt>Low</dt>
        <dd>{{ price(stats.low) }}</dd>
        <template v-if="stats.change">
          <dt>{{ period }}</dt>
          <dd class="desk-stock-period" :data-direction="stats.change.direction">
            <DirectionIcon :direction="stats.change.direction" />
            {{ stats.change.direction }} {{ signed(stats.change) }}
            <span v-if="since" class="desk-stock-since">since {{ since }}</span>
          </dd>
        </template>
      </dl>
      <details class="desk-stock-table">
        <summary>Table of {{ listing.ticker }} closes</summary>
        <table>
          <caption>
            published closes, not adjusted for splits or dividends
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Close</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="[date, units] in slice" :key="date">
              <td>{{ date }}</td>
              <td>{{ price(units) }}</td>
            </tr>
          </tbody>
        </table>
      </details>
    </template>
  </li>
</template>

<style scoped>
.desk-stock-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-field);
  background: color-mix(in srgb, var(--color-fg) 5%, transparent);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  list-style: none;
}
.desk-stock-row--panel {
  padding: var(--space-4);
  border-radius: var(--radius-xl);
  background: none;
}
.desk-stock-row--panel .desk-stock-top {
  flex-wrap: wrap;
  row-gap: 0;
}
.desk-stock-row--panel .desk-stock-ticker {
  white-space: nowrap;
}
/* Four to a row leaves about 200 px: a long change wraps inside a rounded box, not a clipped pill. */
.desk-stock-row--panel .desk-stock-change {
  border-radius: var(--radius-field);
}
.desk-stock-actions {
  flex: none;
}
.desk-stock-actions:empty {
  display: none;
}
.desk-stock-top {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
}
.desk-stock-ticker {
  margin-inline-start: auto;
  font-size: var(--text-xs);
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--color-fg-muted);
}
.desk-stock-note {
  margin: 0;
  color: var(--color-fg-muted);
}
.desk-stock-quote {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
}
.desk-stock-close {
  font-size: var(--text-lg);
  font-weight: 600;
}
.desk-stock-date,
.desk-stock-change {
  font-size: var(--text-xs);
}
.desk-stock-change {
  padding-inline: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
}
.desk-stock-date {
  color: var(--color-fg-muted);
}
.desk-stock-close,
.desk-stock-date,
.desk-stock-change,
.desk-stock-range,
.desk-stock-table td {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-stock-range {
  display: grid;
  grid-template-columns: auto 1fr auto 1fr;
  gap: var(--space-1) var(--space-2);
  margin: 0;
  font-size: var(--text-xs);
}
.desk-stock-range dt {
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--color-fg-muted);
}
.desk-stock-range dd {
  margin: 0;
}
/* The period change runs to the end of the line, so a start date never squeezes the figures. */
.desk-stock-period {
  grid-column: 2 / -1;
}
.desk-stock-since {
  color: var(--color-fg-muted);
}
.desk-stock-table summary {
  cursor: pointer;
  font-size: var(--text-xs);
  color: var(--color-fg-muted);
}
.desk-stock-table table {
  inline-size: 100%;
  border-collapse: collapse;
  font-size: var(--text-xs);
}
.desk-stock-table caption {
  text-align: start;
  color: var(--color-fg-muted);
}
.desk-stock-table th {
  text-align: start;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  font-weight: 400;
}
</style>
