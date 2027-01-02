<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import {
  BackgroundScene,
  Button,
  GROUND_TINT,
  safeAccent,
  SCENE_IDS,
  useToast,
  type SceneId,
} from '@desk/ui';
import { ACCENT_IDS, FONT_IDS, MOTION_PRESET_IDS, MOTION_SWATCHES } from '@desk/contracts';
import type {
  AccentId,
  CornerId,
  DesignId,
  FontId,
  MotionPresetId,
  PatchMeResponseT,
  SpacingId,
} from '@desk/contracts';
import { ApiError, apiFetch } from '../../api/client.js';
import { useSessionStore, type User } from '../../stores/session.js';
import { accentNudged, accentSurfaces, applyAccent } from '../../views/theme.js';
import { DESIGNS, effectiveDesign } from '../../looks/registry.js';
import LookPicker from './LookPicker.vue';

/** Settings › Appearance › background motion (spec 006 US1). Every control previews at once by
 * writing session.user (App.vue's watch re-runs applyMotion) and saves through one coalesced
 * queue (research R9): 400 ms after the last change, one PATCH /me in flight, fields merged. */
const props = withDefaults(
  defineProps<{
    theme: string;
    /** Background motion controls (appearance.motion). */
    motion?: boolean;
    /** Free colour controls (appearance.accent, ADR-0008). */
    colours?: boolean;
    /** Event horizon preset (appearance.event_horizon, spec 007). */
    eventHorizon?: boolean;
    /** Designs, corners, spacing and the scene backgrounds (appearance.looks). */
    looks?: boolean;
  }>(),
  { motion: true, colours: false, eventHorizon: false, looks: false },
);

const session = useSessionStore();

const PRESETS: Record<MotionPresetId, { label: string; blurb: string }> = {
  none: { label: 'None', blurb: 'A still ground, nothing moves.' },
  aurora: { label: 'Aurora drift', blurb: 'Soft colour washes drifting slowly.' },
  grid: { label: 'Board grid', blurb: 'A fine grid that shimmers like a departures board.' },
  particles: { label: 'Particles', blurb: 'Small points floating upward. The default.' },
  grain: { label: 'Grain', blurb: 'A quiet film grain.' },
  'event-horizon': {
    label: 'Event horizon',
    blurb: 'A black hole bending the light of its own disc',
  },
  daylight: { label: 'Daylight', blurb: 'A sky that follows your local time.' },
  dunes: { label: 'Dunes', blurb: 'Layered hills, swaying very slowly.' },
  tide: { label: 'Tide', blurb: 'Three bands of water crossing slowly.' },
  'city-lights': { label: 'City lights', blurb: 'Out-of-focus lights that drift and dim.' },
  contours: { label: 'Contours', blurb: 'Map lines drifting across the ground.' },
  drizzle: { label: 'Drizzle', blurb: 'A light rain falling.' },
};
const isScene = (id: string): id is SceneId => (SCENE_IDS as readonly string[]).includes(id);
const SWATCH_NAMES: Record<string, string> = {
  'signal-mint': 'Signal mint',
  'platform-blue': 'Platform blue',
  'lamp-amber': 'Lamp amber',
  'dusk-violet': 'Dusk violet',
  coral: 'Coral',
  silver: 'Silver',
};

type Patch = {
  accent?: AccentId;
  font?: FontId;
  motionPreset?: MotionPresetId;
  motionColour?: string;
  panelsTranslucent?: boolean;
  panelOpacity?: number;
  motionPaused?: boolean;
  accentCustom?: string | null;
  groundTint?: string | null;
  navColour?: string | null;
  design?: DesignId;
  corners?: CornerId;
  spacing?: SpacingId;
};

type ColourKey = 'accentCustom' | 'groundTint' | 'navColour';
// Where each picker starts when nothing is saved; the saved value stays null until one is picked.
const COLOURS: { key: ColourKey; label: string; start: string }[] = [
  { key: 'accentCustom', label: 'Accent colour', start: '#0e3d2a' },
  { key: 'groundTint', label: 'Background colour', start: GROUND_TINT },
  { key: 'navColour', label: 'Selected menu item', start: '#6b7280' },
];
const picked = (key: ColourKey) => session.user?.[key] ?? null;

