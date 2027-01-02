<script setup lang="ts">
/** The widget frame: a raised flap with header, drag grip, menu and banner (DESIGN.md Components,
 * compact widget variant). Moved out of @desk/ui's PanelFrame (T042): the copy and the Categories
 * link are widget-specific. Loading and error bodies are PanelFrame states. */
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { PanelFrame, settle } from '@desk/ui';
import type { WidgetT } from '@desk/contracts';
import { formatTradingDay } from '../../utils/format.js';
import { CAUSE_COPY } from './cause-copy.js';
import { kindLabel } from './widget-summary.js';

// The explicit undefined default stops Vue casting an absent `starred` to false: undefined means
// no star button at all.
const props = withDefaults(
  defineProps<{
    widget: Pick<WidgetT, 'id' | 'kind' | 'state' | 'cause' | 'asOf' | 'figures' | 'settings'>;
    index?: number | undefined;
    count?: number | undefined;
    atLimit?: boolean;
    offline?: boolean;
    /** The widget's place, shown beside the title instead of inside the figures. */
    subtitle?: string | undefined;
    /** Phones: the frame is one tappable line (`summary`) that expands to the full figures. */
    compact?: boolean;
    summary?: string | null | undefined;
    /** Whether the widget also shows on the Month page; the star button toggles it. */
    starred?: boolean | undefined;
  }>(),
  {
    index: undefined,
    count: undefined,
    subtitle: undefined,
    summary: undefined,
    starred: undefined,
  },
);
const emit = defineEmits<{
  settings: [];
  star: [on: boolean];
  remove: [];
  move: [dir: -1 | 1];
  duplicate: [];
  dragStart: [e: PointerEvent];
  dragMove: [e: PointerEvent];
  dragEnd: [e: PointerEvent];
}>();

const w = computed(() => props.widget);
const expanded = ref(false);
const root = ref<HTMLElement>();
onMounted(() => settle(root.value!));
const bodyId = computed(() => `widget-body-${w.value.id}`);

// A <details> menu stays open by itself: close it after a choice (focus back on the summary, so a
// dialog opened by the choice restores focus somewhere visible), on Escape, and on an outside click.
const menu = ref<HTMLDetailsElement | null>(null);
function closeMenu(refocus: boolean) {
  if (!menu.value?.open) return;
  menu.value.open = false;
  if (refocus) menu.value.querySelector('summary')?.focus();
}
function onItemClick(e: MouseEvent) {
  if ((e.target as HTMLElement).closest('button')) closeMenu(true);
}
function onOutsideClick(e: MouseEvent) {
  if (!menu.value?.contains(e.target as Node)) closeMenu(false);
}
onMounted(() => document.addEventListener('click', onOutsideClick));
onUnmounted(() => document.removeEventListener('click', onOutsideClick));
// The menu button is also the drag handle: a tap opens the menu; holding it (touch) or pressing and
// moving past the slop (mouse) picks the widget up. Keyboard users keep Move up / Move down.
const HOLD_MS = 400;
const SLOP_PX = 8;
const dragging = ref(false);
let press: { x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
let swallowClick = false;
function startDrag(e: PointerEvent) {
  if (press) clearTimeout(press.timer);
  press = null;
  dragging.value = true;
  closeMenu(false);
  navigator.vibrate?.(10);
  emit('dragStart', e);
}
function onHandleDown(e: PointerEvent) {
  if (e.button > 0) return;
  swallowClick = false;
  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => startDrag(e), HOLD_MS) };
}
function onHandleMove(e: PointerEvent) {
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP_PX) startDrag(e);
  if (dragging.value) emit('dragMove', e);
}
function onHandleUp(e: PointerEvent) {
  if (press) clearTimeout(press.timer);
  press = null;
  if (!dragging.value) return;
  dragging.value = false;
  swallowClick = e.type === 'pointerup';
  emit('dragEnd', e);
}
function onHandleClick(e: MouseEvent) {
  if (!swallowClick) return;
  swallowClick = false;
  e.preventDefault();
}
onUnmounted(() => press && clearTimeout(press.timer));

const TITLES: Record<WidgetT['kind'], string> = {
  currency: 'Currency',
  weather: 'Weather',
  sunrise: 'Sunrise and sunset',
  spend_pace: 'Spend pace',
  fixed_costs: 'Fixed costs',
  stocks: 'Stocks',
  rain_uv: 'Rain and UV',
  countdown: 'Countdown',
  world_clock: 'World clock',
  air_quality: 'Air quality',
  headlines: 'Top headlines',
  prayer_times: 'Prayer times',
};

