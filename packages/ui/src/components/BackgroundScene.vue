<script setup lang="ts">
// One scene background (dashboard looks): drawn by BackgroundMotion for the chosen preset, and by the
// Settings thumbnails (`thumb`: still, and Daylight at a fixed evening hour). The tinted scenes paint the
// --ground-s* stops declared in BackgroundMotion.vue, over a backdrop of their own.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { contours, drizzle, dunes, lights, skyAt, waves, type SceneId } from '../motion/scenes.js';

const props = defineProps<{ id: SceneId; thumb?: boolean }>();

const clock = () => {
  const d = new Date();
  return d.getHours() + d.getMinutes() / 60;
};
const hours = ref(props.thumb ? 18 : clock());
const sky = computed(() => (props.id === 'daylight' ? skyAt(hours.value) : null));
const skyStyle = computed(() => {
  const s = sky.value;
  if (!s) return undefined;
  const both = (k: keyof typeof s.light) => `light-dark(${s.light[k]}, ${s.dark[k]})`;
  return {
    '--sky-top': both('top'),
    '--sky-mid': both('mid'),
    '--sky-low': both('low'),
    '--sky-sun': both('sun'),
  };
});

// The sky follows the clock: on each minute while the tab is visible, and at once when it returns.
let timer: ReturnType<typeof setTimeout> | undefined;
function tick() {
  clearTimeout(timer);
  if (document.visibilityState === 'hidden') return;
  hours.value = clock();
  timer = setTimeout(tick, 60_000 - (Date.now() % 60_000));
}
const live = props.id === 'daylight' && !props.thumb;
onMounted(() => {
  if (!live) return;
  document.addEventListener('visibilitychange', tick);
  tick();
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  document.removeEventListener('visibilitychange', tick);
});
</script>

<template>
  <div
    class="desk-scene"
    :class="[`desk-scene--${id}`, thumb ? 'desk-scene--thumb' : 'desk-scene--live']"
    :data-scene="id"
    :style="skyStyle"
    aria-hidden="true"
  >
    <div v-if="sky" class="desk-scene__sun" :style="{ left: `${sky.x}%`, top: `${sky.y}%` }" />

    <template v-else-if="id === 'dunes'">
      <div v-for="(layer, i) in dunes()" :key="i" class="desk-scene__dune">
        <svg viewBox="0 0 1200 800" preserveAspectRatio="xMidYMax slice">
          <path :d="layer.d" :style="{ fill: `var(--ground-s${layer.stop})` }" />
        </svg>
      </div>
    </template>

    <template v-else-if="id === 'tide'">
      <div v-for="(band, i) in waves()" :key="i" class="desk-scene__wave">
        <svg viewBox="0 0 2400 400" preserveAspectRatio="none">
          <path :d="band.d" :style="{ fill: `var(--ground-s${band.stop})` }" />
        </svg>
      </div>
    </template>

    <template v-else-if="id === 'city-lights'">
      <i
        v-for="(light, i) in lights()"
        :key="i"
        class="desk-scene__light"
        :style="{
          '--c': light.colour,
          left: `${light.left}%`,
          top: `${light.top}%`,
          inlineSize: `${light.size}cqmax`,
          blockSize: `${light.size}cqmax`,
          opacity: light.opacity,
          animationDuration: `${light.duration}s`,
          animationDelay: `-${light.delay}s`,
        }"
      />
    </template>

    <div v-else-if="id === 'contours'" class="desk-scene__map">
      <svg viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice">
        <path
          v-for="(line, i) in contours()"
          :key="i"
          :d="line.d"
          fill="none"
          :stroke-width="line.width"
          style="stroke: var(--scene-line)"
        />
      </svg>
    </div>

    <template v-else>
      <div v-for="(sheet, i) in drizzle()" :key="i" class="desk-scene__rain">
        <svg viewBox="0 0 1200 800" preserveAspectRatio="none">
          <path :d="sheet.d" :stroke-width="sheet.width" />
        </svg>
      </div>
    </template>
  </div>
</template>

<!-- Unscoped like BackgroundMotion: its pause and reduced-motion rules have to reach these. Animation
     selectors stay under (0,3,0) (:where adds nothing) so the pause rule keeps winning. -->