// Page font: installed fonts only (tokens.css), applied to words and figures alike.
const FONT_NAMES: Record<FontId, { label: string; blurb: string }> = {
  system: { label: 'System', blurb: "Your device's own font. The default." },
  serif: { label: 'Serif', blurb: 'A book-like font with small strokes.' },
  rounded: { label: 'Rounded', blurb: 'Soft, rounded letter ends.' },
  humanist: { label: 'Humanist', blurb: 'Open, handwriting-shaped letters.' },
};
const font = computed(() => session.user?.font ?? 'system');

// A preset that isn't offered reads as None, such as a saved event-horizon while its flag is off
// (App.vue's applyMotion does the same for that one).
const presetIds = computed(() =>
  MOTION_PRESET_IDS.filter(
    (id) => (props.looks || !isScene(id)) && (props.eventHorizon || id !== 'event-horizon'),
  ),
);
const preset = computed(() => {
  const p = (session.user?.motionPreset ?? 'particles') as MotionPresetId;
  return presetIds.value.includes(p) ? p : 'none';
});
const colour = computed(() => (session.user?.motionColour ?? '#7fd1a8').toLowerCase());
const translucent = computed(() => session.user?.panelsTranslucent !== false);
const opacity = computed(() => session.user?.panelOpacity ?? 100);
const paused = computed(() => session.user?.motionPaused === true);

// The colour row belongs to light only; "system" follows the OS (the same split as applyTheme).
// Event horizon always draws dark (spec 007, tokens.css), and so do some designs, whatever the theme.
const design = computed(() => DESIGNS[effectiveDesign.value]);
const dark = computed(() =>
  design.value.dark || preset.value === 'event-horizon'
    ? true
    : props.theme === 'system'
      ? typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
      : props.theme === 'dark',
);

// "Drawn a little darker" note: the accent the screen draws (safeAccent, as in applyFreeColours)
// differs from the picked one.
const accentNote = computed(() => {
  const note = `Drawn a little ${dark.value ? 'lighter' : 'darker'} so bars stay visible.`;
  const hex = picked('accentCustom');
  if (!hex) return accentNudged.value ? note : '';
  const drawn = safeAccent(
    hex,
    dark.value,
    picked('groundTint') ?? GROUND_TINT,
    // Solid panels hide the sky.
    accentSurfaces(dark.value, props.motion && translucent.value ? preset.value : 'none'),
  );
  return drawn.toLowerCase() === hex.toLowerCase() ? '' : note;
});

// Radio-group keyboard pattern: one swatch in the tab order (the checked one, else the first),
// arrow keys move to and pick the next one.
const focusHex = computed(() =>
  MOTION_SWATCHES.some((s) => s.hex === colour.value) ? colour.value : MOTION_SWATCHES[0]!.hex,
);
function onSwatchKey(e: KeyboardEvent, i: number) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const n = MOTION_SWATCHES.length;
  const next = MOTION_SWATCHES[(i + step + n) % n]!;
  queue({ motionColour: next.hex });
  const buttons = (e.currentTarget as HTMLElement).parentElement?.querySelectorAll('button');
  (buttons?.[(i + step + n) % n] as HTMLElement | undefined)?.focus();
}

const toast = useToast();
const ACCENT_NAMES: Record<AccentId, string> = {
  'signal-green': 'Signal Green',
  'concourse-blue': 'Concourse Blue',
  'platform-teal': 'Platform Teal',
  violet: 'Violet',
  slate: 'Slate',
  plum: 'Plum',
};
const accent = computed(() => session.user?.accent ?? 'signal-green');
// Each swatch resolves its own preset colour from tokens.css, which needs a concrete theme.
const swatchTheme = computed(() => (dark.value ? 'dark' : 'light'));

