<script setup lang="ts">
/** Countdown's dates and World clock's cities: the list, a Remove for each entry and a way to add
 * one. Each change saves the whole list, so only one is sent at a time. */
import { computed, nextTick, ref } from 'vue';
import { Button, PanelFrame } from '@desk/ui';
import { LIST_CAP } from '@desk/core';
import type { PlaceCandidateT, WidgetPatchT, WidgetT } from '@desk/contracts';
import CountdownForm, { type DateEntry } from './CountdownForm.vue';
import PlacePicker from './PlacePicker.vue';
import { formatDate } from '../../utils/format.js';
import { toPanelErrorKind, type PanelErrorKind } from '../../utils/errors.js';
import { cityName, countdownRows } from './widget-summary.js';

type Entry = { name: string; date?: string; timeZone?: string };

const props = defineProps<{ widget: WidgetT; patch: (body: WidgetPatchT) => Promise<unknown> }>();

const isDates = computed(() => props.widget.kind === 'countdown');
const key = computed(() => (isDates.value ? 'dates' : 'cities'));
const noun = computed(() => key.value);
const entries = computed(() => (props.widget.settings[key.value] as Entry[] | undefined) ?? []);
// "Passed" is judged on the person's own date, as the tile does.
const passed = computed(() => {
  if (props.widget.kind !== 'countdown') return new Set<string>();
  const timeZone = props.widget.figures?.timeZone ?? '';
  const rows = countdownRows({ timeZone, dates: entries.value as DateEntry[] }, new Date());
  return new Set(rows.filter((r) => r.days !== null && r.days < 0).map((r) => r.name + r.date));
});

// A date the browser cannot read must not break the sheet.
const readable = (e: Entry) => !!e.date && !Number.isNaN(Date.parse(e.date));
const detail = (e: Entry) => {
  if (!e.date) return e.timeZone?.replace(/_/g, ' ') ?? '';
  return readable(e) ? formatDate(e.date) : 'not available';
};
// Two entries can share a name; their Remove buttons then say which is which.
const removeLabel = (e: Entry) =>
  entries.value.filter((o) => o.name === e.name).length > 1
    ? `Remove ${e.name}, ${detail(e)}`
    : `Remove ${e.name}`;

const root = ref<HTMLElement | null>(null);
const count = ref<HTMLElement | null>(null);
const failed = ref<PanelErrorKind | null>(null);
const duplicate = ref(false);
const searches = ref(0); // a new key empties the place search after each city
let saving = false;

async function save(next: Entry[]): Promise<boolean> {
  if (saving) return false;
  saving = true;
  failed.value = null;
  duplicate.value = false;
  try {
    await props.patch({ settings: { [key.value]: next } });
    return true;
  } catch (err) {
    failed.value = toPanelErrorKind(err);
    return false;
  } finally {
    saving = false;
  }
}

async function addDate(entry: DateEntry) {
  if (!(await save([...entries.value, entry]))) return false;
  await nextTick();
  // At the limit the form has gone, and focus with it.
  if (entries.value.length >= LIST_CAP) count.value?.focus();
  return true;
}

async function addCity(place: PlaceCandidateT) {
  // The name and zone only: a city's coordinates are never sent or stored.
  const city = { name: cityName(place.name), timeZone: place.timeZone };
  duplicate.value = entries.value.some((e) => e.name === city.name && e.timeZone === city.timeZone);
  if (duplicate.value || !(await save([...entries.value, city]))) return;
  searches.value++;
  await nextTick();
  if (entries.value.length >= LIST_CAP) count.value?.focus();
  else root.value?.querySelector('input')?.focus();
}

async function remove(index: number) {
  if (!(await save(entries.value.filter((_, i) => i !== index)))) return;
  await nextTick();
  const buttons = root.value?.querySelectorAll<HTMLButtonElement>('[data-remove]') ?? [];
  const next = buttons[index] ?? buttons[index - 1];
  if (next && !next.disabled) next.focus();
  else count.value?.focus();
}
</script>

<template>
  <div ref="root" class="desk-list-settings">
    <h3 ref="count" class="desk-list-count" tabindex="-1">
      {{ entries.length }} of {{ LIST_CAP }} {{ noun }}
    </h3>
    <ul class="desk-list-entries">
      <li v-for="(e, i) in entries" :key="`${e.name} ${e.date ?? e.timeZone}`">
        <div class="desk-list-entry">
          <span class="desk-list-name">{{ e.name }}</span>
          <span class="desk-list-detail"
            ><span :class="{ 'desk-list-num': readable(e) }">{{ detail(e) }}</span
            ><template v-if="passed.has(e.name + e.date)"> · Passed</template></span
          >
        </div>
        <Button
          variant="ghost"
          data-remove
          :aria-label="removeLabel(e)"
          :disabled="entries.length === 1"
          @click="remove(i)"
          >Remove</Button
        >
      </li>
    </ul>
    <p v-if="entries.length === 1" class="desk-list-note">
      The last one stays. To clear it, remove the widget.
    </p>
    <p v-if="entries.length >= LIST_CAP" class="desk-list-note">
      Six is the most a widget holds. Remove one to add another.
    </p>
    <CountdownForm
      v-else-if="isDates"
      :entries="entries as DateEntry[]"
      submit-label="Add date"
      :add="addDate"
    />
    <template v-else>
      <PlacePicker :key="searches" search-only @select="addCity" />
      <p v-if="duplicate" class="desk-list-error" role="alert">That city is already in the list.</p>
    </template>
    <PanelFrame v-if="failed" kind="error" :code="failed" />
  </div>
</template>

<style scoped>
.desk-list-settings {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.desk-list-count {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  font-weight: 600;
  color: var(--color-fg-muted);
}
.desk-list-count:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.desk-list-entries {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.desk-list-entries li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.desk-list-entry {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.desk-list-detail,
.desk-list-note {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  color: var(--color-fg-muted);
}
.desk-list-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-list-error {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  color: var(--color-critical);
}
</style>
