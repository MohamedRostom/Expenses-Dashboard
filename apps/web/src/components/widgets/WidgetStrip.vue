<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  h,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { Button, useToast, PanelFrame } from '@desk/ui';
import type { WidgetCreateT, WidgetPageT, WidgetT, WidgetTypeT } from '@desk/contracts';
import { ApiError } from '../../api/client.js';
import { useWidgetsStore } from '../../stores/widgets.js';
import { useFlagsStore } from '../../stores/flags.js';
import CurrencyWidget from './CurrencyWidget.vue';
import WeatherWidget from './WeatherWidget.vue';
import SunriseWidget from './SunriseWidget.vue';
import SpendPaceWidget from './SpendPaceWidget.vue';
import FixedCostsWidget from './FixedCostsWidget.vue';
import StocksWidget from './StocksWidget.vue';
import RainUvWidget from './RainUvWidget.vue';
import CountdownWidget from './CountdownWidget.vue';
import WorldClockWidget from './WorldClockWidget.vue';
import AirQualityWidget from './AirQualityWidget.vue';
import HeadlinesWidget from './HeadlinesWidget.vue';
import { onEachMinute } from '../../utils/minute-tick.js';
import { toPanelErrorKind, type PanelErrorKind } from '../../utils/errors.js';
import { AIR_ATTRIBUTION, WEATHER_ATTRIBUTION } from '@desk/contracts';
import { useSessionStore } from '../../stores/session.js';
import { clockIn, kindLabel, summary } from './widget-summary.js';
import type { prayerSummary } from './prayer-times.js';
import { heldByToast } from '../../utils/toast-focus.js';
import ConfirmDialog from '../ConfirmDialog.vue';
import WidgetFrame from './WidgetFrame.vue';
import AddWidgetSheet from './AddWidgetSheet.vue';
import WidgetSettingsSheet from './WidgetSettingsSheet.vue';

// Its calculation library is fetched only by people who have the widget.
const PrayerTimesWidget = defineAsyncComponent({
  loader: () => import('./PrayerTimesWidget.vue'),
  loadingComponent: () => h(PanelFrame, { kind: 'loading' }),
  errorComponent: () => h(PanelFrame, { kind: 'error', code: 'server_error' }),
  delay: 200,
});

const props = defineProps<{ page: WidgetPageT }>();
const store = useWidgetsStore();
// In setup, not onMounted: the first render never shows the other page's list.
store.open(props.page);
const toast = useToast();
const flags = useFlagsStore();
// Without Today there is nowhere else a widget could be: no stars, and Month's Remove deletes.
const starsOn = computed(() => flags.isOn('panels.today'));
const catalogue = ref<WidgetTypeT[]>([]);
const typesError = ref<PanelErrorKind | null>(null);
const adding = ref(false);
const settingsId = ref<string | null>(null);
const loaded = ref(false);
const session = useSessionStore();

// Phones: each widget is one tappable summary line (the page scrolls, never a widget).
const phone = typeof matchMedia === 'function' ? matchMedia('(max-width: 767px)') : null;
const compact = ref(phone?.matches ?? false);
const onPhone = (e: MediaQueryListEvent) => (compact.value = e.matches);
// Sun times, days left and city clocks are relative to now: the strip ticks on each minute.
const now = ref(new Date());
let stopTick: (() => void) | undefined;
type Placed = { figures?: { place?: string; placeTimeZone?: string } };
const placeOf = (w: unknown) => (w as Placed).figures?.place;
const zoneOf = (w: unknown) =>
  (w as Placed).figures?.placeTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
