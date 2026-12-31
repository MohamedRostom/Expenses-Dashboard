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
// The soonest date leads; the others follow under a line.
const lead = computed(() => rows.value[0]);
const rest = computed(() => rows.value.slice(1));
</script>

<template>
  <div v-if="lead" class="desk-countdown">
    <div class="desk-countdown-lead">
      <p class="desk-countdown-count">
        <template v-if="lead.days !== null && lead.days > 1">
          <span class="desk-countdown-num desk-countdown-big">{{ lead.days }}</span
          >{{ ' ' }}<span class="desk-countdown-unit">days</span>
        </template>
        <template v-else>{{ daysText(lead.days) }}</template>
      </p>
      {{ ' ' }}
      <p class="desk-countdown-name desk-countdown-title">{{ lead.name }}</p>
      {{ ' ' }}
      <p v-if="lead.days !== null" class="desk-countdown-date desk-countdown-num">
        {{ formatDate(lead.date) }}
      </p>
    </div>
    <ul v-if="rest.length">
      <li v-for="r in rest" :key="`${r.name} ${r.date}`">
        <span class="desk-countdown-name">{{ r.name }}</span>
        <!-- A count is a figure; "Today", "Tomorrow" and "not available" are words. -->
        <span
          class="desk-countdown-days"
          :class="{ 'desk-countdown-num': r.days !== null && r.days > 1 }"
          >{{ daysText(r.days) }}</span
        >
        <!-- Read aloud, not drawn: only the lead shows its date. -->
        <span v-if="r.days !== null" class="desk-countdown-date desk-sr-only">{{
          formatDate(r.date)
        }}</span>
      </li>
    </ul>
  </div>
  <div v-else class="desk-countdown-none">
    <p>No dates coming up</p>
    <Button variant="secondary" @click="$emit('settings')">Add a date</Button>
  </div>
</template>

<style scoped>
.desk-countdown {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-block-size: 100%;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-countdown p {
  margin: 0;
}
.desk-countdown-count {
  font-size: var(--text-lg);
  line-height: var(--leading-lg);
  font-weight: 600;
}
.desk-countdown-big {
  font-size: var(--text-2xl);
  line-height: var(--text-2xl);
}
.desk-countdown-unit {
  font-size: var(--text-sm);
}
.desk-countdown-title {
  font-weight: 600;
}
.desk-countdown ul {
  list-style: none;
  margin: auto 0 0;
  padding: var(--space-2) 0 0;
  border-block-start: 1px solid color-mix(in srgb, var(--color-fg) 16%, transparent);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.desk-countdown li {
  position: relative; /* holds the hidden date inside the scrolling body */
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
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
}
.desk-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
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