// Optimistic: apply at once. A custom colour overrides a preset (applyFreeColours), so picking a
// preset also clears it. As with the theme (SettingsView), saves go one at a time and the latest
// pick wins; if it fails, go back to the last accent the server confirmed.
let wantedAccent: AccentId | undefined;
let savingAccent = false;
async function changeAccent(value: AccentId) {
  // Read before it is overwritten: it is the saved one when no save is running.
  let confirmed = { accent: accent.value, accentCustom: picked('accentCustom') };
  delete pending.accentCustom;
  preview({ accent: value, accentCustom: null });
  applyAccent(value, true);
  wantedAccent = value;
  if (savingAccent) return;
  savingAccent = true;
  while (wantedAccent !== undefined) {
    const next: AccentId = wantedAccent;
    wantedAccent = undefined;
    try {
      const res = await apiFetch<PatchMeResponseT>('/me', {
        method: 'PATCH',
        body: JSON.stringify({ accent: next, accentCustom: null }),
      });
      confirmed = { accent: next, accentCustom: null };
      if (res.user) {
        const user = res.user as User;
        session.saved(user, wantedAccent === undefined ? user : {});
      }
    } catch (err) {
      if (wantedAccent !== undefined) continue;
      preview(confirmed);
      applyAccent(confirmed.accent, true);
      toast.push(err instanceof ApiError ? err.message : 'Something went wrong.', 'critical');
    }
  }
  savingAccent = false;
}

const error = ref('');
let pending: Patch = {};
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight = false;
const hasPending = () => Object.keys(pending).length > 0;

function preview(p: Patch) {
  if (session.user) session.user = { ...session.user, ...p };
}

function queue(p: Patch) {
  preview(p);
  Object.assign(pending, p);
  error.value = '';
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void flush();
  }, 400);
}