// An older copy of the app can meet a kind added since: it names it and says it cannot show it.
const known = computed(() => w.value.kind in TITLES);
const showBody = computed(() => known.value && (!props.compact || expanded.value));
const frameTitle = computed(() => TITLES[w.value.kind] ?? kindLabel(w.value.kind));
// asOf is server time; formatting it never consults the device clock.
// Stocks send a trading date (YYYY-MM-DD), shown as a day; every other widget sends a timestamp.
const asOf = computed(() => {
  const v = w.value.asOf;
  if (!v) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    return formatTradingDay(v);
  }
  return new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
});
// An empty stocks list has no readings to date, so it shows no as-of chip.
const emptyStocks = computed(() => {
  const f = w.value.figures as { listings?: unknown[] } | undefined;
  return w.value.kind === 'stocks' && f?.listings?.length === 0;
});
const hasFigures = computed(() => w.value.figures !== undefined);
// Countdown and World clock work from the user's own list, Prayer times are worked out here, and
// Top headlines reads its stories itself and says when they are old: none has a "last reading"
// for the frame to speak of.
const noReading = computed(() =>
  ['countdown', 'world_clock', 'headlines', 'prayer_times'].includes(w.value.kind),
);
// Nor do sunrise and sunset times go out of date: none of these has an as-of chip or stale note.
const timeless = computed(() => w.value.kind === 'sunrise' || noReading.value);
// A stale reading with no specific cause is said once, in the as-of chip (lamp and words).
const staleChip = computed(
  () =>
    !timeless.value && w.value.state === 'stale' && !(w.value.cause && CAUSE_COPY[w.value.cause]),
);
const banner = computed(() => {
  const { state, cause } = w.value;
  // In the banner, not the body: a phone's closed line would hide it.
  if (!known.value) return 'This widget is unavailable right now.';
  if (props.offline && hasFigures.value && !noReading.value)
    return "You're offline — showing the last reading";
  if (state === 'unavailable') return 'This widget is unavailable right now.';
  if (state === 'stale') return timeless.value || !cause ? null : (CAUSE_COPY[cause] ?? null);
  if (state === 'error' && hasFigures.value) {
    return (cause && CAUSE_COPY[cause]) || 'Something went wrong. Showing the last reading.';
  }
  // A ready reading can still carry a cause (stocks: some listings failed to refresh).
  if (state === 'ready' && hasFigures.value && cause) return CAUSE_COPY[cause] ?? null;
  return null;
});
// state 'empty' with no figures is a reading that has not arrived yet: show the skeleton.
// Spend pace and fixed costs have no external source: 'empty' there means nothing to show, not pending.
const body = computed<'figures' | 'loading' | 'error' | 'nothing'>(() => {
  if (hasFigures.value) return 'figures';
  const { state, kind } = w.value;
  if (state === 'empty' && (kind === 'spend_pace' || kind === 'fixed_costs')) return 'nothing';
  return state === 'error' ? 'error' : 'loading';
});
</script>

