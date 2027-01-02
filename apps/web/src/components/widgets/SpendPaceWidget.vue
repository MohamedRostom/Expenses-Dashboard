<script setup lang="ts">
import { computed } from 'vue';
import { vArrive } from '@desk/ui';
import type { WidgetT } from '@desk/contracts';
import { formatDefaultMoney as money } from '../../utils/format.js';
import RangeBar from './RangeBar.vue';

const props = defineProps<{
  figures: NonNullable<Extract<WidgetT, { kind: 'spend_pace' }>['figures']>;
}>();
const days = computed(() =>
  props.figures.daysLeft === 1 ? '1 day left' : `${props.figures.daysLeft} days left`,
);
// A budget of 0 has no percent: the bar is full once anything is spent, else empty.
const share = computed(() => {
  const { overBudget, pct } = props.figures;
  return overBudget ? 1 : Math.min(Math.max((pct ?? 0) / 100, 0), 1);
});
const day = computed(() => {
  const { daysInMonth: of, daysLeft } = props.figures;
  return of === undefined ? null : { n: of - daysLeft + 1, of };
});
</script>

<template>
  <div class="desk-spend-pace">
    <p class="desk-spend-pace-num" :class="{ 'desk-over': figures.overBudget }">
      <span v-arrive="money(figures.spentMinor)" class="desk-spend-pace-money">{{
        money(figures.spentMinor)
      }}</span
      >{{ ' ' }}
      <span
        v-if="figures.pct !== null"
        v-arrive="String(figures.pct)"
        class="desk-spend-pace-money desk-spend-pace-pct"
        >{{ figures.pct }}%</span
      >
    </p>
    <template v-if="figures.budgetMinor !== null">
      <div class="desk-spend-pace-bar">
        <RangeBar
          :from="0"
          :to="share"
          :color="figures.overBudget ? 'var(--color-critical)' : 'var(--color-accent)'"
          :at="day && day.n / day.of"
          mark="tick"
        />
        <span v-if="day" class="desk-sr-only">Day {{ day.n }} of {{ day.of }}</span>
      </div>
      <p class="desk-spend-pace-of">
        of <span class="desk-spend-pace-money">{{ money(figures.budgetMinor) }}</span> · {{ days }}
      </p>
      <p v-if="figures.overBudget">
        Over budget by
        <span class="desk-spend-pace-money">{{
          money(figures.spentMinor - figures.budgetMinor)
        }}</span>
      </p>
      <p v-else-if="figures.dailyToBudgetMinor !== null">
        <span class="desk-spend-pace-money">{{ money(figures.dailyToBudgetMinor) }}</span> a day to
        stay on budget
      </p>
    </template>
    <p v-else>
      No budget set. <RouterLink to="/categories">Set a budget in Categories</RouterLink>
    </p>
  </div>
</template>

<style scoped>
.desk-spend-pace {
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
}
.desk-spend-pace p {
  margin: 0; /* long amounts wrap the daily line; the frame has no room to spare */
}
.desk-spend-pace-money {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-spend-pace-num {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  column-gap: var(--space-2);
  font-size: var(--text-lg);
  line-height: var(--leading-lg);
  font-weight: 600;
}
.desk-spend-pace-pct {
  margin-inline-start: auto; /* stays at the right when a long amount wraps it */
  font-size: var(--text-sm);
  color: var(--color-fg);
}
.desk-spend-pace-bar {
  position: relative; /* holds the hidden words inside the scrolling body */
  padding-block: var(--space-1);
}
.desk-spend-pace-of {
  color: var(--color-fg-muted);
}
.desk-over {
  color: var(--color-critical);
}
.desk-sr-only {
  position: absolute;
  inset-inline-end: 0;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
