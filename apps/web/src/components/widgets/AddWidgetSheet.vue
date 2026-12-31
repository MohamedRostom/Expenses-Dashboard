<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Dialog, Button, EmptyState, PanelFrame } from '@desk/ui';
import type {
  HiddenWidgetT,
  PlaceCandidateT,
  WidgetCreateT,
  WidgetKindT,
  WidgetTypeT,
} from '@desk/contracts';
import { ApiError } from '../../api/client.js';
import { CURRENCY_CAP } from '@desk/core';
import CurrencyPicker from './CurrencyPicker.vue';
import PlacePicker from './PlacePicker.vue';
import CountdownForm, { type DateEntry } from './CountdownForm.vue';
import { cityName, kindLabel } from './widget-summary.js';
import type { PanelErrorKind } from '../../utils/errors.js';

const props = defineProps<{
  open: boolean;
  types: WidgetTypeT[];
  /** Set when the catalogue fetch failed: shown by code instead of the empty state. */
  typesError?: PanelErrorKind | null;
  /** True when the user has a weather widget: sunrise then borrows its place. */
  hasWeather: boolean;
  /** Kinds the user already has: all but weather are one per person. */
  ownedKinds: WidgetKindT[];
  /** Adds the widget; rejects with the server's error, shown here. */
  add: (body: WidgetCreateT) => Promise<void>;
  /** Month only: widgets the user has but Month does not show. */
  hidden: HiddenWidgetT[];
  /** Puts a hidden widget back on Month; rejects with the server's error, shown here. */
  show: (id: string) => Promise<void>;
}>();
const emit = defineEmits<{ close: [] }>();

const configuring = ref<WidgetKindT | null>(null);
const codes = ref<string[]>([]);
const error = ref('');

watch(
  () => props.open,
  () => {
    configuring.value = null;
    codes.value = [];
    error.value = '';
  },
);

async function submit(body: WidgetCreateT) {
  error.value = '';
  try {
    await props.add(body);
  } catch (err) {
    error.value =
      err instanceof ApiError
        ? err.code === 'kind_taken'
          ? 'You already have this widget.'
          : err.message
        : 'Failed to add widget.';
  }
}

async function showOnMonth(id: string) {
  error.value = '';
  try {
    await props.show(id);
    emit('close');
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Failed to add widget.';
  }
}

// The catalogue may have failed to load; a hidden widget still needs a name.
const nameOf = (kind: WidgetKindT) =>
  props.types.find((t) => t.kind === kind)?.name ?? kindLabel(kind);
const hiddenKind = (kind: WidgetKindT) => props.hidden.some((h) => h.kind === kind);

function choose(kind: WidgetKindT) {
  error.value = '';
  const borrowsPlace = props.hasWeather || hiddenKind('weather');
  const needsPlace =
    ['sunrise', 'prayer_times', 'rain_uv', 'air_quality'].includes(kind) && !borrowsPlace;
  // An empty list is refused, so the two list kinds ask for their first entry.
  const needsEntry = kind === 'countdown' || kind === 'world_clock';
  if (kind === 'currency' || kind === 'weather' || needsPlace || needsEntry) {
    configuring.value = kind;
  } else {
    void submit({ kind });
  }
}

function choosePlace(place: PlaceCandidateT) {
  const kind = configuring.value!;
  // A city is its name and time zone only: coordinates are never sent for it.
  const city = { name: cityName(place.name), timeZone: place.timeZone };
  void submit(kind === 'world_clock' ? { kind, settings: { cities: [city] } } : { kind, place });
}

const addDate = (entry: DateEntry) => submit({ kind: 'countdown', settings: { dates: [entry] } });

function toggle(code: string) {
  codes.value = codes.value.includes(code)
    ? codes.value.filter((c) => c !== code)
    : codes.value.length < CURRENCY_CAP
      ? [...codes.value, code]
      : codes.value;
}

// A static example per kind, so the catalogue shows what a widget looks like before adding it.
const PREVIEW: Record<WidgetKindT, string> = {
  currency: '£1 = €1.17  +0.2% today',
  weather: '14°  Light rain  H 16° L 9°',
  sunrise: 'Sunrise 06:58  Sunset 18:21',
  spend_pace: '62% of budget, 9 days left',
  fixed_costs: '3 fixed costs still to pay',
  stocks: 'AAPL $188.50 USD up +0.8 %',
  rain_uv: 'Rain 70% · UV 2 Low',
  countdown: 'Lisbon trip · 12 days',
  world_clock: 'Tokyo 22:24 · New York 08:24',
  air_quality: 'AQI 25 Fair',
  headlines: 'The newest from your topics',
  prayer_times: 'Asr 13:44 · in 1 h 5 min',
};

