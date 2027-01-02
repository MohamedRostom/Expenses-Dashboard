<script setup lang="ts">
/**
 * Horizontal bar per category, spent vs budget (minor units), every bar on one shared scale
 * (DESIGN.md Layout). Single accent hue; a 1px ink tick marks the budget; the part of a bar past
 * its budget is solid critical, and the row also says "over" in words and takes a 4px lamp.
 * Amounts print exactly as `formatMoney` returns them (the caller owns the currency code).
 * A new `scope` (another month) glides each bar from its old length to its new one.
 */
import { ref, watch } from 'vue';
import { play } from '../motion/play.js';

export interface CategoryBarData {
  id: string;
  name: string;
  spent: number;
  budget: number | null;
}

const props = defineProps<{
  categories: CategoryBarData[];
  currency: string;
  /** C7: caller supplies currency-aware formatting (@desk/ui has no @desk/core dependency). */
  formatMoney?: (minor: number) => string;
  /** What the figures belong to (the month shown). Bars move only when it changes. */
  scope?: string;
}>();

const groupMax = () =>
  Math.max(1, ...props.categories.map((c) => Math.max(c.spent, c.budget ?? 0)));

const pct = (minor: number) => Math.min(100, (minor / groupMax()) * 100);

/** Length of the accent part: spend up to the budget (all of it when there is no budget). */
function barPct(c: CategoryBarData): number {
  return pct(c.budget != null && c.budget > 0 ? Math.min(c.spent, c.budget) : c.spent);
}

function tickPct(c: CategoryBarData): number | null {
  return c.budget ? pct(c.budget) : null;
}

function isOverBudget(c: CategoryBarData): boolean {
  return c.budget != null && c.spent > c.budget;
}

/** Bar lengths as `scaleX` factors. The red one is the whole spend; the accent covers its start
 * up to the budget, so a zero budget leaves the accent empty. */
const shares = (c: CategoryBarData) => ({
  fill: (isOverBudget(c) ? pct(c.budget!) : barPct(c)) / 100,
  'fill-critical': pct(c.spent) / 100,
});
const scaleX = (share: number) => ({ transform: `scaleX(${share})` });

/** Drawn whole under the accent, the red would fringe through the rounded left end, so its start is
 * cut away: at most half the accent, and never more than 5% of the bar. The cut is in the rect's
 * own (unscaled) percent; the other sides stay open so the clip does not soften the right edge. */
function overStyle(c: CategoryBarData) {
  const s = shares(c);
  const total = s['fill-critical'];
  const cut = (Math.min(s.fill / 2, 0.05) / total) * 100;
  return { ...scaleX(total), clipPath: `inset(-50% -50% -50% ${cut}%)` };
}

const root = ref<HTMLElement>();
const byId = () => new Map(props.categories.map((c) => [c.id, shares(c)]));
let last = byId();

// Not a CSS transition: rows are sorted by spend, and a row Vue moves in the DOM would lose it.
watch(
  [() => props.scope, () => props.categories],
  ([scope], [scopeBefore]) => {
    const before = last;
    last = byId();
    if (scope === scopeBefore) return;
    props.categories.forEach((c, i) => {
      const from = before.get(c.id);
      if (!from) return;
      const to = last.get(c.id)!;
      for (const bar of ['fill', 'fill-critical'] as const) {
        const el = root.value!.children[i]!.querySelector(`.desk-category-bars-${bar}`);
        // No longer over: the red is gone, so the accent takes over from the old total length.
        const start = bar === 'fill' && !isOverBudget(c) ? from['fill-critical'] : from[bar];
        if (el && start !== to[bar]) play(el, [scaleX(start), scaleX(to[bar])], '--motion-slow');
      }
    });
  },
  { flush: 'post' },
);

function formatMinor(amount: number): string {
  if (props.formatMoney) return props.formatMoney(amount);
  const exponent = 2;
  return `${(amount / 10 ** exponent).toFixed(exponent)} ${props.currency}`;
}

defineExpose({ barPct, tickPct, isOverBudget });
</script>

<template>
  <div ref="root" class="desk-category-bars">
    <div v-for="c in categories" :key="c.id" class="desk-category-bars-row">
      <span
        :class="[
          'desk-category-bars-lamp',
          { 'desk-category-bars-lamp--critical': isOverBudget(c) },
        ]"
      />
      <div class="desk-category-bars-body">
        <div class="desk-category-bars-label">
          <span class="desk-category-bars-name" data-testid="category-name" :title="c.name">{{
            c.name
          }}</span>
          <span class="desk-category-bars-amounts">
            {{ formatMinor(c.spent)
            }}<template v-if="c.budget != null"> / {{ formatMinor(c.budget) }}</template>
          </span>
        </div>
        <svg
          class="desk-category-bars-svg"
          viewBox="0 0 100 8"
          preserveAspectRatio="none"
          role="img"
          :aria-label="`${c.name}: ${formatMinor(c.spent)} of ${c.budget != null ? formatMinor(c.budget) : 'no budget'}`"
        >
          <rect x="0" y="0" width="100" height="8" class="desk-category-bars-track" />
          <rect
            v-if="isOverBudget(c)"
            x="0"
            y="0"
            width="100"
            height="8"
            class="desk-category-bars-fill-critical"
            :style="overStyle(c)"
          />
          <rect
            x="0"
            y="0"
            width="100"
            height="8"
            class="desk-category-bars-fill"
            :style="scaleX(shares(c).fill)"
          />
          <line
            v-if="tickPct(c) != null"
            :x1="tickPct(c)!"
            :x2="tickPct(c)!"
            y1="-2"
            y2="8"
            class="desk-category-bars-tick"
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <span v-if="isOverBudget(c)" class="desk-category-bars-over"
          >Over budget by {{ formatMinor(c.spent - c.budget!) }}</span
        >
        <span v-else-if="c.budget == null" class="desk-category-bars-note">no budget</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.desk-category-bars {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  font-family: var(--font-sans);
}
.desk-category-bars-row {
  position: relative;
}
/* The over-budget lamp sits in the panel gutter so bars start on the label's inset (the board). */
.desk-category-bars-lamp {
  position: absolute;
  inset-block: 0;
  left: calc(-1 * var(--space-3));
  width: var(--space-1);
}
.desk-category-bars-lamp--critical {
  background: var(--color-critical);
}
.desk-category-bars-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.desk-category-bars-label {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  column-gap: var(--space-3);
  font-size: var(--text-md);
  color: var(--color-fg);
}
/* A long name ellipsises (full name in the title); the figures drop to a second line before it does. */
.desk-category-bars-name {
  flex: 1 1 var(--space-24);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.desk-category-bars-amounts {
  /* The two sums wrap at the slash before they are cut off. */
  flex: 0 1 auto;
  text-align: end;
  margin-left: auto;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-sm);
}
.desk-category-bars-svg {
  display: block;
  width: 100%;
  height: var(--space-2);
  border-radius: var(--radius-xl);
  overflow: hidden;
}
.desk-category-bars-track {
  fill: var(--color-border);
  opacity: 0.25;
}
.desk-category-bars-fill {
  fill: var(--color-accent);
  transform-origin: 0 0;
}
.desk-category-bars-fill-critical {
  fill: var(--color-critical);
  transform-origin: 0 0;
}
.desk-category-bars-tick {
  stroke: var(--color-fg);
  stroke-width: 1;
}
.desk-category-bars-over,
.desk-category-bars-note {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
.desk-category-bars-over {
  color: var(--color-critical);
  font-weight: 600;
}
</style>
