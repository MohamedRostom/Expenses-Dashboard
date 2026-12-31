<script setup lang="ts">
/** A name and a native date field. Shared by the Add sheet (the first date) and settings. */
import { nextTick, ref, watch } from 'vue';
import { Button, Input } from '@desk/ui';
import { plainName } from './widget-summary.js';

export interface DateEntry {
  name: string;
  date: string;
}

const props = defineProps<{
  entries?: DateEntry[] | undefined;
  submitLabel: string;
  /** The Add sheet's one main action; in settings the button stays secondary. */
  primary?: boolean;
  /** Resolves true when saved: only then are the fields cleared. */
  add: (entry: DateEntry) => Promise<boolean | void>;
}>();

const name = ref('');
const date = ref('');
type Field = 'name' | 'date';
const error = ref<{ field: Field; message: string } | null>(null);
// An edit answers the message, so it goes.
watch([name, date], () => (error.value = null));
const root = ref<HTMLFormElement | null>(null);
const errorOf = (field: Field) => (error.value?.field === field ? error.value.message : '');
const focusField = (field: Field) =>
  root.value?.querySelectorAll('input')[field === 'name' ? 0 : 1]?.focus();

// The server checks the same rules but answers only "Invalid widget settings".
function problem(entry: DateEntry): typeof error.value {
  const about = (field: Field, message: string) => ({ field, message });
  if (!entry.name) return about('name', 'Enter a name.');
  if ([...entry.name].length > 40) return about('name', 'Use 40 characters or fewer.');
  if (!/^(19|2[01])\d\d-\d\d-\d\d$/.test(entry.date)) {
    return about('date', 'Choose a date from 1900 to 2199.');
  }
  const same = (e: DateEntry) => e.name === entry.name && e.date === entry.date;
  return props.entries?.some(same) ? about('date', 'That date is already in the list.') : null;
}

async function submit() {
  const entry = { name: plainName(name.value), date: date.value };
  error.value = problem(entry);
  if (error.value) {
    await nextTick(); // the field is described by its error before it takes focus
    return focusField(error.value.field);
  }
  if (!(await props.add(entry))) return;
  name.value = '';
  date.value = '';
  focusField('name');
}
</script>

<template>
  <form ref="root" class="desk-countdown-form" novalidate @submit.prevent="submit">
    <Input v-model="name" label="Name" :error="errorOf('name')" />
    <Input v-model="date" type="date" label="Date" :error="errorOf('date')" />
    <!-- Said aloud even when the field already has focus, so focusing it announces nothing. -->
    <p v-if="error" class="desk-countdown-form-alert" role="alert">{{ error.message }}</p>
    <Button type="submit" :variant="primary ? 'primary' : 'secondary'">{{ submitLabel }}</Button>
  </form>
</template>

<style scoped>
.desk-countdown-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.desk-countdown-form-alert {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
