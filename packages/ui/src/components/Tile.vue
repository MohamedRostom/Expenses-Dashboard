<script setup lang="ts">
/** One primary figure with a label and an optional note. Presentational: callers own the data. */
import { onMounted, ref } from 'vue';
import Skeleton from './Skeleton.vue';
import { settle } from '../motion/settle.js';
import { vArrive } from '../motion/arrive.js';

withDefaults(
  defineProps<{
    label: string;
    /** Pre-formatted figure; when absent the default slot (e.g. an error) is shown. */
    value?: string | undefined;
    note?: string | undefined;
    loading?: boolean;
    variant?: 'default' | 'critical' | undefined;
    /** The one Display-role figure on a screen (FR-011); `data-tile-primary` marks it. */
    primary?: boolean;
    /** `value` is words (e.g. "No budget set"), not a figure: sans face, secondary size, one line. */
    words?: boolean;
    /** Status words after the note, in the tone's colour (amber pending, red over). Always words. */
    status?: { text: string; tone: 'warn' | 'critical' }[] | undefined;
    /** What the figure is about (e.g. the month): a value that changes with it does not turn over. */
    scope?: string;
  }>(),
  { value: undefined, note: undefined, variant: 'default', status: undefined, scope: '' },
);
const root = ref<HTMLElement>();
onMounted(() => settle(root.value!));
</script>

<template>
  <div
    ref="root"
    :class="[
      'desk-tile-block',
      'surface',
      'surface-lift',
      {
        'desk-tile-block--primary': primary,
        'desk-tile-block--critical': primary && variant === 'critical',
        'desk-tile-block--filled': primary && variant !== 'critical',
      },
    ]"
    data-tile
    data-sweep
  >
    <Skeleton v-if="loading" height="4rem" />
    <template v-else-if="value !== undefined">
      <!-- The figure comes first in the text flow; the label is placed above it by order. -->
      <span
        v-arrive="{ value, scope }"
        :class="[
          'desk-tile-value',
          { 'desk-tile-value--critical': variant === 'critical', 'desk-tile-value--words': words },
        ]"
        data-testid="tile-amount"
        :style="{ '--chars': Math.max(...value.split(' ').map((run) => run.length)) }"
        :data-tile-primary="primary ? 'figure' : undefined"
        >{{ value }}</span
      >
      <span class="desk-tile-label">{{ label }}</span>
      <p v-if="note" class="desk-forecast-basis">{{ note }}</p>
      <p
        v-for="s in status"
        :key="s.text"
        :class="['desk-tile-status', `desk-tile-status--${s.tone}`]"
      >
        {{ s.text }}
      </p>
      <div v-if="$slots.action" class="desk-tile-action"><slot name="action" /></div>
    </template>
    <slot v-else />
    <span class="surface-sweep" aria-hidden="true"><i /></span>
  </div>
</template>

<style scoped>
/* A raised flap (DESIGN.md Components > Tile); sizes itself by its own width (container query). */
.desk-tile-block {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  padding: var(--panel-pad, var(--space-4));
  font-family: var(--font-sans);
  color: var(--color-fg);
}
.desk-tile-block--primary {
  gap: var(--space-2);
  /* The hero tile: accent border plus a 1px inset ring; red instead when over budget. */
  border-color: var(--color-accent);
  box-shadow:
    var(--glass-edge),
    var(--shadow-raised),
    inset 0 0 0 1px var(--color-accent);
}
/* The departure tile is the one filled tile (ADR-0008): the accent itself. The doubled class beats the
   `.surface` opaque fallbacks, which would otherwise turn it raised-white under accent-coloured text. */
.surface.desk-tile-block--filled.desk-tile-block {
  background: var(--color-accent);
  border-color: transparent;
  /* Softer than on glass: a full-white edge draws a hard outline inside the dark fill. The token, not
     --glass-edge, so the opaque fallbacks still switch the edge off. */
  --color-glass-edge: var(--color-glass-edge-filled);
  box-shadow: var(--shadow-raised), var(--glass-edge);
  color: var(--color-accent-fg);
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
.desk-tile-block--filled .desk-tile-label,
.desk-tile-block--filled .desk-forecast-basis,
.desk-tile-block--filled .desk-tile-status,
.desk-tile-block--filled .desk-tile-action :deep(a) {
  color: inherit;
}
.desk-tile-block--filled .surface-sweep > i {
  background: linear-gradient(90deg, transparent, var(--color-sweep-filled), transparent);
}
.desk-tile-block--critical {
  border-color: var(--color-critical);
  box-shadow:
    var(--glass-edge),
    var(--shadow-raised),
    inset 0 0 0 1px var(--color-critical);
}
.desk-tile-action {
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  font-weight: 600;
}
.desk-tile-action :deep(a) {
  display: inline-flex;
  align-items: center;
  min-height: var(--target-min);
  color: var(--color-fg);
  text-decoration: underline;
  text-underline-offset: 0.2em;
}
.desk-tile-action :deep(a:focus-visible) {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.desk-tile-label {
  order: -1;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  font-weight: 600;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--color-fg-muted);
}
.desk-tile-value {
  /* A figure shrinks until its longest unbreakable run fits the tile: a mono glyph is about 0.6em, and
     --chars counts that run (a no-break space keeps the currency code with the number). Each size below
     names only its base. */
  --figure-base: var(--text-figure);
  --figure-size: min(var(--figure-base), max(var(--text-xs), calc(100cqi / (var(--chars) * 0.61))));
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: var(--figure-size);
  line-height: var(--leading-lg);
  font-weight: 500;
  overflow-wrap: anywhere;
}
/* Words are not a figure: their size is not fitted. */
.desk-tile-value--words {
  --figure-size: var(--figure-base);
}
.desk-tile-block--primary .desk-tile-value {
  /* Display role, fluid 2rem at 360 to 2.5rem at 1280 (DESIGN.md Typography). */
  --figure-base: var(--text-display-fluid);
  line-height: var(--leading-display);
  font-weight: 600;
  letter-spacing: var(--tracking-tight);
}
.desk-tile-block--primary .desk-tile-value--words {
  font-family: var(--font-sans);
  font-size: var(--text-lg);
  line-height: var(--leading-lg);
  font-weight: 600;
  letter-spacing: var(--tracking-normal);
  white-space: nowrap;
}
.desk-tile-value--critical {
  color: var(--color-critical);
}
.desk-forecast-basis,
.desk-tile-status {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
.desk-tile-status {
  font-weight: 600;
}
.desk-tile-status--warn {
  color: var(--color-warn);
}
.desk-tile-status--critical {
  color: var(--color-critical);
}
/* A narrow tile (two-up at 360) keeps a six-digit sum inside itself. */
@container (max-width: 11rem) {
  .desk-tile-value {
    --figure-base: var(--text-md);
    line-height: var(--leading-md);
  }
  .desk-tile-block--primary .desk-tile-value:not(.desk-tile-value--words) {
    --figure-base: var(--text-xl);
    line-height: var(--leading-xl);
  }
}
</style>
