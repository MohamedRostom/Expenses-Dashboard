<!-- The Calendar design's month (spec 2027-01-01): each day with its total, deeper where more was
     spent. Loaded and drawn only under that design; designs/calendar.css dresses it. -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ListExpensesResponseT } from '@desk/contracts';
import { getCurrency } from '@desk/core';
import { Button, PanelFrame } from '@desk/ui';
import { apiFetch } from '../api/client.js';
import { useExpensesStore } from '../stores/expenses.js';
import { dailyTotals, fillStep, leadingBlanks } from '../utils/daily-totals.js';
import { formatMoney } from '../utils/format.js';

const props = defineProps<{
  month: string;
  currency: string;
  today: string;
  /** The date of each entry still waiting to sync: on its day, not in its total. */
  queued?: string[];
}>();
const store = useExpensesStore();

// The store holds the first page only (500 rows); the other pages are read here.
const rest = ref<{ month: string; from: string; rows: ListExpensesResponseT['expenses'] }>();
const failed = ref(false);
let latest = 0;
async function loadRest() {
  const mine = ++latest;
  const month = store.summary?.month;
  const from = store.nextCursor;
  let cursor = from;
  failed.value = false;
  // Another month's pages are never kept for later: they may have changed by then.
  if (rest.value?.month !== month) rest.value = undefined;
  if (!month || !from) return;
  const rows: ListExpensesResponseT['expenses'] = [];
  try {
    while (cursor) {
      const page: ListExpensesResponseT = await apiFetch(
        `/expenses?month=${month}&cursor=${cursor}`,
      );
      if (mine !== latest) return;
      rows.push(...page.expenses);
      cursor = page.nextCursor ?? null;
    }
    rest.value = { month, from, rows };
  } catch {
    if (mine !== latest) return;
    rest.value = undefined;
    failed.value = true;
  }
}
watch(() => store.summary, loadRest, { immediate: true });

/** The later pages, if they follow on from the first page the store now holds. */
const later = computed(() =>
  rest.value?.month === props.month && rest.value.from === store.nextCursor
    ? rest.value.rows
    : undefined,
);
/** Every entry of the month is at hand: a total that is short is never shown. */
const whole = computed(() => !failed.value && (!store.nextCursor || !!later.value));
const days = computed(() => {
  const rows = new Map((later.value ?? []).concat(store.expenses).map((e) => [e.id, e]));
  return dailyTotals([...rows.values()], props.month, props.currency);
});
const pending = computed(() => days.value.reduce((n, d) => n + d.pending, 0));

const major = computed(() => 10 ** getCurrency(props.currency).exponent);
const compact = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumSignificantDigits: 3,
});
const longDay = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeZone: 'UTC' });
// 1 January 2024 was a Monday.
const weekdays = Array.from({ length: 7 }, (_, i) => {
  const date = new Date(Date.UTC(2024, 0, 1 + i));
  const name = (weekday: 'short' | 'long') =>
    new Intl.DateTimeFormat(undefined, { weekday, timeZone: 'UTC' }).format(date);
  return { short: name('short'), long: name('long') };
});
const rates = (n: number) => `${n} rate${n === 1 ? '' : 's'} pending`;
const unsynced = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'} waiting to sync`;
const queuedDates = computed(() =>
  (props.queued ?? []).filter((date) => date.startsWith(props.month)),
);

const weeks = computed(() => {
  const max = Math.max(0, ...days.value.map((d) => d.total));
  const cells = [
    ...Array<null>(leadingBlanks(props.month)).fill(null),
    ...days.value.map((d) => {
      const queued = queuedDates.value.filter((date) => date === d.date).length;
      const left = d.pending + queued;
      // A day ahead with nothing on it is blank; one with an entry already is not.
      const blank = !whole.value || (d.date > props.today && !d.total && !left);
      const words = [longDay.format(new Date(`${d.date}T00:00:00Z`))];
      if (!blank && (d.total || !left))
        words.push(d.total ? formatMoney(d.total, props.currency) : 'nothing spent');
      if (!blank && d.pending) words.push(`${rates(d.pending)}, not in the total`);
      if (!blank && queued) words.push(`${unsynced(queued)}, not in the total`);
      return {
        ...d,
        words: words.join(', '),
        figure: blank || (!d.total && left) ? null : compact.format(d.total / major.value),
        step: blank ? 0 : fillStep(d.total, max),
        waiting: !blank && left > 0,
      };
    }),
  ];
  return Array.from({ length: Math.ceil(cells.length / 7) }, (_, i) =>
    cells.slice(i * 7, i * 7 + 7),
  );
});
</script>

<template>
  <PanelFrame heading="Spending by day" data-panel="calendar">
    <table class="desk-calendar">
      <caption>
        Each day's total in
        {{
          currency
        }}
      </caption>
      <thead>
        <tr>
          <th v-for="w in weekdays" :key="w.long" scope="col" :abbr="w.long">{{ w.short }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(week, i) in weeks" :key="i">
          <template v-for="(d, j) in week" :key="j">
            <td
              v-if="d"
              :data-date="d.date"
              :data-step="d.step"
              :aria-current="d.date === today ? 'date' : undefined"
            >
              <span class="desk-calendar-day" aria-hidden="true">{{ d.day }}</span>
              <span v-if="d.figure !== null" class="desk-calendar-figure" aria-hidden="true">{{
                d.figure
              }}</span>
              <span v-if="d.waiting" class="desk-calendar-waiting" aria-hidden="true">+?</span>
              <span class="desk-calendar-words">{{ d.words }}</span>
            </td>
            <td v-else />
          </template>
        </tr>
      </tbody>
    </table>
    <div v-if="failed" class="desk-calendar-note" role="status">
      <span>Some entries could not be loaded, so the days have no totals.</span>
      <Button variant="secondary" size="sm" @click="loadRest">Retry</Button>
    </div>
    <p v-else-if="!whole" class="desk-calendar-note" role="status">Adding up the whole month…</p>
    <template v-else>
      <p v-if="pending > 0" class="desk-calendar-note">
        +? {{ rates(pending) }} {{ pending === 1 ? 'is' : 'are' }} left out of the totals.
      </p>
      <p v-if="queuedDates.length > 0" class="desk-calendar-note">
        +? {{ unsynced(queuedDates.length) }} {{ queuedDates.length === 1 ? 'is' : 'are' }} left out
        of the totals.
      </p>
    </template>
  </PanelFrame>
</template>

<!-- Only what must hold with no design sheet: the words are for a screen reader. -->
<style scoped>
.desk-calendar td {
  position: relative;
}
.desk-calendar-words {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