// Money first: the widgets about the user's own spending lead, then the outside-world ones.
// A kind missing here is one this build does not know, and is not offered.
const ORDER = [
  'spend_pace',
  'fixed_costs',
  'currency',
  'weather',
  'sunrise',
  'prayer_times',
  'stocks',
  'rain_uv',
  'countdown',
  'world_clock',
  'air_quality',
  'headlines',
];
const taken = (kind: WidgetKindT) => kind !== 'weather' && props.ownedKinds.includes(kind);
const offered = computed(() =>
  props.types
    // A hidden one-per-person widget is offered above, as itself.
    .filter((x) => x.enabled && ORDER.includes(x.kind))
    .filter((x) => x.kind === 'weather' || !hiddenKind(x.kind))
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)),
);
</script>

<template>
  <Dialog :open="open" title="Add widget" @close="$emit('close')">
    <div v-if="configuring">
      <CurrencyPicker v-if="configuring === 'currency'" :chosen="codes" @toggle="toggle" />
      <CountdownForm
        v-else-if="configuring === 'countdown'"
        submit-label="Add widget"
        primary
        :add="addDate"
      />
      <PlacePicker v-else :search-only="configuring === 'world_clock'" @select="choosePlace" />
      <div class="desk-add-widget-actions">
        <Button variant="secondary" @click="configuring = null">Back</Button>
        <Button
          v-if="configuring === 'currency'"
          :disabled="codes.length === 0"
          @click="submit({ kind: 'currency', settings: { currencies: codes } })"
        >
          Add widget
        </Button>
      </div>
    </div>
    <section v-if="!configuring && hidden.length" class="desk-add-widget-hidden">
      <h3 class="desk-add-widget-heading">Hidden from Month</h3>
      <ul class="desk-add-widget-list">
        <li v-for="h in hidden" :key="h.id" class="desk-add-widget-item">
          <div class="desk-add-widget-text">
            <p class="desk-add-widget-name">{{ nameOf(h.kind) }}</p>
            <p v-if="h.place" class="desk-add-widget-desc">{{ h.place }}</p>
          </div>
          <Button
            variant="secondary"
            :aria-label="`Show on Month: ${[nameOf(h.kind), h.place].filter(Boolean).join(', ')}`"
            @click="showOnMonth(h.id)"
          >
            Show on Month
          </Button>
        </li>
      </ul>
    </section>
    <template v-if="!configuring">
      <PanelFrame v-if="typesError" kind="error" :code="typesError" />
      <EmptyState
        v-else-if="!types.some((x) => x.enabled)"
        title="No widgets available yet"
        description="New widget types appear here as they are switched on."
      />
      <ul v-else-if="offered.length" class="desk-add-widget-list">
        <li v-for="t in offered" :key="t.kind" class="desk-add-widget-item" :data-kind="t.kind">
          <div class="desk-add-widget-text">
            <p class="desk-add-widget-name">{{ t.name }}</p>
            <p class="desk-add-widget-desc">{{ t.description }}</p>
            <p class="desk-add-widget-preview" aria-label="Example">{{ PREVIEW[t.kind] }}</p>
          </div>
          <p v-if="taken(t.kind)" class="desk-add-widget-taken" data-unavailable>
            Already on your dashboard
          </p>
          <Button v-else @click="choose(t.kind)">Add</Button>
        </li>
      </ul>
    </template>
    <p v-if="error" class="desk-add-widget-error" role="alert">{{ error }}</p>
  </Dialog>
</template>

<style scoped>
.desk-add-widget-hidden {
  margin-block-end: var(--space-6);
}
/* Stays in view wherever the sheet is scrolled: the button that failed may be at the top. */
.desk-add-widget-error {
  position: sticky;
  inset-block-end: 0;
  margin: 0;
  padding-block: var(--space-2);
  background: var(--color-surface-raised);
  /* Covers the dialog's own bottom padding, or rows would show below the message. */
  box-shadow: 0 var(--space-4) 0 var(--color-surface-raised);
}
.desk-add-widget-heading {
  margin: 0 0 var(--space-3);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  font-weight: 600;
  color: var(--color-fg-muted);
}
.desk-add-widget-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.desk-add-widget-actions {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-3);
}
.desk-add-widget-item {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-4);
}
.desk-add-widget-text {
  flex: 1 1 12rem;
}
/* Narrow enough that the button stays on its own row's line at 360, not under the next one. */
.desk-add-widget-hidden .desk-add-widget-text {
  flex-basis: 8rem;
}
.desk-add-widget-name {
  margin: 0;
  font-weight: 600;
}
.desk-add-widget-desc {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  color: var(--color-fg-muted);
}
.desk-add-widget-taken {
  margin: 0;
  flex: none;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  color: var(--color-fg-muted);
}
.desk-add-widget-preview {
  margin: var(--space-1) 0 0;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
</style>
