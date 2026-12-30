<script setup lang="ts">
/** A name and a native date field. Shared by the Add sheet (the first date) and settings. */
import { ref } from 'vue';
import { Button, Input } from '@desk/ui';

export interface DateEntry {
  name: string;
  date: string;
}

const props = defineProps<{
  entries?: DateEntry[] | undefined;
  submitLabel: string;
  /** Resolves true when saved: only then are the fields cleared. */
  add: (entry: DateEntry) => Promise<boolean | void>;
}>();

const name = ref('');
const date = ref('');
const error = ref('');
const root = ref<HTMLFormElement | null>(null);

// The server checks the same rules but answers only "Invalid widget settings".
function problem(entry: DateEntry): string {
  if (!entry.name) return 'Enter a name.';
  if ([...entry.name].length > 40) return 'Use 40 characters or fewer.';
  if (!/^(19|2[01])\d\d-\d\d-\d\d$/.test(entry.date)) return 'Choose a date from 1900 to 2199.';
  const same = (e: DateEntry) => e.name === entry.name && e.date === entry.date;
  return props.entries?.some(same) ? 'That date is already in the list.' : '';
}

async function submit() {
  const entry = { name: name.value.trim(), date: date.value };
  error.value = problem(entry);
  if (error.value || !(await props.add(entry))) return;
  name.value = '';
  date.value = '';
  root.value?.querySelector('input')?.focus();
}
</script>

<template>
  <form ref="root" class="desk-countdown-form" novalidate @submit.prevent="submit">
    <Input v-model="name" label="Name" />
    <Input v-model="date" type="date" label="Date" />
    <p v-if="error" class="desk-countdown-form-error" role="alert">{{ error }}</p>
    <Button type="submit" variant="secondary">{{ submitLabel }}</Button>
  </form>
</template>

<style scoped>
.desk-countdown-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.desk-countdown-form-error {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  color: var(--color-critical);
}
</style>
