<script setup lang="ts">
import { computed } from 'vue';
import { useToast } from '@desk/ui';
import { CORNER_IDS, SPACING_IDS } from '@desk/contracts';
import type { CornerId, DesignId, SpacingId } from '@desk/contracts';
import { useSessionStore } from '../../stores/session.js';
import { applyLook, LOOK_FAILED } from '../../looks/boot.js';
import { availableDesigns, DESIGNS, effectiveDesign } from '../../looks/registry.js';
import { THUMBS } from '../../looks/thumbs.js';

/** Settings › Appearance › design, corners and spacing (dashboard looks, spec 2027-01-01). The
 * parent previews and saves each change through its one queue. Behind `appearance.looks`. */
const emit = defineEmits<{
  change: [patch: { design?: DesignId; corners?: CornerId; spacing?: SpacingId }];
}>();

const session = useSessionStore();
const toast = useToast();

const designs = availableDesigns();
// A saved design that isn't offered reads as Glassy, which is what the screen shows for it.
const design = computed<DesignId>(() => {
  const saved = session.user?.design;
  return saved && designs.includes(saved) ? saved : 'glassy';
});
const corners = computed(() => session.user?.corners ?? 'own');
const spacing = computed(() => session.user?.spacing ?? 'comfortable');

const CORNERS: Record<CornerId, { label: string; blurb: string }> = {
  own: { label: "The design's own", blurb: 'Corners as the design draws them.' },
  square: { label: 'Square', blurb: 'Sharp corners.' },
  round: { label: 'Round', blurb: 'Soft corners.' },
};
const SPACING: Record<SpacingId, { label: string; blurb: string }> = {
  comfortable: { label: 'Comfortable', blurb: 'Room around everything. The default.' },
  compact: { label: 'Compact', blurb: 'Tighter, so more fits on a screen.' },
};

// A design whose stylesheet failed stays checked, so picking it again fires no change: ask again.
// On a first pick the click comes before the change, while the old design is still saved.
async function retry(id: DesignId) {
  if (id !== session.user?.design || id === effectiveDesign.value) return;
  if (!(await applyLook(session.user, true))) toast.push(LOOK_FAILED, 'critical');
}
</script>

<template>
  <div class="desk-look">
    <div class="desk-appearance-group" role="radiogroup" aria-label="Design">
      <span class="desk-appearance-title" aria-hidden="true">Design</span>
      <label
        v-for="id in designs"
        :key="id"
        class="desk-appearance-preset"
        :data-checked="design === id"
      >
        <input
          type="radio"
          name="settings-design"
          :value="id"
          :checked="design === id"
          :aria-labelledby="`desk-design-${id}-name`"
          :aria-describedby="`desk-design-${id}-blurb`"
          @change="emit('change', { design: id })"
          @click="retry(id)"
        />
        <!-- eslint-disable-next-line vue/no-v-html -- our own constant drawings (thumbs.ts) -->
        <svg class="desk-look-thumb" viewBox="0 0 138 70" aria-hidden="true" v-html="THUMBS[id]" />
        <span class="desk-appearance-text">
          <span :id="`desk-design-${id}-name`" class="desk-appearance-name">{{
            DESIGNS[id].label
          }}</span>
          <span :id="`desk-design-${id}-blurb`" class="desk-appearance-blurb">{{
            DESIGNS[id].blurb
          }}</span>
        </span>
      </label>
    </div>

    <div class="desk-appearance-group" role="radiogroup" aria-label="Corners">
      <span class="desk-appearance-title" aria-hidden="true">Corners</span>
      <label
        v-for="id in CORNER_IDS"
        :key="id"
        class="desk-appearance-preset"
        :data-checked="corners === id"
      >
        <input
          type="radio"
          name="settings-corners"
          :value="id"
          :checked="corners === id"
          :aria-labelledby="`desk-corners-${id}-name`"
          :aria-describedby="`desk-corners-${id}-blurb`"
          @change="emit('change', { corners: id })"
        />
        <span class="desk-appearance-text">
          <span :id="`desk-corners-${id}-name`" class="desk-appearance-name">{{
            CORNERS[id].label
          }}</span>
          <span :id="`desk-corners-${id}-blurb`" class="desk-appearance-blurb">{{
            CORNERS[id].blurb
          }}</span>
        </span>
      </label>
    </div>

    <div class="desk-appearance-group" role="radiogroup" aria-label="Spacing">
      <span class="desk-appearance-title" aria-hidden="true">Spacing</span>
      <label
        v-for="id in SPACING_IDS"
        :key="id"
        class="desk-appearance-preset"
        :data-checked="spacing === id"
      >
        <input
          type="radio"
          name="settings-spacing"
          :value="id"
          :checked="spacing === id"
          :aria-labelledby="`desk-spacing-${id}-name`"
          :aria-describedby="`desk-spacing-${id}-blurb`"
          @change="emit('change', { spacing: id })"
        />
        <span class="desk-appearance-text">
          <span :id="`desk-spacing-${id}-name`" class="desk-appearance-name">{{
            SPACING[id].label
          }}</span>
          <span :id="`desk-spacing-${id}-blurb`" class="desk-appearance-blurb">{{
            SPACING[id].blurb
          }}</span>
        </span>
      </label>
    </div>
  </div>
</template>

<style scoped>
.desk-look {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.desk-look-thumb {
  flex: none;
  inline-size: var(--space-24);
  aspect-ratio: 138 / 70;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-field);
  background: var(--color-bg);
  overflow: hidden;
}
</style>
