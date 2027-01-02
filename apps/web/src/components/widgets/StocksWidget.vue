<script setup lang="ts">
import { EmptyState } from '@desk/ui';
import type { StocksWidgetFiguresT } from '@desk/contracts';
import StockTile from './StockTile.vue';

import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps<{ figures: StocksWidgetFiguresT }>();

// The row is a labelled, focusable region only while it really scrolls: a Tab stop that moves
// nothing is a trap. Tiles are 11rem, so text zoom resizes them; adding tiles resizes neither the
// scroller nor the full-width list, hence the watch (on the ids, so swapped tiles count too).
const scroller = ref<HTMLElement | null>(null);
const overflows = ref(false);
// Focus keeps the region while it is held, so a resize or zoom that ends the overflow doesn't drop
// focus to <body>.
const focused = ref(false);
const clipStart = ref(false);
const clipEnd = ref(false);
const measure = () => {
  const el = scroller.value;
  overflows.value = !!el && el.scrollWidth > el.clientWidth;
  clipStart.value = overflows.value && el!.scrollLeft > 1;
  clipEnd.value = overflows.value && el!.scrollLeft + el!.clientWidth < el!.scrollWidth - 1;
};
let observer: ResizeObserver | undefined;
function observe() {
  observer?.disconnect();
  if (typeof ResizeObserver === 'undefined' || !scroller.value) return;
  observer = new ResizeObserver(measure);
  observer.observe(scroller.value);
  scroller.value.querySelectorAll('li').forEach((li) => observer!.observe(li));
}
async function refresh() {
  await nextTick();
  measure();
  observe();
}
onMounted(refresh);
watch(() => props.figures.listings.map((l) => l.id).join(), refresh);
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div class="desk-stocks">
    <EmptyState v-if="figures.listings.length === 0" title="No companies yet">
      <template #action>
        <RouterLink class="desk-stocks-add" to="/stocks"
          >Add companies on the Stocks tab</RouterLink
        >
      </template>
    </EmptyState>
    <div
      v-else
      ref="scroller"
      class="desk-stocks-scroller"
      :class="{ 'is-clip-start': clipStart, 'is-clip-end': clipEnd }"
      :role="overflows || focused ? 'region' : undefined"
      :aria-label="overflows || focused ? 'Stock closes' : undefined"
      :tabindex="overflows || focused ? 0 : undefined"
      @scroll.passive="measure"
      @focus="focused = true"
      @blur="focused = false"
    >
      <ul class="desk-stocks-grid">
        <StockTile v-for="l in figures.listings" :key="l.id" :listing="l" />
      </ul>
    </div>
    <p class="desk-stocks-note">End-of-day closes, for information only.</p>
  </div>
</template>

<style scoped>
.desk-stocks {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.desk-stocks-add {
  display: inline-flex;
  align-items: center;
  min-height: var(--target-min);
}
/* One tile per line below 1024; from 1024 a single row that scrolls sideways and snaps (tile width is set in StockTile). */
.desk-stocks-grid {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: var(--space-2);
}
/* It becomes a Tab stop whenever the tiles overflow, so it scrolls at every width (zoomed text can overflow below 1024 too). */
.desk-stocks-scroller {
  overflow-x: auto;
}
/* The glass frame clips an outside ring, so draw it inside. */
.desk-stocks-scroller:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: -2px;
}
/* The scroll hint at any clip amount: whichever edge hides tiles fades out. */
.desk-stocks-scroller {
  --fade-start: 0px;
  --fade-end: 0px;
}
.desk-stocks-scroller.is-clip-start {
  --fade-start: 2rem;
}
.desk-stocks-scroller.is-clip-end {
  --fade-end: 2rem;
}
.desk-stocks-scroller.is-clip-start,
.desk-stocks-scroller.is-clip-end {
  mask-image: linear-gradient(
    to right,
    transparent,
    black var(--fade-start),
    black calc(100% - var(--fade-end)),
    transparent
  );
}
/* A mask would fade the inset ring; while keyboard-focused the ring itself marks the region. */
.desk-stocks-scroller.is-clip-start:focus-visible,
.desk-stocks-scroller.is-clip-end:focus-visible {
  mask-image: none;
}
@media (min-width: 1024px) {
  .desk-stocks-scroller {
    /* Room for the inset 2px focus ring, leaving a 2px gap before the tiles. */
    padding: var(--space-1);
    scroll-snap-type: x proximity;
    /* Snap the first tile to the padding, not the edge: otherwise the row loads scrolled by that room, hiding it and fading the start edge. */
    scroll-padding-inline: var(--space-1);
  }
  .desk-stocks-grid {
    display: flex;
    flex-direction: row;
  }
}
.desk-stocks :deep(.desk-empty-state) {
  padding-block: var(--space-4);
}
.desk-stocks-note {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
</style>
