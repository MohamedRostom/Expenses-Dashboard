<script setup lang="ts">
/**
 * Year view as lines: one Total line plus the year's top categories in their own colours. Hand-written
 * SVG like YearBars.vue. Chips switch lines on and off (one always stays on); the scale fits the
 * visible lines. Months after `currentMonth` get no point. Over-budget Total months get a Cancel Red
 * diamond, and the label says so, so colour never carries the status alone. A table is always there.
 */
import { computed } from 'vue';

export interface YearLineCategory {
  id: string;
  name: string;
  colour: string;
  months: number[];
}

const props = defineProps<{
  total: { month: string; spent: number; budgeted: number }[];
  categories: YearLineCategory[];
  /** 'total' and/or category ids. */
  visible: string[];
  currency: string;
  /** 'YYYY-MM'; later months are drawn empty. */
  currentMonth: string;
  formatMoney?: (minor: number) => string;
  formatMonth?: (month: string) => string;
}>();

const emit = defineEmits<{ select: [month: string]; 'update:visible': [ids: string[]] }>();

const money = (n: number) => (props.formatMoney ? props.formatMoney(n) : (n / 100).toFixed(2));
const monthName = (m: string) => (props.formatMonth ? props.formatMonth(m) : m);
const compactFmt = new Intl.NumberFormat(undefined, {
  notation: 'compact',
  maximumFractionDigits: 1,
});
const compact = (minor: number) => compactFmt.format(minor / 100);
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Series {
  id: string;
  name: string;
  colour: string;
  values: number[];
}

// Chip order: Total first, then the categories as given.
const all = computed<Series[]>(() => [
  {
    id: 'total',
    name: 'Total',
    colour: 'var(--color-fg)',
    values: props.total.map((m) => m.spent),
  },
  ...props.categories.map((c) => ({ id: c.id, name: c.name, colour: c.colour, values: c.months })),
]);
const shown = computed(() => all.value.filter((s) => props.visible.includes(s.id)));
const year = computed(() => props.total[0]?.month.slice(0, 4) ?? '');
const drawn = (i: number) =>
  `${year.value}-${String(i + 1).padStart(2, '0')}` <= props.currentMonth;

// Round up to 1, 2, 2.5, 5 or 10 times a power of ten; minimum 1 so an all-zero chart stays finite.
function niceTop(max: number): number {
  if (max <= 1) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  return p * ([1, 2, 2.5, 5, 10].find((m) => m * p >= max) ?? 10);
}
const top = computed(() =>
  niceTop(Math.max(0, ...shown.value.flatMap((s) => s.values.filter((_, i) => drawn(i))))),
);

const x = (i: number) => (i + 0.5) * 10;
const y = (v: number) => 96 - (v / top.value) * 92;
const xPct = (i: number) => (x(i) / 120) * 100;
const yPct = (v: number) => y(v);

// Categories first, Total last so it sits on top (lines and dots alike).
const ordered = computed(() => [
  ...shown.value.filter((s) => s.id !== 'total'),
  ...shown.value.filter((s) => s.id === 'total'),
]);
const lines = computed(() =>
  ordered.value
    .map((s) => ({
      ...s,
      points: s.values
        .map((v, i) => (drawn(i) ? `${x(i)},${y(v)}` : ''))
        .filter(Boolean)
        .join(' '),
    }))
    .filter((s) => s.points),
);
const dots = computed(() =>
  ordered.value.flatMap((s) =>
    s.values.flatMap((v, i) =>
      drawn(i)
        ? [
            {
              key: `${s.id}-${i}`,
              id: s.id,
              colour: s.colour,
              left: xPct(i),
              top: yPct(v),
              over: s.id === 'total' && over(i),
            },
          ]
        : [],
    ),
  ),
);

// Diamonds only draw on Total, so the legend and label suffix follow the Total chip.
const totalOn = computed(() => props.visible.includes('total'));
const anyOver = computed(() => totalOn.value && props.total.some((_, i) => drawn(i) && over(i)));
function over(i: number): boolean {
  const m = props.total[i];
  return !!m && m.budgeted > 0 && m.spent > m.budgeted;
}
function label(i: number): string {
  const m = props.total[i]!;
  if (!drawn(i)) return `${monthName(m.month)}: no data yet`;
  const parts = shown.value.map((s) => `${s.name} ${money(s.values[i] ?? 0)}`);
  return `${monthName(m.month)}: ${parts.join(', ')}${totalOn.value && over(i) ? ', over budget' : ''}`;
}

const onlyOne = (id: string) => props.visible.length === 1 && props.visible[0] === id;
function toggle(id: string) {
  if (onlyOne(id)) return;
  const on = props.visible.includes(id);
  emit(
    'update:visible',
    all.value.map((s) => s.id).filter((k) => (k === id ? !on : props.visible.includes(k))),
  );
}
</script>

