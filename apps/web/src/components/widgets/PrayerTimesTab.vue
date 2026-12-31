<script setup lang="ts">
/** The Prayer times tab of Settings: every option of the widget, or a way to add it. */
import { computed, ref } from 'vue';
import { Button, PanelFrame, useToast } from '@desk/ui';
import type { PlaceCandidateT } from '@desk/contracts';
import { ApiError } from '../../api/client.js';
import { useWidgetsStore } from '../../stores/widgets.js';
import { useFlagsStore } from '../../stores/flags.js';
import PrayerSettings from './PrayerSettings.vue';
import PlacePicker from './PlacePicker.vue';

defineProps<{ listed: boolean }>();
const emit = defineEmits<{ retry: [] }>();

const store = useWidgetsStore();
const flags = useFlagsStore();
const toast = useToast();

const widget = computed(() => store.widgets.find((w) => w.kind === 'prayer_times'));
/** The server lends a new widget the first weather widget's place. */
const borrowed = computed(
  () => store.widgets.find((w) => w.kind === 'weather' && w.place)?.place?.name,
);
const patchFor = (id: string) => (body: Parameters<typeof store.patch>[1]) => store.patch(id, body);

const adding = ref(false);
const failed = ref('');

async function add(place?: PlaceCandidateT) {
  if (adding.value) return;
  adding.value = true;
  failed.value = '';
  try {
    // Without Today there is no other page to see it on, so it is starred as it is made.
    const today = flags.isOn('panels.today');
    await store.add({
      kind: 'prayer_times',
      ...(place && { place }),
      ...(!today && { starred: true }),
    });
    toast.push(today ? 'Added to Today.' : 'Added to this month.');
  } catch (err) {
    const taken = err instanceof ApiError && err.code === 'kind_taken';
    failed.value = taken
      ? 'You already have this widget.'
      : err instanceof ApiError
        ? err.code === 'month_full'
          ? 'This month is full. Remove a widget there first.'
          : err.message
        : 'Failed to add widget.';
    if (taken) emit('retry');
  } finally {
    adding.value = false;
  }
}
</script>

<template>
  <div class="desk-prayer-tab">
    <PrayerSettings v-if="widget" :key="widget.id" :widget="widget" :patch="patchFor(widget.id)" />
    <PanelFrame v-else-if="store.error" kind="error" :code="store.error">
      <template #action>
        <Button variant="secondary" @click="$emit('retry')">Try again</Button>
      </template>
    </PanelFrame>
    <div v-else-if="!listed || store.loading" aria-busy="true">
      <p class="desk-prayer-tab-sr">Loading prayer times…</p>
      <PanelFrame kind="loading" />
    </div>
    <template v-else>
      <p>Add the Prayer times widget to set it up.</p>
      <Button v-if="borrowed" :loading="adding" :disabled="adding" @click="add()"
        >Add for {{ borrowed }}</Button
      >
      <PlacePicker v-else @select="add" />
    </template>
    <!-- A failed add; the settings above report their own. -->
    <p v-if="failed" class="desk-prayer-tab-error" role="alert">{{ failed }}</p>
  </div>
</template>

<style scoped>
/* The width PrayerSettings lays out by. Not on PrayerSettings itself: the sheet sizes to its
   content, and a container adds nothing to that. */
.desk-prayer-tab {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.desk-prayer-tab > p {
  margin: 0;
}
.desk-prayer-tab > button {
  align-self: flex-start;
}
.desk-prayer-tab-error {
  color: var(--color-critical);
}
.desk-prayer-tab-sr {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