async function flush() {
  if (inFlight || !hasPending()) return;
  const body = pending;
  pending = {};
  inFlight = true;
  try {
    const res = await apiFetch<PatchMeResponseT>('/me', {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    // A newer change is already showing; this older response is cached but must not overwrite it.
    if (res.user) {
      const user = res.user as User;
      session.saved(user, !hasPending() && !timer ? user : {});
    }
  } catch (err) {
    pending = { ...body, ...pending };
    error.value = errorCopy(err);
    inFlight = false;
    return;
  }
  inFlight = false;
  if (hasPending() && !timer) void flush();
}

function errorCopy(err: unknown): string {
  if (!(err instanceof ApiError))
    return "You look to be offline. Your change is showing here but isn't saved yet.";
  switch (err.code) {
    case 'unauthenticated':
      return 'Your session has ended. Sign in again, then pick your background.';
    case 'rate_limited':
      return 'Too many changes in a short while. Wait a moment, then try again.';
    case 'validation_failed':
      return 'That value was not accepted. Pick another.';
    default:
      return "Couldn't save your appearance. Your change is showing here but isn't saved yet.";
  }
}

function retry() {
  error.value = '';
  void flush();
}

onBeforeUnmount(() => {
  // Send what is queued rather than lose it when the user leaves Settings within 400 ms.
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
    void flush();
  }
});
</script>

<template>
  <div class="desk-appearance">
    <LookPicker v-if="looks" @change="queue" />

    <div v-if="colours" class="desk-appearance-group desk-colour-rows">
      <div v-for="c in COLOURS" :key="c.key" class="desk-colour-row">
        <label class="desk-colour-label">
          <input
            type="color"
            :value="picked(c.key) ?? c.start"
            @input="preview({ [c.key]: ($event.target as HTMLInputElement).value })"
            @change="queue({ [c.key]: ($event.target as HTMLInputElement).value })"
          />
          <span>{{ c.label }}</span>
        </label>
        <Button
          type="button"
          variant="secondary"
          :aria-label="`Reset ${c.label.toLowerCase()}`"
          :disabled="!picked(c.key)"
          @click="queue({ [c.key]: null })"
          >Reset</Button
        >
        <p v-if="c.key === 'accentCustom' && accentNote" class="desk-appearance-hint">
          {{ accentNote }}
        </p>
        <fieldset
          v-if="c.key === 'accentCustom'"
          class="desk-accent-presets"
          role="radiogroup"
          aria-label="Accent colour presets"
        >
          <legend class="desk-accent-legend">Accent colour presets</legend>
          <label
            v-for="id in ACCENT_IDS"
            :key="id"
            class="desk-accent-preset"
            :data-accent="id"
            :data-theme="swatchTheme"
          >
            <input
              type="radio"
              name="settings-accent"
              :value="id"
              :checked="accent === id && !picked('accentCustom')"
              @change="changeAccent(id)"
            />
            <span>{{ ACCENT_NAMES[id] }}</span>
          </label>
        </fieldset>
      </div>
    </div>

    <div v-if="colours" class="desk-appearance-group" role="radiogroup" aria-label="Page font">
      <label
        v-for="id in FONT_IDS"
        :key="id"
        class="desk-appearance-preset"
        :data-checked="font === id"
      >
        <input
          type="radio"
          name="settings-font"
          :value="id"
          :checked="font === id"
          :aria-labelledby="`desk-font-${id}-name`"
          :aria-describedby="`desk-font-${id}-blurb`"
          @change="queue({ font: id })"
        />
        <span class="desk-appearance-text">
          <span :id="`desk-font-${id}-name`" class="desk-appearance-name">{{
            FONT_NAMES[id].label
          }}</span>
          <span :id="`desk-font-${id}-blurb`" class="desk-appearance-blurb">{{
            FONT_NAMES[id].blurb
          }}</span>
        </span>
      </label>
    </div>

    <div
      v-if="motion"
      class="desk-appearance-group"
      role="radiogroup"
      aria-label="Background motion"
      aria-describedby="desk-appearance-motion-help"
    >
      <span id="desk-appearance-motion-help" class="desk-appearance-hint"
        >Saved to your account and shown on every screen.</span
      >
      <label
        v-for="id in presetIds"
        :key="id"
        class="desk-appearance-preset"
        :data-checked="preset === id"
      >
        <input
          type="radio"
          name="settings-motion-preset"
          :value="id"
          :checked="preset === id"
          :aria-checked="preset === id"
          :aria-labelledby="`desk-motion-${id}-name`"
          :aria-describedby="`desk-motion-${id}-blurb`"
          @change="queue({ motionPreset: id })"
        />
        <span class="motion-thumb" :data-preset="id" aria-hidden="true">
          <BackgroundScene v-if="isScene(id)" :id="id" thumb />
        </span>
        <span class="desk-appearance-text">
          <span :id="`desk-motion-${id}-name`" class="desk-appearance-name">{{
            PRESETS[id].label
          }}</span>
          <span :id="`desk-motion-${id}-blurb`" class="desk-appearance-blurb">{{
            PRESETS[id].blurb
          }}</span>
        </span>
      </label>
    </div>

    <p v-if="motion && isScene(preset)" class="desk-appearance-hint">
      {{
        preset === 'daylight'
          ? 'Daylight has its own sky colours.'
          : 'This background takes its colour from Background colour.'
      }}
    </p>
    <div
      v-else-if="motion && !dark"
      class="desk-appearance-group desk-appearance-colours"
      role="radiogroup"
      aria-label="Motion colour"
      :aria-disabled="preset === 'none' ? 'true' : undefined"
    >
      <button
        v-for="(s, i) in MOTION_SWATCHES"
        :key="s.id"
        type="button"
        role="radio"
        class="desk-appearance-swatch"
        :style="{ '--swatch': s.hex }"
        :aria-label="SWATCH_NAMES[s.id]"
        :title="SWATCH_NAMES[s.id]"
        :aria-checked="colour === s.hex"
        :tabindex="s.hex === focusHex ? 0 : -1"
        :disabled="preset === 'none'"
        @click="queue({ motionColour: s.hex })"
        @keydown="onSwatchKey($event, i)"
      ></button>
      <label class="desk-appearance-custom">
        <input
          type="color"
          aria-label="Custom colour"
          :value="colour"
          :disabled="preset === 'none'"
          @input="preview({ motionColour: ($event.target as HTMLInputElement).value })"
          @change="queue({ motionColour: ($event.target as HTMLInputElement).value })"
        />
        <span>Custom</span>
      </label>
      <p v-if="preset === 'none'" class="desk-appearance-hint">Applies when a motion is on.</p>
    </div>

    <div v-if="motion" class="desk-appearance-switches">
      <button
        v-if="design.glass"
        type="button"
        role="switch"
        class="desk-appearance-switch"
        aria-label="Translucent panels"
        :aria-checked="translucent"
        @click="queue({ panelsTranslucent: !translucent })"
      >
        <span class="desk-appearance-track" aria-hidden="true"></span>
        <span>Translucent panels</span>
      </button>
      <button
        type="button"
        role="switch"
        class="desk-appearance-switch"
        aria-label="Pause background motion"
        :aria-checked="paused"
        @click="queue({ motionPaused: !paused })"
      >
        <span class="desk-appearance-track" aria-hidden="true"></span>
        <span>Pause background motion</span>
      </button>
    </div>

    <p v-if="motion && !design.glass" class="desk-appearance-hint">This design has solid panels.</p>

    <label v-if="motion && design.glass && translucent" class="desk-appearance-slider">
      <span>Panel opacity</span>
      <input
        type="range"
        min="0"
        max="100"
        step="5"
        aria-label="Panel opacity"
        :aria-valuetext="`${opacity} %`"
        :value="opacity"
        @input="queue({ panelOpacity: Number(($event.target as HTMLInputElement).value) })"
      />
      <output aria-hidden="true">{{ opacity }} %</output>
    </label>
    <p v-if="motion && design.glass && translucent && opacity < 100" class="desk-appearance-hint">
      The background shows through the panels, so text over a busy background can be harder to read.
    </p>

    <div v-if="error" class="desk-appearance-error">
      <p role="alert">{{ error }}</p>
      <Button type="button" variant="secondary" @click="retry">Try again</Button>
    </div>
  </div>
</template>

<style scoped>
.desk-appearance {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.desk-colour-rows {
  grid-template-columns: 1fr;
}
.desk-colour-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}
.desk-colour-label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--target-min);
  min-inline-size: 14rem;
  cursor: pointer;
}
.desk-colour-label input {
  inline-size: var(--target-min);
  block-size: var(--target-min);
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  cursor: pointer;
}
.desk-colour-label input::-webkit-color-swatch-wrapper {
  padding: 0;
}
.desk-colour-label input::-webkit-color-swatch,
.desk-colour-label input::-moz-color-swatch {
  border: 1px solid var(--color-border);
  border-radius: 50%;
}
.desk-colour-label:has(input:focus-visible) {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
/* Accent presets: native radios drawn as round swatches in the preset's own colour (tokens.css
   resolves it from data-accent and data-theme). Selected = ring plus inner rule, not colour alone;
   the name always sits beside the swatch. */
.desk-accent-presets {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  inline-size: 100%;
  margin: 0;
  padding: 0;
  border: 0;
}
.desk-accent-legend {
  inline-size: 100%;
  padding: 0;
  margin-block-end: var(--space-1);
  color: var(--color-fg-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  font-weight: 600;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
}
.desk-accent-preset {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--target-min);
  cursor: pointer;
}
.desk-accent-preset input {
  appearance: none;
  flex: none;
  inline-size: var(--space-6);
  block-size: var(--space-6);
  margin: 0;
  border-radius: 50%;
  background: var(--color-accent);
  cursor: pointer;
}
.desk-accent-preset input:checked {
  outline: 2px solid var(--color-fg);
  outline-offset: 2px;
  box-shadow: inset 0 0 0 var(--space-1) var(--color-accent-fg);
}
.desk-accent-preset input:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.desk-accent-preset input:checked + span {
  font-weight: 600;
}
@media (max-width: 767px) {
  .desk-accent-presets {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .desk-accent-legend {
    grid-column: 1 / -1;
  }
  .desk-accent-preset input {
    inline-size: var(--target-min);
    block-size: var(--target-min);
  }
}
.desk-appearance-hint {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--color-fg-muted);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-appearance-swatch:focus-visible,
.desk-appearance-custom:has(input:focus-visible),
.desk-appearance-switch:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.motion-thumb {
  flex: none;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-field);
}
.desk-appearance-colours {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}
.desk-appearance-colours[aria-disabled='true'] {
  opacity: 0.6;
}
/* Bare round colour buttons (board): 44px, the colour is the whole control. */
.desk-appearance-swatch {
  flex: none;
  inline-size: var(--target-min);
  block-size: var(--target-min);
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 50%;
  background: var(--swatch);
  cursor: pointer;
}
.desk-appearance-swatch[aria-checked='true'] {
  border: 3px solid var(--color-fg);
  box-shadow: 0 0 0 2px var(--color-accent);
}
.desk-appearance-custom {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--target-min);
  cursor: pointer;
}
.desk-appearance-custom input {
  inline-size: var(--target-min);
  block-size: var(--target-min);
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  cursor: pointer;
}
.desk-appearance-custom input::-webkit-color-swatch-wrapper {
  padding: 0;
}
.desk-appearance-custom input::-webkit-color-swatch {
  border: 1px solid var(--color-border);
  border-radius: 50%;
}
.desk-appearance-custom input::-moz-color-swatch {
  border: 1px solid var(--color-border);
  border-radius: 50%;
}
.desk-appearance-slider {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--target-min);
}
.desk-appearance-slider input {
  inline-size: 100%;
  min-block-size: var(--target-min);
  margin: 0;
  accent-color: var(--color-accent);
}
.desk-appearance-slider output {
  min-inline-size: 5ch;
  text-align: end;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.desk-appearance-switches {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-6);
}
.desk-appearance-switch {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--target-min);
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-fg);
  font: inherit;
  cursor: pointer;
}
.desk-appearance-track {
  position: relative;
  flex: none;
  inline-size: var(--space-10);
  block-size: var(--space-6);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface-raised);
}
.desk-appearance-track::after {
  content: '';
  position: absolute;
  inset-block: 2px;
  inset-inline-start: 2px;
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--color-fg-muted);
}
.desk-appearance-switch[aria-checked='true'] .desk-appearance-track {
  background: var(--color-accent);
  border-color: var(--color-accent);
}
.desk-appearance-switch[aria-checked='true'] .desk-appearance-track::after {
  inset-inline-start: auto;
  inset-inline-end: 2px;
  background: var(--color-accent-fg);
}
.desk-appearance-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
}
.desk-appearance-error p {
  margin: 0;
  color: var(--color-critical);
}
</style>

<!-- The card and group styles LookPicker shares with this screen, so not scoped. The group rule
     stays at one class (:where), so .desk-colour-rows and .desk-appearance-colours still win. -->
<style>
:where(.desk-appearance) .desk-appearance-group {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
  gap: var(--space-2);
}
.desk-appearance .desk-appearance-title {
  grid-column: 1 / -1;
  color: var(--color-fg-muted);
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  font-weight: 600;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
}
.desk-appearance .desk-appearance-preset {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--target-min);
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-field);
  cursor: pointer;
}
.desk-appearance .desk-appearance-preset[data-checked='true'] {
  border: 2px solid var(--color-accent);
}
.desk-appearance .desk-appearance-preset input {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.desk-appearance .desk-appearance-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.desk-appearance .desk-appearance-name {
  font-weight: 600;
}
.desk-appearance .desk-appearance-blurb {
  color: var(--color-fg-muted);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-appearance .desk-appearance-preset:has(input:focus-visible) {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
</style>