<template>
  <div class="desk-year-lines">
    <div
      class="desk-year-lines-chart"
      role="group"
      :aria-label="`Monthly spend lines for the year, in ${currency}`"
    >
      <div class="desk-year-lines-plot">
        <svg
          class="desk-year-lines-svg"
          viewBox="0 0 120 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <line
            v-for="g in [0, 0.5, 1]"
            :key="g"
            class="desk-year-lines-grid"
            x1="0"
            x2="120"
            :y1="y(top * g)"
            :y2="y(top * g)"
            vector-effect="non-scaling-stroke"
          />
          <polyline
            v-for="l in lines"
            :key="l.id"
            :data-series="l.id"
            :class="
              l.id === 'total'
                ? 'desk-year-lines-line desk-year-lines-total'
                : 'desk-year-lines-line'
            "
            :points="l.points"
            :stroke="l.colour"
            fill="none"
            vector-effect="non-scaling-stroke"
          />
        </svg>
        <span
          v-for="g in [0, 0.5, 1]"
          :key="g"
          class="desk-year-lines-tick"
          :style="{ top: `${y(top * g)}%` }"
          aria-hidden="true"
          >{{ compact(top * g) }}</span
        >
        <span
          v-for="d in dots"
          :key="d.key"
          data-point
          :data-series="d.id"
          :data-over-budget="d.over ? '' : undefined"
          :class="d.over ? 'desk-year-lines-dot desk-year-lines-diamond' : 'desk-year-lines-dot'"
          :style="{
            left: `${d.left}%`,
            top: `${d.top}%`,
            ...(d.over ? {} : { background: d.colour }),
          }"
          aria-hidden="true"
        />
      </div>
      <div class="desk-year-lines-cols">
        <button
          v-for="(m, i) in total"
          :key="m.month"
          type="button"
          class="desk-year-lines-col"
          :data-month="m.month"
          :aria-label="label(i)"
          @click="emit('select', m.month)"
        >
          <span class="desk-year-lines-label" aria-hidden="true"
            ><span class="desk-year-lines-full">{{ SHORT[i] }}</span
            ><span class="desk-year-lines-initial">{{ SHORT[i]!.charAt(0) }}</span></span
          >
        </button>
      </div>
    </div>

    <div class="desk-year-lines-chips" role="group" aria-label="Lines shown">
      <button
        v-for="s in all"
        :key="s.id"
        type="button"
        class="desk-year-lines-chip"
        :data-chip="s.id"
        :aria-pressed="visible.includes(s.id)"
        :aria-disabled="onlyOne(s.id) ? 'true' : undefined"
        :title="onlyOne(s.id) ? 'At least one line stays on' : undefined"
        @click="toggle(s.id)"
      >
        <span
          class="desk-year-lines-swatch"
          :style="{ background: s.colour, '--swatch': s.colour }"
          aria-hidden="true"
        />
        <span class="desk-year-lines-chip-name">{{ s.name }}</span>
      </button>
      <span v-if="anyOver" class="desk-year-lines-legend" data-legend="over-budget">
        <span class="desk-year-lines-legend-mark" aria-hidden="true" />Over budget
      </span>
    </div>

    <div
      class="desk-year-lines-scroll"
      role="region"
      tabindex="0"
      aria-label="Monthly spend by line, table"
    >
      <table class="desk-year-lines-table">
        <caption class="desk-year-lines-caption">
          Monthly spend by line, table view
        </caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Total</th>
            <th scope="col">Budgeted</th>
            <th v-for="s in shown.filter((k) => k.id !== 'total')" :key="s.id" scope="col">
              {{ s.name }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(m, i) in total" :key="m.month">
            <th scope="row">
              <button
                v-if="drawn(i)"
                type="button"
                class="desk-year-lines-rowbtn"
                :aria-label="label(i)"
                @click="emit('select', m.month)"
              >
                {{ monthName(m.month) }}
              </button>
              <template v-else>{{ monthName(m.month) }}</template>
            </th>
            <td>{{ money(m.spent) }}</td>
            <td>{{ money(m.budgeted) }}</td>
            <td v-for="s in shown.filter((k) => k.id !== 'total')" :key="s.id">
              {{ money(s.values[i] ?? 0) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.desk-year-lines {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  font-family: var(--font-sans);
}
.desk-year-lines-chips,
.desk-year-lines-chart,
.desk-year-lines-scroll {
  margin-inline: var(--space-4);
}
.desk-year-lines-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.desk-year-lines-chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  max-inline-size: 100%;
  padding: 0.3rem 0.8rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: none;
  color: var(--color-fg);
  font-size: var(--text-xs);
  cursor: pointer;
}
.desk-year-lines-chip[aria-pressed='true'] {
  background: color-mix(in srgb, var(--color-fg) 16%, transparent);
  border: 1.5px solid var(--color-fg);
}
@media (forced-colors: active) {
  .desk-year-lines-chip[aria-pressed='true'] {
    border-color: Highlight;
    outline: 2px solid Highlight;
  }
}
@media (max-width: 767px) {
  .desk-year-lines-chip {
    min-block-size: var(--target-min);
  }
}
.desk-year-lines-chip[aria-disabled='true'] {
  cursor: not-allowed;
  opacity: 0.7;
}
.desk-year-lines-chip:focus-visible,
.desk-year-lines-col:focus-visible,
.desk-year-lines-scroll:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.desk-year-lines-chip-name {
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.desk-year-lines-swatch {
  flex: none;
  inline-size: 0.6rem;
  block-size: 0.6rem;
  border-radius: var(--radius-pill);
  box-sizing: border-box;
}
.desk-year-lines-chip[aria-pressed='false'] .desk-year-lines-swatch {
  background: transparent !important;
  border: 2px solid var(--swatch);
}
.desk-year-lines-legend {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-xs);
}
.desk-year-lines-legend-mark {
  inline-size: 0.6rem;
  block-size: 0.6rem;
  background: var(--color-critical);
  transform: rotate(45deg);
}
.desk-year-lines-chart {
  --gutter: 3rem;
  position: relative;
  block-size: 10rem;
}
/* One box for the svg, tick labels and markers, so every percentage resolves against the same
   height. Excludes the 1.25rem month-label strip, the left tick gutter and a little headroom. */
.desk-year-lines-plot {
  position: absolute;
  inset: 0.5rem 0 1.25rem var(--gutter);
}
.desk-year-lines-svg {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
}
.desk-year-lines-grid {
  stroke: var(--color-fg);
  stroke-opacity: 0.12;
  stroke-width: 1;
}
.desk-year-lines-line {
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.desk-year-lines-total {
  stroke-width: 3;
}
.desk-year-lines-tick {
  position: absolute;
  inset-inline-end: 100%;
  padding-inline-end: 0.4rem;
  transform: translateY(-50%);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xs);
  opacity: 0.7;
  pointer-events: none;
}
/* Markers sit over the SVG as HTML so the stretched viewBox cannot squash them. */
.desk-year-lines-dot {
  position: absolute;
  inline-size: 0.375rem;
  block-size: 0.375rem;
  margin: calc(-0.1875rem) 0 0 calc(-0.1875rem);
  border-radius: var(--radius-pill);
  pointer-events: none;
}
.desk-year-lines-diamond {
  inline-size: 0.8rem;
  block-size: 0.8rem;
  margin: calc(-0.4rem) 0 0 calc(-0.4rem);
  border-radius: 0;
  background: var(--color-critical);
  transform: rotate(45deg);
}
.desk-year-lines-cols {
  position: absolute;
  inset: 0 0 0 var(--gutter);
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
}
.desk-year-lines-col {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0;
  border: none;
  background: none;
  color: var(--color-fg);
  cursor: pointer;
}
.desk-year-lines-label {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}
.desk-year-lines-initial {
  display: none;
}
@media (max-width: 479px) {
  .desk-year-lines-chart {
    --gutter: 2.25rem;
  }
  .desk-year-lines-full {
    display: none;
  }
  .desk-year-lines-initial {
    display: inline;
  }
}
.desk-year-lines-scroll {
  overflow-x: auto;
  max-inline-size: 100%;
}
.desk-year-lines-caption {
  text-align: left;
  font-size: var(--text-xs);
  opacity: 0.7;
  padding-bottom: 0.35rem;
}
.desk-year-lines-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-sm);
}
.desk-year-lines-table th,
.desk-year-lines-table td {
  text-align: left;
  padding: 0.4rem 0.6rem;
  border-bottom: 1px solid color-mix(in srgb, var(--color-fg) 12%, transparent);
}
.desk-year-lines-table td {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-year-lines-rowbtn {
  display: block;
  inline-size: 100%;
  /* WCAG 2.5.8: the month buttons are the full-size equivalent of the chart's narrow columns. */
  min-block-size: 24px;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.desk-year-lines-rowbtn:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
/* Forced colours replace backgrounds: keep the markers visible, and keep Cancel Red on the diamond. */
@media (forced-colors: active) {
  .desk-year-lines-dot,
  .desk-year-lines-swatch {
    border: 1px solid CanvasText;
    forced-color-adjust: none;
  }
  .desk-year-lines-diamond,
  .desk-year-lines-legend-mark {
    forced-color-adjust: none;
    background: var(--color-critical);
    border: 1px solid CanvasText;
  }
}
@media (max-width: 767px) {
  .desk-year-lines-rowbtn {
    min-block-size: var(--target-min);
  }
}
</style>