<template>
  <article
    ref="root"
    class="desk-widget-frame surface surface-lift"
    :class="{
      'desk-widget-frame--compact': compact,
      'desk-widget-frame--stocks': w.kind === 'stocks',
      'desk-widget-frame--wide': w.kind === 'headlines',
    }"
    data-testid="widget-frame"
    :data-state="w.state"
    :data-widget-id="w.id"
    :data-dragging="dragging || undefined"
    :aria-label="frameTitle"
    data-sweep
  >
    <header class="desk-widget-head">
      <h3 class="desk-widget-title">
        <button
          v-if="compact && known"
          type="button"
          class="desk-widget-toggle"
          data-testid="widget-toggle"
          :aria-expanded="expanded"
          :aria-controls="bodyId"
          @click="expanded = !expanded"
        >
          <span class="desk-widget-titles">
            <span class="desk-widget-name" data-testid="widget-title">{{ frameTitle }}</span>
            <span
              v-if="subtitle && !summary?.includes(subtitle)"
              class="desk-widget-subtitle"
              data-testid="widget-subtitle"
              >{{ subtitle }}</span
            >
          </span>
          <span v-if="summary" class="desk-widget-summary">{{ summary }}</span>
        </button>
        <span v-else class="desk-widget-titles">
          <span class="desk-widget-name" data-testid="widget-title">{{ frameTitle }}</span>
          <span v-if="subtitle" class="desk-widget-subtitle" data-testid="widget-subtitle">{{
            subtitle
          }}</span>
        </span>
      </h3>
      <span
        v-if="known && asOf && !timeless && !emptyStocks && (!compact || expanded || staleChip)"
        class="desk-widget-asof"
        :data-stale="staleChip || undefined"
        ><span v-if="staleChip" class="desk-widget-lamp" aria-hidden="true"></span
        >{{ staleChip ? `${asOf} · last reading` : `as of ${asOf}` }}</span
      >
      <button
        v-if="starred !== undefined"
        type="button"
        class="desk-widget-star"
        data-testid="widget-star"
        aria-label="Show on Month"
        title="Show on Month"
        :aria-pressed="starred"
        @click="$emit('star', !starred)"
      >
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          :fill="starred ? 'currentColor' : 'none'"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z" />
        </svg>
      </button>
      <details ref="menu" class="desk-widget-menu" @keydown.esc="closeMenu(true)">
        <summary
          :aria-label="`${frameTitle} menu`"
          title="Menu — hold to move"
          data-testid="widget-grip"
          @pointerdown="onHandleDown"
          @pointermove="onHandleMove"
          @pointerup="onHandleUp"
          @pointercancel="onHandleUp"
          @click="onHandleClick"
          @contextmenu.prevent
        >
          &#8943;
        </summary>
        <div class="desk-widget-menu-items" @click.capture="onItemClick">
          <button type="button" :disabled="index === 0" @click="$emit('move', -1)">Move up</button>
          <button type="button" :disabled="index === (count ?? 0) - 1" @click="$emit('move', 1)">
            Move down
          </button>
          <button
            v-if="w.kind === 'weather'"
            type="button"
            :disabled="atLimit"
            @click="$emit('duplicate')"
          >
            Duplicate
          </button>
          <button type="button" @click="$emit('settings')">Settings</button>
          <button type="button" @click="$emit('remove')">Remove</button>
        </div>
      </details>
    </header>
    <p v-if="banner" class="desk-widget-banner" role="status">{{ banner }}</p>
    <div
      v-if="showBody"
      :id="bodyId"
      class="desk-widget-body"
      tabindex="0"
      role="region"
      :aria-label="`${frameTitle} figures`"
    >
      <slot v-if="body === 'figures'" />
      <p v-else-if="body === 'nothing'" class="desk-widget-nothing">
        {{ w.kind === 'spend_pace' ? 'No budget set.' : 'No fixed-cost categories yet.' }}
        <RouterLink to="/categories">{{
          w.kind === 'spend_pace'
            ? 'Set a budget in Categories'
            : 'Mark categories as fixed in Categories'
        }}</RouterLink>
      </p>
      <PanelFrame v-else-if="body === 'loading'" kind="loading" />
      <PanelFrame v-else kind="error" :code="w.cause ?? 'server_error'" />
    </div>
    <span class="surface-sweep" aria-hidden="true"><i /></span>
  </article>
</template>

<style scoped>
/* A raised flap with a fixed height: figures arriving never push the expenses below (FR-001). */
.desk-widget-frame {
  height: 12rem;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: calc(var(--panel-pad, var(--space-4)) - var(--space-1));
  font-family: var(--font-sans);
  color: var(--color-fg);
}
/* The menu is taller than the frame, so the frame must not clip (only the body does). Every frame
 * is its own stacking context (backdrop-filter), so the open one rises above later frames and
 * panels (z 1) but stays under the bars (9, 10) and dialogs (100). */
.desk-widget-frame:has(.desk-widget-menu[open]) {
  position: relative;
  z-index: 5;
}
/* Title and menu on one line; the as-of chip wraps to its own line under the title, so a 14rem
 * column never pushes the menu out of the frame. The menu button doubles as the drag handle. */
.desk-widget-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: var(--space-2);
}
.desk-widget-title {
  min-inline-size: 0;
}
/* Picked up: lifted on the accent ring while the menu button is held and dragged. */
.desk-widget-frame[data-dragging] {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
  cursor: grabbing;
}
.desk-widget-title {
  margin: 0;
  flex: 1;
  overflow-wrap: anywhere;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  font-weight: 600;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--color-fg-muted);
}
/* One line stays where the 1.75rem row centred it; two lines get air above "as of". */
.desk-widget-frame:not(.desk-widget-frame--compact) .desk-widget-title {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  box-sizing: border-box;
  min-block-size: 1.75rem;
  padding-block-end: calc(var(--space-1) * 1.5);
}
.desk-widget-name:not(:last-child) {
  margin-inline-end: var(--space-2);
}
/* A place that does not fit after the name drops to the next line whole. */
.desk-widget-subtitle {
  display: inline-block;
  font-weight: 400;
  letter-spacing: normal;
  text-transform: none;
}
/* Stocks: the tiles set the height, so the frame is as tall as its content and, from 1024 px, takes
 * the whole grid row (its figures arrive with the widget list, so it settles in one paint). */
