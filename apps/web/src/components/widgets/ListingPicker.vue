<script lang="ts">
import { ApiError } from '../../api/client.js';

import { STOCKS_CAP } from '@desk/core';

export { STOCKS_CAP };

const SEARCH_COPY: Record<string, string> = {
  rate_limited: 'Please wait a moment before searching again.',
  source_paused: 'Stock search is paused, try again later.',
  source_unreachable: 'Stock search is unavailable, try again later.',
  feature_unavailable: "Stock search isn't available on this server.",
};

/** Copy for a failed add or patch of a stocks widget, by the API's error code. */
export function stocksWriteError(err: unknown): string {
  if (!(err instanceof ApiError)) return 'Failed to add widget.';
  if (err.code === 'limit_reached') {
    return err.details?.['reason'] === 'stocks_capacity'
      ? "This stock can't be added right now. Try another or come back later."
      : err.message;
  }
  if (err.code === 'list_full') return 'Your list is full. Remove a company to add another.';
  if (err.code === 'validation_failed') return 'Search for the stock before adding it.';
  // not_found, source_paused and source_unreachable: the API's message names the stock and the cause.
  return err.message;
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Button, Input, PanelFrame } from '@desk/ui';
import type { ListingResultT } from '@desk/contracts';
import { toPanelErrorKind, type PanelErrorKind } from '../../utils/errors.js';
import { searchStocks } from '../../api/stocks.js';

const props = withDefaults(
  defineProps<{
    /** Listing ids the widget already holds: shown, but not pickable. */
    exclude?: string[];
    /** How many more may be picked (the cap less what is held). */
    max?: number;
    /** The list's size limit, named in the at-cap copy. */
    cap?: number;
    /** True while the add request is in flight. */
    busy?: boolean;
  }>(),
  { exclude: () => [], max: STOCKS_CAP, cap: STOCKS_CAP, busy: false },
);
const emit = defineEmits<{ add: [listings: ListingResultT[]] }>();

const DEBOUNCE_MS = 400;

const query = ref('');
const results = ref<ListingResultT[]>([]);
const searched = ref(false);
const picked = ref<ListingResultT[]>([]);
const codeCopy = ref('');
const errorKind = ref<PanelErrorKind | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;

// Once the parent saves, the picks become held: drop them so Add cannot send a duplicate.
watch(
  () => props.exclude,
  (held) => (picked.value = picked.value.filter((p) => !held.includes(p.id))),
);

const atCap = computed(() => picked.value.length >= props.max);
const isPicked = (l: ListingResultT) => picked.value.some((p) => p.id === l.id);
const held = (l: ListingResultT) => props.exclude.includes(l.id);

function onInput(value: string) {
  query.value = value;
  clearTimeout(timer);
  if (value.trim().length < 1) {
    seq++; // drop an answer still in flight
    results.value = [];
    searched.value = false;
    return;
  }
  timer = setTimeout(() => void run(value.trim()), DEBOUNCE_MS);
}
onBeforeUnmount(() => clearTimeout(timer));

async function run(q: string) {
  const mine = ++seq;
  codeCopy.value = '';
  errorKind.value = null;
  try {
    const res = await searchStocks(q);
    if (mine !== seq) return;
    results.value = res.results;
    searched.value = true;
  } catch (err) {
    if (mine !== seq) return;
    results.value = [];
    searched.value = false;
    const code = err instanceof ApiError ? err.code : '';
    if (SEARCH_COPY[code]) codeCopy.value = SEARCH_COPY[code]!;
    else errorKind.value = toPanelErrorKind(err);
  }
}

function toggle(l: ListingResultT) {
  picked.value = isPicked(l)
    ? picked.value.filter((p) => p.id !== l.id)
    : atCap.value
      ? picked.value
      : [...picked.value, l];
}
</script>

<template>
  <div class="desk-listing-picker">
    <Input
      :model-value="query"
      label="Search for a stock"
      placeholder="Name or ticker"
      @update:model-value="onInput"
    />
    <p v-if="codeCopy" role="alert">{{ codeCopy }}</p>
    <PanelFrame v-else-if="errorKind" kind="error" :code="errorKind" />
    <p v-else-if="searched && results.length === 0" role="status">
      No US or London listings found.
    </p>
    <ul v-if="results.length" class="desk-listing-list">
      <li v-for="l in results" :key="l.id">
        <button
          type="button"
          data-testid="listing-option"
          class="desk-listing-option"
          :aria-pressed="isPicked(l)"
          :disabled="held(l) || (!isPicked(l) && atCap)"
          @click="toggle(l)"
        >
          <span class="desk-listing-name">{{ l.name }}</span>
          <span class="desk-listing-meta">{{ l.ticker }} · {{ l.exchange }} · {{ l.unit }}</span>
          <span v-if="held(l)" class="desk-listing-meta">Already in this widget</span>
        </button>
      </li>
    </ul>
    <p v-if="atCap" role="status">Your list holds up to {{ cap }} companies.</p>
    <Button
      type="button"
      data-testid="listing-add"
      :disabled="busy || picked.length === 0"
      @click="emit('add', picked)"
    >
      Add {{ picked.length > 1 ? `${picked.length} stocks` : 'stock' }}
    </Button>
  </div>
</template>

<style scoped>
.desk-listing-picker {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.desk-listing-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.desk-listing-option {
  inline-size: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  text-align: start;
  min-block-size: var(--target-min);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface);
  color: var(--color-fg);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-field);
  font: inherit;
  cursor: pointer;
}
.desk-listing-option[aria-pressed='true'] {
  border-color: var(--color-accent);
  box-shadow: inset 0 0 0 1px var(--color-accent);
}
.desk-listing-option:disabled {
  cursor: default;
  color: var(--color-fg-muted);
}
.desk-listing-option:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.desk-listing-name {
  font-weight: 600;
}
.desk-listing-meta {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-xs);
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--color-fg-muted);
}
</style>
