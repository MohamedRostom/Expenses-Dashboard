<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import { vArrive } from '@desk/ui';
import type { CurrencyRowT } from '@desk/contracts';
import { formatTradingDay } from '../../utils/format.js';

const props = defineProps<{ rows: CurrencyRowT[]; defaultCode?: string | undefined }>();

// Quick conversion: N of each listed currency in the default currency (rate = default per 1 unit).
const id = useId();
const raw = ref('');
const amount = computed(() => {
  const n = Number(raw.value.replace(',', '.'));
  return raw.value.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
});
const converted = (rate: number) =>
  (amount.value! * rate).toLocaleString([], { maximumFractionDigits: 2 });
const quoted = computed(() => props.rows.some((r) => 'rate' in r));
// The results stand above the input, so they are also said from after it.
const said = computed(() =>
  amount.value === null
    ? ''
    : props.rows
        .flatMap((r) =>
          'rate' in r
            ? [`${amount.value} ${r.code} = ${converted(r.rate)} ${props.defaultCode}`]
            : [],
        )
        .join(', '),
);

const GLYPH = { up: '▲', down: '▼', flat: '▬' } as const;
type Change = { pct: number; direction: keyof typeof GLYPH; since?: string };
</script>

<template>
  <div class="desk-currency">
    <ul class="desk-currency-rows">
      <li v-for="r in rows" :key="r.code" class="desk-currency-row">
        <p v-if="'isDefault' in r" class="desk-currency-note">
          <strong>{{ r.code }}</strong> your default currency
        </p>
        <p v-else-if="'pending' in r" class="desk-currency-note">
          <strong>{{ r.code }}</strong> rate not available yet
        </p>
        <template v-else>
          <!-- An amount takes over these two lines, so nothing below them moves. -->
          <p class="desk-currency-lead">
            <span class="desk-currency-from">{{ amount ?? 1 }} {{ r.code }} =</span>{{ ' ' }}
            <!-- The rate is the news, not the amount typed beside it. -->
            <span
              v-arrive="{ value: String(r.rate), scope: defaultCode ?? '' }"
              class="desk-currency-rate"
              >{{ amount === null ? r.rate : converted(r.rate) }} {{ defaultCode }}</span
            >
          </p>
          <p class="desk-currency-date">
            {{ amount === null ? 'Rate of' : `Rate ${r.rate},` }}
            <span class="desk-currency-num">{{ formatTradingDay(r.rateDate) }}</span>
          </p>
          <div class="desk-currency-changes">
            <span
              v-for="[label, c] in [
                ['Day', r.prevChange],
                ['30 days', r.monthChange],
              ] as [string, Change | null][]"
              :key="label"
              class="desk-currency-change"
              :data-direction="r.changesPending || !c ? undefined : c.direction"
              :title="!r.changesPending && c?.since ? `since ${c.since}` : undefined"
            >
              <span class="desk-currency-change-label">{{ label }}</span
              >{{ ' ' }}
              <span v-if="r.changesPending || !c">not available yet</span>
              <span v-else class="desk-currency-num">
                <span aria-hidden="true">{{ GLYPH[c.direction] }}</span>
                {{ c.direction }} {{ c.pct.toFixed(1) }}%
                <small v-if="c.since" class="desk-currency-since">since {{ c.since }}</small>
              </span>
            </span>
          </div>
        </template>
      </li>
    </ul>
    <div v-if="defaultCode && quoted" class="desk-currency-convert">
      <label :for="id">Convert</label>
      <input :id="id" v-model="raw" type="text" inputmode="decimal" autocomplete="off" />
      <span class="desk-sr-only" role="status">{{ said }}</span>
    </div>
  </div>
</template>

<style scoped>
.desk-currency {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-block-size: 100%;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-currency p {
  margin: 0;
}
.desk-currency-rows {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
/* A long amount drops under "10 EUR =" whole; only one wider than the frame breaks. */
.desk-currency-lead {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: var(--space-2);
}
.desk-currency-rate {
  min-inline-size: 0;
  overflow-wrap: anywhere;
  font-size: var(--text-lg);
  line-height: var(--leading-lg);
  font-weight: 600;
}
.desk-currency-rate,
.desk-currency-num {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-currency-date,
.desk-currency-changes {
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
}
.desk-currency-from,
.desk-currency-date,
.desk-currency-change-label,
.desk-currency-note {
  color: var(--color-fg-muted);
}
.desk-currency-from {
  font-size: var(--text-xs);
}
/* Direction is glyph plus word, never colour alone. */
.desk-currency-changes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-2);
}
.desk-currency-change {
  position: relative; /* holds the hidden words inside the scrolling body */
  display: flex;
  flex-direction: column;
}
/* Read aloud and in the tooltip, not drawn. */
.desk-currency-since,
.desk-sr-only {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.desk-currency-convert {
  position: relative; /* holds the hidden words inside the scrolling body */
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-block-start: auto;
}
.desk-currency-convert input {
  flex: 1;
  min-inline-size: 0;
  block-size: var(--target-min);
  min-block-size: 0;
  padding: 0 var(--space-3);
  box-sizing: border-box;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-field);
  background: var(--color-surface);
  color: var(--color-fg);
  font: inherit;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
</style>
