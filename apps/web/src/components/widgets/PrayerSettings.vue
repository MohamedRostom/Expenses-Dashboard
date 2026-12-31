<script setup lang="ts">
/** Every Prayer times option, beside today's times so each change shows at once. A save replaces
 * the whole `settings` object, so all four keys are sent, one request at a time, newest last. */
import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue';
import { PanelFrame, useToast } from '@desk/ui';
import { PRAYER_OFFSET_MAX, prayerSettings, type PrayerSettings } from '@desk/core';
import type { WidgetPatchT, WidgetT } from '@desk/contracts';
import PlaceSettings from './PlaceSettings.vue';
import { timeIn, timesOn, type PrayerKey } from './prayer-times.js';
import { clockIn } from './widget-time.js';
import { toPanelErrorKind, type PanelErrorKind } from '../../utils/errors.js';
import { onEachMinute } from '../../utils/minute-tick.js';

const props = defineProps<{ widget: WidgetT; patch: (body: WidgetPatchT) => Promise<unknown> }>();

/** Quick presses of the minute buttons are sent together. */
const DEBOUNCE_MS = 400;
const toast = useToast();
const uid = useId();

const METHODS = [
  ['muslim_world_league', 'Muslim World League', 'Fajr at 18°, Isha at 17° below the horizon.'],
  ['moonsighting_committee', 'Moonsighting Committee', 'Fajr and Isha follow the season.'],
] as const;
const ASRS = [
  ['standard', 'Standard', 'Shafi’i, Maliki and Hanbali.'],
  ['hanafi', 'Hanafi', 'Later in the afternoon.'],
] as const;
const SHORT_NIGHTS = [
  ['twilight_angle', 'By twilight angle', ''],
  ['seventh_of_the_night', 'A seventh of the night', ''],
  ['middle_of_the_night', 'Middle of the night', ''],
] as const;
const groups = computed(() => [
  { key: 'method' as const, legend: 'Calculation method', options: METHODS, hint: '' },
  { key: 'asr' as const, legend: 'Asr', options: ASRS, hint: '' },
  // The Committee has its own rule for short nights.
  ...(local.value.method === 'muslim_world_league'
    ? [
        {
          key: 'shortNights' as const,
          legend: 'Short nights',
          options: SHORT_NIGHTS,
          hint: 'Sets Fajr and Isha where summer nights never get fully dark.',
        },
      ]
    : []),
]);

const local = shallowRef(prayerSettings(props.widget.settings));
/** What the server last confirmed; a failed save goes back to it. */
let saved = local.value;
let dirty = false;
let saving = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const error = ref<PanelErrorKind | null>(null);
const announcement = ref('');

// The place and the options are saved by different controls: answered out of order, an older
// answer would put old settings on screen. One request at a time; idle, it goes out at once.
let queued = 0;
let tail: Promise<unknown> = Promise.resolve();
function save(body: WidgetPatchT): Promise<unknown> {
  const run = queued ? tail.then(() => props.patch(body)) : Promise.resolve(props.patch(body));
  queued++;
  tail = run.catch(() => {}).finally(() => queued--);
  return run;
}

async function flush() {
  clearTimeout(timer);
  timer = undefined;
  if (saving) return;
  saving = true;
  // A press still waiting out its delay is left to its timer.
  while (dirty && !timer) {
    dirty = false;
    const sent = local.value;
    error.value = null;
    try {
      await save({ settings: sent });
      saved = sent;
    } catch (err) {
      if (!dirty) local.value = saved;
      error.value = toPanelErrorKind(err);
      // The panel below may be out of view, or gone with a closed sheet.
      toast.push("Couldn't save your prayer time settings.", 'critical');
    }
  }
  saving = false;
}

function change(next: PrayerSettings, wait = 0) {
  local.value = next;
  dirty = true;
  clearTimeout(timer);
  timer = undefined;
  if (wait) timer = setTimeout(() => void flush(), wait);
  else void flush();
}

// Saved elsewhere (the sheet and the tab, or another device): taken unless a change is on its way.
watch(
  () => JSON.stringify(prayerSettings(props.widget.settings)),
  () => {
    if (!saving && !dirty) local.value = saved = prayerSettings(props.widget.settings);
  },
);
// A tab left open over midnight moves to the new day.
const now = shallowRef(new Date());
const stopTick = onEachMinute(() => (now.value = new Date()));
onBeforeUnmount(() => {
  stopTick();
  if (timer) void flush();
});

const figures = computed(() =>
  props.widget.kind === 'prayer_times' ? props.widget.figures : null,
);
function todays(settings: PrayerSettings) {
  const f = figures.value && { ...figures.value, ...settings };
  if (!f) return null;
  try {
    const entries = timesOn(f, clockIn(f.placeTimeZone, now.value).slice(0, 10));
    return new Map(entries.map((e) => [e.key, e.at && timeIn(f.placeTimeZone, e.at)]));
  } catch {
    return null; // a zone this browser cannot read
  }
}
const times = computed(() => todays(local.value));

const LABELS: Record<PrayerKey, string> = {
  fajr: 'Fajr',
  sunrise: 'Sunrise',
  dhuhr: 'Dhuhr',
  asr: 'Asr',
  maghrib: 'Maghrib',
  isha: 'Isha',
};
type OffsetKey = keyof PrayerSettings['offsets'];
const rows = computed(() =>
  (Object.keys(LABELS) as PrayerKey[]).map((key) => ({
    key,
    label: LABELS[key],
    offset: key === 'sunrise' ? null : local.value.offsets[key],
  })),
);
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const inWords = (n: number) =>
  n === 0
    ? 'no adjustment'
    : `${Math.abs(n)} ${Math.abs(n) === 1 ? 'minute' : 'minutes'} ${n > 0 ? 'later' : 'earlier'}`;
