import { defineStory } from '../stories.js';

export default defineStory({
  title: 'BackgroundMotion',
  purpose: 'the one ambient background layer',
  variants: [
    { name: 'none', props: {} },
    { name: 'aurora', props: {} },
    { name: 'grid', props: {} },
    { name: 'particles', props: {} },
    { name: 'grain', props: {} },
    { name: 'event-horizon', props: {} },
    { name: 'daylight', props: {} },
    { name: 'dunes', props: {} },
    { name: 'tide', props: {} },
    { name: 'city-lights', props: {} },
    { name: 'contours', props: {} },
    { name: 'drizzle', props: {} },
  ],
  states: [
    { name: 'animating', props: {} },
    { name: 'paused', props: {} },
  ],
  usage: '<BackgroundMotion />',
});
