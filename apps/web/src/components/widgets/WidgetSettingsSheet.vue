<script setup lang="ts">
import { computed, defineAsyncComponent, h, ref } from 'vue';
import { Dialog, PanelFrame } from '@desk/ui';
import { CURRENCY_CAP } from '@desk/core';
import type { WidgetPatchT, WidgetT } from '@desk/contracts';
import { useWidgetsStore } from '../../stores/widgets.js';
import CurrencyPicker from './CurrencyPicker.vue';
import WeatherSettings from './WeatherSettings.vue';
import PlaceSettings from './PlaceSettings.vue';
import ListSettings from './ListSettings.vue';
import { toPanelErrorKind, type PanelErrorKind } from '../../utils/errors.js';

// Lazy with the prayer widget: it brings the calculation library.
const PrayerSettings = defineAsyncComponent({
  loader: () => import('./PrayerSettings.vue'),
  loadingComponent: () => h(PanelFrame, { kind: 'loading' }),
  errorComponent: () => h(PanelFrame, { kind: 'error', code: 'server_error' }),
  delay: 200,
});

const props = defineProps<{ open: boolean; widget: WidgetT | null }>();
defineEmits<{ close: [] }>();
const store = useWidgetsStore();

/** Changes apply immediately: the kind's settings component calls `patch` on each change. */
function patch(body: WidgetPatchT) {
  return store.patch(props.widget!.id, body);
}

/** Bound to its widget: a change still waiting when the sheet closes is saved after `widget` has
 * gone. */
const patchFor = (id: string) => (body: WidgetPatchT) => store.patch(id, body);

const error = ref<PanelErrorKind | null>(null);
const chosen = computed(() => (props.widget?.settings.currencies as string[] | undefined) ?? []);
const atCap = computed(() => chosen.value.length >= CURRENCY_CAP);

async function toggle(code: string) {
  const next = chosen.value.includes(code)
    ? chosen.value.filter((c) => c !== code)
    : [...chosen.value, code];
  if (next.length === 0) return;
  error.value = null;
  try {
    await patch({ settings: { currencies: next } });
  } catch (err) {
    error.value = toPanelErrorKind(err);
  }
}
</script>

<template>
  <Dialog :open="open && widget !== null" title="Widget settings" @close="$emit('close')">
    <template v-if="widget">
      <div v-if="widget.kind === 'currency'">
        <CurrencyPicker :chosen="chosen" @toggle="toggle" />
        <p v-if="atCap">A currency widget shows up to six currencies.</p>
        <PanelFrame v-if="error" kind="error" :code="error" />
      </div>
      <WeatherSettings v-else-if="widget.kind === 'weather'" :widget="widget" :patch="patch" />
      <PrayerSettings
        v-else-if="widget.kind === 'prayer_times'"
        :key="widget.id"
        :widget="widget"
        :patch="patchFor(widget.id)"
      />
      <PlaceSettings
        v-else-if="['sunrise', 'rain_uv', 'air_quality'].includes(widget.kind)"
        :widget="widget"
        :patch="patch"
      />
      <ListSettings
        v-else-if="widget.kind === 'countdown' || widget.kind === 'world_clock'"
        :widget="widget"
        :patch="patch"
      />
      <p v-else-if="widget.kind === 'stocks'">
        <RouterLink to="/stocks" @click="$emit('close')"
          >Manage companies on the Stocks tab</RouterLink
        >
      </p>
      <p v-else-if="widget.kind === 'headlines'">
        <RouterLink to="/settings#st-news" @click="$emit('close')">Choose news topics</RouterLink>
      </p>
      <p v-else>This widget has no options.</p>
    </template>
  </Dialog>
</template>
