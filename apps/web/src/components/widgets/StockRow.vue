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
type Chg = { units: number; bp: number };
const amount = (c: Chg) =>
  `${c.units < 0 ? '-' : c.units > 0 ? '+' : ''}${price(Math.abs(c.units))}`;
const pct = (c: Chg) => `(${formatPercent(c.bp)})`;
const signed = (c: Chg) => `${amount(c)} ${pct(c)}`;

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
      <h2 v-if="panel" class="desk-stock-name">{{ listing.name }}</h2>
      <strong v-else class="desk-stock-name">{{ listing.name }}</strong>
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
        <span v-if="day && !panel" class="desk-stock-change" :data-direction="day.direction">
          <span class="desk-stock-nw">
            <DirectionIcon :direction="day.direction" />
            {{ day.direction }} {{ amount(day) }}
          </span>
          {{ ' ' }}
          <span class="desk-stock-nw">{{ pct(day) }}</span>
        </span>
      </div>
      <!-- Panels carry one headline change, over the chosen period, under the close. -->
      <p v-if="panel && stats?.change" class="desk-stock-headline">
        <span class="desk-stock-plabel">{{ period }}</span>
        <span class="desk-stock-period" :data-direction="stats.change.direction">
          <span class="desk-stock-nw">
            <DirectionIcon :direction="stats.change.direction" />
            {{ stats.change.direction }} {{ amount(stats.change) }}
          </span>
          {{ ' ' }}
          <span class="desk-stock-nw">{{ pct(stats.change) }}</span>
          {{ ' ' }}
          <span v-if="since" class="desk-stock-since">since {{ since }}</span>
        </span>
      </p>
      <PriceLine :points="slice.map((c) => c[1])" :label="label" />
      <dl v-if="stats" class="desk-stock-range">
        <dt>High</dt>
        <dd>{{ price(stats.high) }}</dd>
        <dt>Low</dt>
        <dd>{{ price(stats.low) }}</dd>
        <template v-if="stats.change && !panel">
          <dt>{{ period }}</dt>
          <dd class="desk-stock-period" :data-direction="stats.change.direction">
            <span class="desk-stock-nw">
              <DirectionIcon :direction="stats.change.direction" />
              {{ stats.change.direction }} {{ amount(stats.change) }}
            </span>
            {{ ' ' }}
            <span class="desk-stock-nw">{{ pct(stats.change) }}</span>
            {{ ' ' }}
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
/* Panel header: name and Remove on row one at every width, the ticker under the name. */
.desk-stock-row--panel .desk-stock-top {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 0 var(--space-2);
}
.desk-stock-row--panel .desk-stock-name {
  margin: 0;
  font-size: inherit;
  line-height: inherit;
  font-weight: 700;
}
.desk-stock-row--panel .desk-stock-actions {
  grid-column: 2;
  grid-row: 1;
  justify-self: end;
  /* The ghost button's own side padding would otherwise float it in from the panel edge. */
  margin-inline-end: calc(var(--space-3) * -1);
}
.desk-stock-row--panel .desk-stock-ticker {
  grid-column: 1 / -1;
  margin-inline-start: 0;
  white-space: nowrap;
}
.desk-stock-nw {
  white-space: nowrap;
}
.desk-stock-headline {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
  margin: 0;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-sm);
}
.desk-stock-plabel {
  font-size: var(--text-xs);
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--color-fg-muted);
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