const atLimit = (n: number, step: number) => Math.abs(n + step) > PRAYER_OFFSET_MAX;

function nudge(key: OffsetKey, step: number) {
  const n = local.value.offsets[key];
  if (atLimit(n, step)) return;
  change({ ...local.value, offsets: { ...local.value.offsets, [key]: n + step } }, DEBOUNCE_MS);
  const time = times.value?.get(key);
  announcement.value = `${LABELS[key]}${time ? ` ${time}` : ''}, ${inWords(n + step)}`;
}
</script>

<template>
  <div class="desk-prayer-settings">
    <div class="desk-prayer-columns">
      <div class="desk-prayer-options">
        <PlaceSettings :widget="widget" :patch="save" />
        <fieldset v-for="g in groups" :key="g.key">
          <legend>{{ g.legend }}</legend>
          <p v-if="g.hint" :id="`${uid}-${g.key}-hint`" class="desk-prayer-hint">{{ g.hint }}</p>
          <label v-for="[value, name, hint] in g.options" :key="value">
            <input
              type="radio"
              :name="`${uid}-${g.key}`"
              :value="value"
              :checked="local[g.key] === value"
              :aria-describedby="g.hint ? `${uid}-${g.key}-hint` : undefined"
              @change="change({ ...local, [g.key]: value })"
            />
            <span>
              {{ name }}
              <span v-if="hint" class="desk-prayer-hint">{{ hint }}</span>
            </span>
          </label>
        </fieldset>
      </div>
      <div class="desk-prayer-today">
        <h3>Today’s times</h3>
        <ul>
          <li v-for="r in rows" :key="r.key" :data-prayer="r.key">
            <span>{{ r.label }}</span>
            <span class="desk-prayer-time">
              <template v-if="times">
                <template v-if="times.get(r.key)">{{ times.get(r.key) }}</template>
                <template v-else
                  ><span aria-hidden="true">–</span
                  ><span class="desk-prayer-sr">not available</span></template
                >
              </template>
            </span>
            <span class="desk-prayer-stepper">
              <template v-if="r.offset !== null">
                <button
                  type="button"
                  :aria-label="`${r.label}: 1 minute earlier`"
                  :aria-disabled="atLimit(r.offset, -1)"
                  @click="nudge(r.key as OffsetKey, -1)"
                >
                  <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
                    <path d="M4 10h12" />
                  </svg>
                </button>
                <span class="desk-prayer-offset">{{ signed(r.offset) }} min</span>
                <button
                  type="button"
                  :aria-label="`${r.label}: 1 minute later`"
                  :aria-disabled="atLimit(r.offset, 1)"
                  @click="nudge(r.key as OffsetKey, 1)"
                >
                  <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
                    <path d="M4 10h12M10 4v12" />
                  </svg>
                </button>
              </template>
            </span>
          </li>
        </ul>
        <p class="desk-prayer-sr" aria-live="polite">{{ announcement }}</p>
      </div>
    </div>
    <PanelFrame
      v-if="error"
      kind="error"
      :code="error"
      title="Couldn't save your prayer time settings"
      :description="
        error === 'offline' ? 'You\'re offline. Your last saved settings are back.' : undefined
      "
    />
  </div>
</template>

<style scoped>
.desk-prayer-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4) var(--space-10);
  align-items: start;
}
@container (min-width: 40rem) {
  .desk-prayer-columns {
    grid-template-columns: minmax(0, 1fr) minmax(0, 24rem);
  }
}
.desk-prayer-options,
.desk-prayer-today {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-inline-size: 0;
}
.desk-prayer-today {
  gap: var(--space-2);
}
fieldset {
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
legend,
h3 {
  margin: 0;
  padding: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  font-weight: 600;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--color-fg-muted);
}
label {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-block-size: var(--target-min);
  padding-block: var(--space-1);
  cursor: pointer;
}
input {
  flex: none;
  inline-size: var(--space-6);
  block-size: var(--space-6);
  margin: 0;
  accent-color: var(--color-accent);
}
.desk-prayer-hint {
  display: block;
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  color: var(--color-fg-muted);
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: var(--space-2);
  min-block-size: var(--target-min);
  padding-block: var(--space-1);
  border-block-end: 1px solid var(--color-border);
}
li:last-child {
  border-block-end: 0;
}
.desk-prayer-time,
.desk-prayer-offset {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.desk-prayer-offset {
  flex: 1;
  text-align: center;
  font-size: var(--text-sm);
}
/* One width, so the times line up down the list, Sunrise included. */
.desk-prayer-stepper {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  inline-size: calc(2 * var(--target-min) + 4.5rem);
}
svg {
  display: block;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
}
button {
  flex: none;
  display: grid;
  place-items: center;
  padding: 0;
  inline-size: var(--target-min);
  block-size: var(--target-min);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: none;
  color: var(--color-fg);
  cursor: pointer;
}
button[aria-disabled='true'] {
  color: var(--color-fg-muted);
  border-style: dashed;
  cursor: default;
}
button:focus-visible,
input:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.desk-prayer-sr {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  margin: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
