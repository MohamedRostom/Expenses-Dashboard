<script setup lang="ts">
import { EmptyState } from '@desk/ui';
import type { StocksWidgetFiguresT } from '@desk/contracts';
import StockTile from './StockTile.vue';

defineProps<{ figures: StocksWidgetFiguresT }>();
</script>

<template>
  <div class="desk-stocks">
    <EmptyState v-if="figures.listings.length === 0" title="No companies yet">
      <template #action>
        <RouterLink to="/stocks">Add companies on the Stocks tab</RouterLink>
      </template>
    </EmptyState>
    <div v-else class="desk-stocks-scroller" role="region" aria-label="Stock closes" tabindex="0">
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
/* One tile per line below 1024; from 1024 a single row that scrolls sideways and snaps (tile width is set in StockTile). */
.desk-stocks-grid {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: var(--space-2);
}
/* The glass frame clips an outside ring, so draw it inside. */
.desk-stocks-scroller:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: -2px;
}
@media (min-width: 1024px) {
  .desk-stocks-scroller {
    overflow-x: auto;
    scroll-snap-type: x proximity;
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
