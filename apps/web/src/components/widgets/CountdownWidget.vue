<script setup lang="ts">
import { computed } from 'vue';
import { Button } from '@desk/ui';
import type { WidgetT } from '@desk/contracts';
import { formatDate } from '../../utils/format.js';
import { countdownRows, daysText, upcoming } from './widget-summary.js';

const props = defineProps<{
  figures: NonNullable<Extract<WidgetT, { kind: 'countdown' }>['figures']>;
  now: Date;
}>();
defineEmits<{ settings: [] }>();

const rows = computed(() => upcoming(countdownRows(props.figures, props.now)));
</script>

<template>
  <ul v-if="rows.length" class="desk-countdown">
    <li v-for="r in rows" :key="`${r.name} ${r.date}`">
      <span class="desk-countdown-name">{{ r.name }}</span>
      <!-- A count is a figure; "Today", "Tomorrow" and "not available" are words. -->
      <span
        class="desk-countdown-days"
        :class="{ 'desk-countdown-num': r.days !== null && r.days > 1 }"
        >{{ daysText(r.days) }}</span
      >
      <span v-if="r.days !== null" class="desk-countdown-date desk-countdown-num">{{
        formatDate(r.date)
      }}</span>
    </li>
  </ul>
  <div v-else class="desk-countdown-none">
    <p>No dates coming up</p>
    <Button variant="secondary" @click="$emit('settings')">Add a date</Button>
  </div>
</template>

<style scoped>
.desk-countdown {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-countdown li {
  display: grid;
  grid-template-columns: 1fr auto;
  column-gap: var(--space-2);
}
.desk-countdown-name {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.desk-countdown-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-countdown-days {
  font-weight: 600;
  text-align: end;
}
.desk-countdown-date {
  grid-column: 1 / -1;
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
.desk-countdown-none {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-countdown-none p {
  margin: 0;
}
</style>