// An unreadable zone must cost one widget its times, never the whole strip its render.
const wall = (w: unknown) => {
  try {
    return clockIn(zoneOf(w), now.value);
  } catch {
    return '';
  }
};
// The Open-Meteo credit (CC-BY) is said once for the strip, not inside every widget.
// Likewise "Data by EODHD" once, when a stocks widget has figures.
const credit = computed(() => {
  const parts = [
    store.widgets.some((w) => ['weather', 'sunrise', 'rain_uv'].includes(w.kind) && w.figures)
      ? WEATHER_ATTRIBUTION
      : null,
    store.widgets.some((w) => w.kind === 'air_quality' && w.figures) ? AIR_ATTRIBUTION : null,
    store.widgets.some((w) => w.kind === 'stocks' && w.figures) ? 'Data by EODHD' : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
});

// The phone line of a prayer widget comes from the same lazy code.
const prayerLine = shallowRef<typeof prayerSummary | null>(null);
watch(
  () => store.widgets.some((w) => w.kind === 'prayer_times'),
  async (has) => {
    if (!has || prayerLine.value) return;
    try {
      prayerLine.value = (await import('./prayer-times.js')).prayerSummary;
    } catch {
      // No line; the widget's own load says what failed.
    }
  },
  { immediate: true },
);
const summaryOf = (w: WidgetT) => {
  if (w.kind !== 'prayer_times') return summary(w, store.temperatureUnit, wall(w), now.value);
  return w.figures ? (prayerLine.value?.(w.figures, now.value) ?? null) : null;
};

const dragOrder = ref<string[] | null>(null);
const announcement = ref('');
const online = ref(0); // bumped on online/offline events: navigator.onLine is not reactive
const bump = () => online.value++;
const offline = computed(() => (online.value, store.isOffline()));
const shown = computed(() => {
  const order = dragOrder.value;
  if (!order) return store.widgets;
  return order.flatMap((id) => store.widgets.find((w) => w.id === id) ?? []);
});

const atLimit = computed(() => store.widgets.length >= store.limit);
const settingsWidget = computed(() => store.widgets.find((w) => w.id === settingsId.value) ?? null);

// Refresh button: the server re-fetches the sources, then the strip reloads. Figures also refresh
// on their own: the strip polls every five minutes and the server refreshes rates hourly.
const refreshing = ref(false);
async function refresh() {
  refreshing.value = true;
  try {
    await store.refreshNow();
  } catch {
    // store.error carries the failure; the strip shows it.
  } finally {
    refreshing.value = false;
  }
}

onMounted(async () => {
  stopTick = onEachMinute(() => (now.value = new Date()));
  // The catalogue is independent of the widget list; fetch both at once.
  // The month view may have started both requests already (store.warm()); reuse them.
  const warm = store.takeWarm(props.page);
  const types = (warm?.types ?? store.types()).catch((err) => {
    typesError.value = toPanelErrorKind(err);
    return [];
  });
  try {
    await (warm?.load ?? store.load());
  } catch {
    // store.error carries the kind of failure; a failed strip stays quiet, the month view is intact.
  }
  // Left meanwhile: onUnmounted has run, so nothing started here would ever be stopped.
  if (unmounted) return;
  loaded.value = true;
  window.addEventListener('online', bump);
  window.addEventListener('offline', bump);
  store.start();
  phone?.addEventListener('change', onPhone);
  catalogue.value = await types;
});
let unmounted = false;
onUnmounted(() => {
  unmounted = true;
  window.removeEventListener('online', bump);
  window.removeEventListener('offline', bump);
  store.stop();
  phone?.removeEventListener('change', onPhone);
  stopTick?.();
});

function message(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

async function onAdd(body: WidgetCreateT) {
  const widget = await store.add(body); // rejections surface inside the sheet
  await closeSheet(widget.id);
}

async function showOnMonth(id: string) {
  const kind = store.hidden.find((h) => h.id === id)?.kind;
  announcement.value = '';
  await store.showHidden(id);
  if (kind) announcement.value = `${kindLabel(kind)} shown on Month`;
  await closeSheet(id);
}

/** At the cap the Add button that opened the sheet is disabled and cannot take focus back. */
async function closeSheet(id: string) {
  adding.value = false;
  if (atLimit.value) await focusAt(indexOf(id));
}

// `removing` keeps its value after close so the title does not blank while the dialog fades out.
const removing = ref<{ id: string; name: string } | null>(null);
const removeOpen = ref(false);
// Only the first letter: "Rain and UV" keeps its capitals.
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
function askRemove(id: string, name: string) {
  if (props.page === 'month' && starsOn.value) return void removeFromMonth(id);
  removing.value = { id, name };
  removeOpen.value = true;
}
async function confirmRemove() {
  removeOpen.value = false;
  const target = removing.value;
  if (!target) return;
  const index = indexOf(target.id);
  const gone = store.remove(target.id);
  // The dialog handed focus back to a menu button that has now left the grid.
  const parked = focusAt(index);
  try {
    await gone;
  } catch (err) {
    toast.push(message(err, 'Failed to remove widget.'), 'critical');
    await followBack(target.id, parked);
  }
}

const root = ref<HTMLElement | null>(null);
const indexOf = (id: string) => store.widgets.findIndex((w) => w.id === id);

/** Focus the menu of the widget at `index`, else the one before it, else the Add button. */
async function focusAt(index: number) {
  await nextTick();
  if (unmounted) return null;
  // A removed widget is still in the grid while it leaves (inert): it never takes focus.
  const grips =
    root.value?.querySelectorAll<HTMLElement>(
      '.desk-widget-frame:not([inert]) [data-testid="widget-grip"]',
    ) ?? [];
  const target =
    grips[index] ??
    grips[index - 1] ??
    root.value?.querySelector<HTMLElement>('[data-testid="add-widget"]');
  target?.focus();
  return target;
}

/** Focus is nowhere, or still where the strip put it: the user has not moved on. */
const adrift = (at?: Element | null) =>
  document.activeElement === document.body || document.activeElement === at;

/** The control that opened the settings may have gone meanwhile ("Add a date"): without it focus
 * stays in the closing dialog and is lost with it. */
async function closeSettings() {
  const id = settingsId.value!;
  const inside = document.activeElement;
  settingsId.value = null;
  await nextTick();
  if (adrift(inside)) await focusAt(indexOf(id));
}

/** A failed Remove brings the widget back, and focus follows it. */
async function followBack(id: string, parked: ReturnType<typeof focusAt>) {
  if (adrift(await parked)) await focusAt(indexOf(id));
}

// The frame's `remove` carries no event: a click with detail 0 came from the keyboard.
let byKeyboard = false;
const noteActivation = (e: MouseEvent) => (byKeyboard = e.detail === 0);

/** Month's Remove only takes the star off, so it asks nothing and offers Undo instead. */
async function removeFromMonth(id: string) {
  const keyboard = byKeyboard;
  const index = indexOf(id);
  const kind = store.widgets[index]!.kind;
  // Cleared, so that the same "shown on Month" is heard again after an Undo.
  announcement.value = '';
  const pending = store.unstar(id);
  const parked = focusAt(index);
  let undo: () => Promise<void>;
  try {
    undo = await pending;
  } catch (err) {
    toast.push(message(err, 'Failed to remove widget.'), 'critical');
    await followBack(id, parked);
    return;
  }
  const at = await parked;
  const toastId: number = toast.push(
    'Removed from Month. It is still on Today.',
    'info',
    undefined,
    () => void undoRemove(undo, index, kind, toastId),
    (undone) => {
      if (!undone && !unmounted && heldByToast(toastId)) void focusAt(index);
    },
  );
  if (!keyboard || unmounted) return;
  // The toast is at the end of the tab order and closes on a timer, which the focus pauses.
  await nextTick();
  if (adrift(at)) document.querySelector<HTMLElement>(`[data-toast-undo="${toastId}"]`)?.focus();
}

async function undoRemove(undo: () => Promise<void>, index: number, kind: string, toastId: number) {
  const held = heldByToast(toastId);
  try {
    await undo();
    announcement.value = `${kindLabel(kind)} shown on Month`;
  } catch (err) {
    // The star may be back already (only the re-read or reorder failed): claim nothing more.
    toast.push(message(err, 'Could not undo.'), 'critical');
  }
  if (!unmounted && (adrift() || held?.())) await focusAt(index);
}

// A second click while the first is saving is ignored: answers can arrive out of order. The star
// is not disabled, which would drop focus.
const starring = new Set<string>();

async function onStar(id: string, kind: string, on: boolean) {
  if (starring.has(id)) return;
  starring.add(id);
  announcement.value = ''; // Two Weathers read the same: empty first, so both are heard.
  try {
    await store.star(id, on);
    announcement.value = `${kindLabel(kind)} ${on ? 'shown on' : 'removed from'} Month`;
  } catch (err) {
    toast.push(
      err instanceof ApiError && err.code === 'month_full'
        ? 'Month is full (8 of 8). Unstar one first.'
        : message(err, 'Failed to update the widget.'),
      'critical',
    );
  } finally {
    starring.delete(id);
  }
}

async function save(ids: string[]) {
  try {
    await store.reorder(ids);
    return true;
  } catch (err) {
    toast.push(message(err, 'Failed to save the new order.'), 'critical');
    return false;
  }
}

async function onMove(id: string, dir: -1 | 1) {
  const ids = store.widgets.map((w) => w.id);
  const from = ids.indexOf(id);
  const to = from + dir;
  if (from < 0 || to < 0 || to >= ids.length) return;
  ids.splice(to, 0, ids.splice(from, 1)[0]!);
  const w = store.widgets[from]!;
  // Reordering can take the focused frame out of the page for a moment, which drops focus.
  const held = document.activeElement as HTMLElement | null;
  const keepFocus = async () => {
    await nextTick();
    if (!unmounted && document.activeElement === document.body) held?.focus();
  };
  const saving = save(ids);
  await keepFocus();
  const saved = await saving;
  await keepFocus();
  if (saved)
    announcement.value = `${kindLabel(w.kind)} moved to position ${to + 1} of ${ids.length}`;
}

async function onDuplicate(id: string) {
  try {
    await store.duplicate(id);
  } catch (err) {
    toast.push(message(err, 'Failed to duplicate widget.'), 'critical');
  }
}

/** A removed widget holds its place and size while it fades, and the others glide into it. */
function beforeLeave(node: Element) {
  const el = node as HTMLElement;
  el.setAttribute('inert', '');
  el.style.width = `${el.offsetWidth}px`;
  el.style.height = `${el.offsetHeight}px`;
  el.style.left = `${el.offsetLeft}px`;
  el.style.top = `${el.offsetTop}px`;
}

// Pointer drag, no library: the grip captures the pointer; frames are hit-tested by their offsets,
// which ignore the glide's transform (a frame still on its way does not swap straight back).
const dragging = ref<string | null>(null);
const grid = ref<{ $el: HTMLElement } | null>(null);

function onDragStart(id: string) {
  dragging.value = id;
  dragOrder.value = store.widgets.map((w) => w.id);
}

function onDragMove(e: PointerEvent) {
  const order = dragOrder.value;
  if (!dragging.value || !order) return;
  const el = grid.value?.$el;
  if (!el) return;
  const origin = el.getBoundingClientRect();
  const x = e.clientX - origin.left;
  const y = e.clientY - origin.top;
  const frames = [...el.querySelectorAll<HTMLElement>('[data-widget-id]:not([inert])')];
  const over = frames.find(
    (f) =>
      x >= f.offsetLeft &&
      x <= f.offsetLeft + f.offsetWidth &&
      y >= f.offsetTop &&
      y <= f.offsetTop + f.offsetHeight,
  )?.dataset.widgetId;
  if (!over || over === dragging.value) return;
  const next = order.filter((id) => id !== dragging.value);
  next.splice(order.indexOf(over), 0, dragging.value);
  dragOrder.value = next;
}

async function onDragEnd() {
  const order = dragOrder.value;
  dragging.value = null;
  if (!order) return;
  const changed = order.some((id, i) => id !== store.widgets[i]?.id);
  if (changed) await save(order);
  dragOrder.value = null;
}
</script>

<template>
  <section ref="root" class="desk-widget-strip" aria-label="Widgets" data-testid="widget-strip">
    <div class="desk-widget-strip-head">
      <Button
        data-testid="add-widget"
        :variant="store.widgets.length === 0 ? 'ghost' : 'secondary'"
        :disabled="atLimit"
        @click="adding = true"
      >
        Add widget<template v-if="page === 'month' || atLimit">
          ({{ store.widgets.length }} of {{ store.limit }})</template
        >
      </Button>
      <p
        v-if="page === 'today' && loaded && !store.error && store.widgets.length === 0"
        class="desk-widget-none"
      >
        No widgets yet.
      </p>
      <Button
        v-if="store.widgets.length > 0"
        data-testid="refresh-widgets"
        class="desk-widget-refresh"
        variant="ghost"
        aria-label="Refresh widgets"
        title="Refresh widgets"
        :disabled="refreshing"
        :aria-busy="refreshing || undefined"
        @click="refresh"
        ><span aria-hidden="true">&#8635;</span></Button
      >
    </div>

    <PanelFrame
      v-if="store.error && store.widgets.length === 0"
      kind="error"
      :code="offline ? 'offline' : store.error"
    />

    <TransitionGroup
      v-else-if="store.widgets.length > 0"
      ref="grid"
      tag="div"
      name="desk-list"
      class="desk-widget-grid"
      @before-leave="beforeLeave"
      @click.capture="noteActivation"
    >
      <WidgetFrame
        v-for="(w, i) in shown"
        :key="w.id"
        :widget="w"
        :index="i"
        :count="shown.length"
        :at-limit="atLimit"
        :offline="offline"
        :subtitle="placeOf(w)"
        :compact="compact"
        :summary="summaryOf(w)"
        :starred="page === 'today' && starsOn ? w.starred : undefined"
        @star="onStar(w.id, w.kind, $event)"
        @move="onMove(w.id, $event)"
        @duplicate="onDuplicate(w.id)"
        @drag-start="onDragStart(w.id)"
        @drag-move="onDragMove"
        @drag-end="onDragEnd"
        @settings="settingsId = w.id"
        @remove="askRemove(w.id, kindLabel(w.kind))"
      >
        <!-- WidgetFrame shows the skeleton/error when figures are absent. -->
        <CurrencyWidget
          v-if="w.kind === 'currency' && w.figures"
          :rows="w.figures.rows"
          :default-code="session.user?.defaultCurrency"
        />
        <WeatherWidget
          v-else-if="w.kind === 'weather' && w.figures"
          :figures="w.figures"
          :unit="store.temperatureUnit"
        />
        <SunriseWidget
          v-else-if="w.kind === 'sunrise' && w.figures"
          :figures="w.figures"
          :now="wall(w)"
        />
        <SpendPaceWidget v-else-if="w.kind === 'spend_pace' && w.figures" :figures="w.figures" />
        <FixedCostsWidget v-else-if="w.kind === 'fixed_costs' && w.figures" :figures="w.figures" />
        <StocksWidget v-else-if="w.kind === 'stocks' && w.figures" :figures="w.figures" />
        <RainUvWidget v-else-if="w.kind === 'rain_uv' && w.figures" :figures="w.figures" />
        <CountdownWidget
          v-else-if="w.kind === 'countdown' && w.figures"
          :figures="w.figures"
          :now="now"
          @settings="settingsId = w.id"
        />
        <WorldClockWidget
          v-else-if="w.kind === 'world_clock' && w.figures"
          :figures="w.figures"
          :now="now"
        />
        <AirQualityWidget v-else-if="w.kind === 'air_quality' && w.figures" :figures="w.figures" />
        <HeadlinesWidget
          v-else-if="w.kind === 'headlines' && w.figures"
          :now="now"
          :offline="offline"
        />
        <PrayerTimesWidget
          v-else-if="w.kind === 'prayer_times' && w.figures"
          :figures="w.figures"
          :now="now"
        />
      </WidgetFrame>
    </TransitionGroup>
    <!-- Without panels the strip is the whole Today page: it must not start blank. -->
    <PanelFrame v-else-if="page === 'today' && !loaded" kind="loading" />

    <p class="desk-sr-only" aria-live="polite" data-testid="widget-live">{{ announcement }}</p>

    <p v-if="credit || $slots.attribution" class="desk-widget-attribution">
      <slot name="attribution">{{ credit }}</slot>
    </p>

    <AddWidgetSheet
      :open="adding"
      :types="catalogue"
      :types-error="typesError"
      :has-weather="store.widgets.some((w) => w.kind === 'weather')"
      :owned-kinds="store.widgets.map((w) => w.kind)"
      :hidden="store.hidden"
      :add="onAdd"
      :show="showOnMonth"
      @close="adding = false"
    />
    <ConfirmDialog
      :open="removeOpen"
      :title="`Remove the ${lowerFirst(removing?.name ?? '')} widget?`"
      confirm-label="Remove"
      @confirm="confirmRemove"
      @cancel="removeOpen = false"
    >
      <p>You can add it again from Add widget.</p>
    </ConfirmDialog>
    <WidgetSettingsSheet
      :open="settingsId !== null"
      :widget="settingsWidget"
      @close="closeSettings"
    />
  </section>
</template>

<style scoped>
.desk-widget-strip {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.desk-widget-strip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
/* Beside Add widget, not pushed to the far edge. */
.desk-widget-none {
  margin: 0;
  margin-inline-end: auto;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  color: var(--color-fg-muted);
}
.desk-widget-refresh {
  inline-size: var(--target-min);
  min-inline-size: var(--target-min);
  padding-inline: 0;
  justify-content: center;
  font-size: var(--text-lg);
}
.desk-widget-grid {
  display: grid;
  /* auto-fit: the widgets share the whole row, resizing as one is added or removed. */
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: calc(var(--grid-gap, var(--space-4)) - var(--space-1));
  /* Frames are placed and hit-tested by their offsets from the grid. */
  position: relative;
}
/* Lists (DESIGN.md Motion): a widget drops in, a removed one fades where it stood, the rest glide. */
.desk-list-enter-active {
  transition:
    opacity var(--motion-base) var(--ease-standard),
    transform var(--motion-base) var(--ease-standard);
}
.desk-list-enter-from {
  opacity: 0;
  transform: translateY(-8px);
}
/* The child selector outranks [data-sweep], which is position: relative. */
.desk-widget-grid > .desk-list-leave-active {
  position: absolute;
  box-sizing: border-box;
  margin: 0;
  transition: opacity var(--motion-fast) var(--ease-exit);
}
.desk-list-leave-to {
  opacity: 0;
}
.desk-list-move {
  transition: transform var(--motion-base) var(--ease-standard);
}
.desk-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.desk-widget-attribution {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted-ground);
}
.desk-widget-attribution:empty {
  display: none;
}
</style>