<style>
.desk-scene {
  position: relative;
  inline-size: 100%;
  block-size: 100%;
  overflow: hidden;
  container-type: size;
  --scene-line: color-mix(
    in srgb,
    var(--ground-tint) calc(var(--scene-line-cap) * 1%),
    var(--ground-base)
  );
}
.desk-scene > * {
  position: absolute;
}
.desk-scene svg {
  display: block;
  inline-size: 100%;
  block-size: 100%;
}

/* The tinted scenes' backdrops: a calm base under the shapes, so depth reads the right way round. */
.desk-scene--dunes {
  background: linear-gradient(var(--ground-s4), var(--ground-base) 60%);
}
.desk-scene--tide,
.desk-scene--city-lights,
.desk-scene--contours {
  background: var(--ground-s4);
}
.desk-scene--drizzle {
  background: linear-gradient(var(--ground-s3), var(--ground-s4));
}

/* Event horizon zeroes the ground cap on :root (tokens.css, its one dark rule); a thumbnail still has to
   show its own scene. */
:root[data-motion='event-horizon'] .desk-scene--thumb {
  --ground-cap: 30;
}

/* Daylight: its own sky, so the background colour does not apply. */
.desk-scene--daylight {
  background: linear-gradient(var(--sky-top), var(--sky-mid) 62%, var(--sky-low));
}
.desk-scene__sun {
  inline-size: 38cqmax;
  block-size: 38cqmax;
  margin: -19cqmax;
  border-radius: 50%;
  background: radial-gradient(
    circle,
    var(--sky-sun) 0 11%,
    color-mix(in srgb, var(--sky-sun) 45%, transparent) 13%,
    transparent 68%
  );
}

.desk-scene__dune {
  inset-block: 0;
  inset-inline-start: 0;
  inline-size: 108%;
}
:where(.desk-scene--live) .desk-scene__dune {
  animation: desk-scene-sway 70s ease-in-out infinite alternate;
}
:where(.desk-scene--live) .desk-scene__dune:nth-child(2n) {
  animation-duration: 48s;
  animation-direction: alternate-reverse;
}

.desk-scene__wave {
  inset-block-end: 0;
  inset-inline-start: 0;
  inline-size: 200%;
  block-size: 70%;
}
.desk-scene__wave:nth-child(2) {
  block-size: 52%;
}
.desk-scene__wave:nth-child(3) {
  block-size: 33%;
}
:where(.desk-scene--live) .desk-scene__wave {
  animation: desk-scene-tide 46s linear infinite;
}
:where(.desk-scene--live) .desk-scene__wave:nth-child(2) {
  animation-duration: 34s;
  animation-direction: reverse;
}
:where(.desk-scene--live) .desk-scene__wave:nth-child(3) {
  animation-duration: 26s;
}

.desk-scene__light {
  border-radius: 50%;
  background: radial-gradient(
    circle,
    var(--c) 55%,
    color-mix(in srgb, var(--c) 60%, transparent) 66%,
    transparent 70%
  );
}
/* Each light has its own duration and delay inline. */
:where(.desk-scene--live) .desk-scene__light {
  animation: desk-scene-lens 24s ease-in-out infinite alternate;
}

.desk-scene__map {
  inset: -8%;
}
:where(.desk-scene--live) .desk-scene__map {
  animation: desk-scene-map 90s ease-in-out infinite alternate;
}

.desk-scene__rain {
  inset-block-start: 0;
  inset-inline: 0;
  block-size: 200%;
  fill: none;
  stroke: var(--scene-line);
  stroke-linecap: round;
}
.desk-scene__rain:nth-child(2) {
  opacity: 0.7;
}
:where(.desk-scene--live) .desk-scene__rain {
  animation: desk-scene-fall 14s linear infinite reverse;
}
:where(.desk-scene--live) .desk-scene__rain:nth-child(2) {
  animation-duration: 9s;
}

/* At thumbnail size a line scaled with its drawing would vanish. */
.desk-scene--thumb path {
  vector-effect: non-scaling-stroke;
}

@keyframes desk-scene-sway {
  to {
    transform: translateX(-7%);
  }
}
@keyframes desk-scene-tide {
  to {
    transform: translateX(-50%);
  }
}
@keyframes desk-scene-lens {
  to {
    transform: translate(5cqw, -7cqh) scale(1.15);
    opacity: 0.55;
  }
}
@keyframes desk-scene-map {
  to {
    transform: translate(-5%, -4%) rotate(2deg);
  }
}
@keyframes desk-scene-fall {
  to {
    transform: translateY(-50%);
  }
}
</style>
