<script setup lang="ts">
import { vArrive } from '@desk/ui';
import type { WidgetT } from '@desk/contracts';
import { formatDefaultMoney as money } from '../../utils/format.js';

defineProps<{
  figures: NonNullable<Extract<WidgetT, { kind: 'fixed_costs' }>['figures']>;
}>();
</script>

<template>
  <div class="desk-fixed-costs">
    <p v-if="figures.allRecorded">
      All fixed costs are in ·
      <span v-arrive="money(figures.totalExpectedMinor)" class="desk-fixed-costs-num">{{
        money(figures.totalExpectedMinor)
      }}</span>
      still to pay
    </p>
    <template v-else>
      <p
        v-arrive="money(figures.totalExpectedMinor)"
        class="desk-fixed-costs-total desk-fixed-costs-num"
      >
        {{ money(figures.totalExpectedMinor) }}
      </p>
      {{ ' ' }}
      <p class="desk-fixed-costs-label">still to pay this month</p>
      <ul>
        <li v-for="r in figures.remaining" :key="r.categoryId">
          <span class="desk-fixed-costs-name">{{ r.name }}</span>
          <span v-if="r.usualMinor === null || r.usualBasis === 'none'">no usual amount yet</span>
          <span v-else class="desk-fixed-costs-num">
            {{ r.usualBasis === 'previous' ? 'about ' : '' }}{{ money(r.usualMinor) }}
          </span>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.desk-fixed-costs ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.desk-fixed-costs li {
  display: flex;
  flex-wrap: wrap; /* a long amount goes under its name rather than past the edge */
  justify-content: space-between;
  column-gap: var(--space-3);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
/* A transform does not apply to an inline box. */
.desk-fixed-costs p > .desk-fixed-costs-num {
  display: inline-block;
}
.desk-fixed-costs p {
  margin: var(--space-1) 0 0;
}
.desk-fixed-costs-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-fixed-costs-total {
  font-size: var(--text-lg);
  line-height: var(--leading-lg);
  font-weight: 600;
}
.desk-fixed-costs .desk-fixed-costs-label {
  margin: 0 0 var(--space-1);
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
.desk-fixed-costs li span:last-child {
  margin-inline-start: auto;
}
.desk-fixed-costs-name {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
</style>
