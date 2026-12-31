<script setup lang="ts">
/** Every widget the person has, one row each: what it shows now and where to change it. The list
 * itself is loaded by the Settings view; `listed` says it has arrived. */
import { computed, ref } from 'vue';
import { Button, PanelFrame, useToast } from '@desk/ui';
import type { TemperatureUnitT, WidgetT } from '@desk/contracts';
import { ApiError } from '../../api/client.js';
import { useWidgetsStore } from '../../stores/widgets.js';
import { useFlagsStore } from '../../stores/flags.js';
import WidgetSettingsSheet from './WidgetSettingsSheet.vue';
import { kindLabel } from './widget-summary.js';

defineProps<{ listed: boolean }>();
defineEmits<{ retry: [] }>();

const store = useWidgetsStore();
const flags = useFlagsStore();
const toast = useToast();

const categories = { to: '/settings/categories', label: 'Categories' };
/** Kinds this page knows: those with a link have their settings elsewhere, the rest a sheet. */
const KINDS: Partial<Record<string, { value?: string; to?: object | string; label?: string }>> = {
  weather: {},
  sunrise: {},
  rain_uv: {},
  air_quality: {},
  currency: {},
  countdown: {},
  world_clock: {},
  stocks: { value: 'Your company list', to: '/stocks', label: 'Stocks tab' },
  prayer_times: { to: { hash: '#sg-prayer' }, label: 'Prayer times tab' },
  spend_pace: { value: 'From your category budgets', ...categories },
  fixed_costs: { value: 'From your fixed categories', ...categories },
  headlines: { value: 'Your news topics', to: { hash: '#st-news' }, label: 'News topics' },
};

function listValue(w: WidgetT): string | undefined {
  const s = w.settings as {
    currencies?: string[];
    dates?: unknown[];
    cities?: { name: string }[];
  };
  if (w.kind === 'currency') return s.currencies?.join(', ');
  if (w.kind === 'countdown' && s.dates) {
    return `${s.dates.length} ${s.dates.length === 1 ? 'date' : 'dates'}`;
  }
  if (w.kind === 'world_clock') return s.cities?.map((c) => c.name).join(', ');
  return undefined;
}

const rows = computed(() =>
  store.widgets.map((w) => {
    const known = w.state === 'unavailable' ? undefined : KINDS[w.kind];
    // The frame's title: kindLabel says all but this one the same way.
    const name = w.kind === 'sunrise' ? 'Sunrise and sunset' : kindLabel(w.kind);
    const place = known && w.place?.name;
    return {
      id: w.id,
      name,
      place,
      value: known ? (known.value ?? listValue(w)) : 'Unavailable right now',
      to: known?.to,
      label: known?.label,
      change: known && !known.to ? `Change ${name}${place ? `, ${place}` : ''}` : undefined,
    };
  }),
);

/** A second press changes no hash, so the router would not scroll again. */
function showNews(to: object | string) {
  if (typeof to === 'object' && 'hash' in to && to.hash === '#st-news') {
    document.getElementById('st-news')?.scrollIntoView();
  }
}

const editingId = ref<string | null>(null);
const editing = computed(() => store.widgets.find((w) => w.id === editingId.value) ?? null);

async function changeUnit(unit: TemperatureUnitT) {
  try {
    await store.setTemperatureUnit(unit);
  } catch (err) {
    toast.push(err instanceof ApiError ? err.message : 'Something went wrong.', 'critical');
  }
}
</script>

<template>
  <div class="desk-widgets-settings">
    <ul v-if="rows.length">
      <li v-for="r in rows" :key="r.id" data-testid="widget-row">
        <span class="desk-widgets-text">
          <span class="desk-widgets-name" data-testid="widget-row-name">{{ r.name }}</span>
          <span v-if="r.place" class="desk-widgets-value" data-testid="widget-row-value">
            <span data-testid="widget-place">{{ r.place }}</span>
          </span>
          <span v-else-if="r.value" class="desk-widgets-value" data-testid="widget-row-value">{{
            r.value
          }}</span>
        </span>
        <Button v-if="r.change" variant="secondary" :aria-label="r.change" @click="editingId = r.id"
          >Change</Button
        >
        <RouterLink
          v-else-if="r.to"
          :to="r.to"
          class="desk-widgets-link"
          :aria-label="`${r.label} for ${r.name}`"
          @click="showNews(r.to)"
          >{{ r.label }}</RouterLink
        >
      </li>
    </ul>
    <PanelFrame v-else-if="store.error" kind="error" :code="store.error">
      <template #action>
        <Button variant="secondary" @click="$emit('retry')">Try again</Button>
      </template>
    </PanelFrame>
    <div v-else-if="!listed || store.loading" aria-busy="true">
      <p class="desk-widgets-sr">Loading widgets…</p>
      <PanelFrame kind="loading" />
    </div>
    <p v-else class="desk-widgets-value">
      You have no widgets yet.
      <RouterLink :to="flags.isOn('panels.today') ? '/today' : '/'" class="desk-widgets-link"
        >Add one {{ flags.isOn('panels.today') ? 'on Today' : 'on Month' }}</RouterLink
      >
    </p>

    <fieldset>
      <legend>Temperature unit</legend>
      <label v-for="u in ['C', 'F'] as const" :key="u">
        <input
          type="radio"
          name="settings-temperature-unit"
          :value="u"
          :checked="store.temperatureUnit === u"
          @change="changeUnit(u)"
        />
        <span class="desk-widgets-unit">°{{ u }}</span>
      </label>
    </fieldset>

    <WidgetSettingsSheet :open="editing !== null" :widget="editing" @close="editingId = null" />
  </div>
</template>

<style scoped>
.desk-widgets-settings {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding-block: var(--space-2);
  border-block-end: 1px solid var(--color-border);
}
.desk-widgets-text {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-block-size: var(--target-min); /* a row without an action is as tall as the rest */
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
/* Name over value on a phone; from a tablet up the values make a column of their own. */
@media (min-width: 768px) {
  .desk-widgets-text {
    flex-direction: row;
    justify-content: flex-start;
    align-items: center;
    gap: var(--space-3);
  }
  .desk-widgets-name {
    flex: none;
    min-inline-size: 12rem;
  }
}
.desk-widgets-name {
  font-weight: 600;
}
.desk-widgets-value {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  color: var(--color-fg-muted);
}
.desk-widgets-settings li :deep(button),
li > a {
  flex: none;
  min-block-size: var(--target-min);
}
.desk-widgets-link {
  display: inline-flex;
  align-items: center;
  min-block-size: var(--target-min);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-fg);
  text-underline-offset: 3px;
}
.desk-widgets-link:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
fieldset {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  margin: 0;
  padding: 0;
  border: 0;
}
legend {
  float: left;
  margin-inline-end: var(--space-2);
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  font-weight: 600;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--color-fg-muted);
}
label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-block-size: var(--target-min);
  cursor: pointer;
}
input {
  inline-size: var(--space-6);
  block-size: var(--space-6);
  margin: 0;
  accent-color: var(--color-accent);
}
@media (max-width: 767px) {
  input {
    inline-size: var(--target-min);
    block-size: var(--target-min);
  }
}
.desk-widgets-unit {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-widgets-sr {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
