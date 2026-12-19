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
    <ul v-else class="desk-stocks-grid">
      <StockTile v-for="l in figures.listings" :key="l.id" :listing="l" />
    </ul>
    <p class="desk-stocks-note">End-of-day closes, for information only.</p>
  </div>
</template>

<style scoped>
.desk-stocks {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* At most four tiles to a row, wrapping below that; 7rem keeps a price on one line. */
.desk-stocks-grid {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(
    auto-fill,
    minmax(max(7rem, calc((100% - 3 * var(--space-2)) / 4)), 1fr)
  );
  gap: var(--space-2);
}
.desk-stocks :deep(.desk-empty-state) {
  padding-block: var(--space-4);
}
.desk-stocks :deep(a) {
  color: var(--color-accent);
  font-weight: 600;
}
.desk-stocks-note {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
</style>