.desk-widget-frame--stocks {
  height: auto;
}
@media (min-width: 1024px) {
  .desk-widget-frame--stocks {
    grid-column: 1 / -1;
  }
}
/* Top headlines: whole headlines with the Guardian's credit beside them need two columns. */
@media (min-width: 768px) {
  .desk-widget-frame--wide {
    grid-column: span 2;
  }
}
/* Phones: the frame grows to its content; the page scrolls, never the widget. */
.desk-widget-frame--compact {
  height: auto;
}
.desk-widget-frame--compact .desk-widget-body {
  overflow: visible;
}
.desk-widget-toggle {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
  inline-size: 100%;
  min-block-size: var(--target-min);
  padding: 0;
  background: none;
  border: none;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  text-align: start;
  cursor: pointer;
}
.desk-widget-summary {
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  font-weight: 500;
  letter-spacing: normal;
  text-transform: none;
  font-variant-numeric: tabular-nums;
  color: var(--color-fg);
}
.desk-widget-asof[data-stale] {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--color-warn);
}
.desk-widget-lamp {
  inline-size: 0.5rem;
  block-size: 0.5rem;
  border-radius: 50%;
  background: currentColor;
}
.desk-widget-asof {
  order: 1;
  flex-basis: 100%;
  margin-block-start: calc(var(--space-1) * -1);
  white-space: nowrap;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
/* Show on Month: outline when off, filled when on. Same reach into the padding as the menu. */
.desk-widget-star {
  display: flex;
  align-items: center;
  justify-content: center;
  min-block-size: var(--target-min);
  min-inline-size: var(--target-min);
  margin-block: calc(var(--space-2) * -1);
  padding: 0;
  background: none;
  border: none;
  border-radius: var(--radius-pill);
  cursor: pointer;
  color: var(--color-fg-muted);
}
.desk-widget-star[aria-pressed='true'] {
  color: var(--color-fg);
}
/* The 44px button reaches into the frame's top-right padding: same hit area, shorter header. */
.desk-widget-menu {
  position: relative;
  margin: calc(var(--space-2) * -1) calc(var(--space-2) * -1) calc(var(--space-2) * -1) 0;
}
.desk-widget-menu summary {
  display: flex;
  align-items: center;
  justify-content: center;
  min-block-size: var(--target-min);
  min-inline-size: var(--target-min);
  border-radius: var(--radius-pill);
  cursor: grab;
  list-style: none;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  color: var(--color-fg-muted);
}
.desk-widget-star:hover,
.desk-widget-menu summary:hover,
.desk-widget-menu[open] summary {
  background: color-mix(in srgb, var(--color-fg) 8%, transparent);
  color: var(--color-fg);
}
.desk-widget-star:focus-visible,
.desk-widget-menu summary:focus-visible,
.desk-widget-toggle:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.desk-widget-menu summary::-webkit-details-marker {
  display: none;
}
.desk-widget-menu-items {
  position: absolute;
  right: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  background: var(--color-surface-raised);
  box-shadow: var(--shadow-overlay);
  border-radius: var(--radius-field);
}
/* Room to scroll the last widget's open menu clear of the floating bottom bar (App.vue's inset):
 * the menu hangs below the page's own padding. */
@media (max-width: 1023px) {
  .desk-widget-menu-items::after {
    content: '';
    position: absolute;
    inset-block-start: 100%;
    inline-size: 1px;
    block-size: calc(var(--space-24) + env(safe-area-inset-bottom));
    pointer-events: none;
  }
}
.desk-widget-menu-items button {
  background: none;
  border: none;
  color: var(--color-fg);
  font: inherit;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  text-align: left;
  white-space: nowrap;
  min-block-size: var(--target-min);
  padding: var(--space-2) var(--space-4);
  cursor: pointer;
}
.desk-widget-menu-items button:disabled {
  color: var(--color-fg-muted);
  cursor: default;
}
/* Stale or failed with a last reading: amber, always in words. */
.desk-widget-banner {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  font-weight: 600;
  color: var(--color-warn);
}
.desk-widget-nothing {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-widget-body {
  flex: 1;
  min-height: 0;
  /* The frame keeps its fixed height (FR-001); figures that do not fit scroll instead of being cut off. */
  overflow-y: auto;
  scrollbar-width: thin;
}
.desk-widget-body:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
  border-radius: var(--radius-field);
}
</style>
