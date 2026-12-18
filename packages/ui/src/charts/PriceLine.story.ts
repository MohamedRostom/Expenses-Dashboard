import { defineStory } from '../stories.js';

const label = 'Price over the period';

export default defineStory({
  title: 'PriceLine',
  purpose: 'closing price over a period, min-max scaled',
  variants: [
    { name: 'rising', props: { points: [101, 102.5, 102, 104, 106.2], label } },
    { name: 'falling', props: { points: [106.2, 104, 104.5, 102, 101], label } },
    { name: 'flat', props: { points: [100, 100, 100, 100], label } },
  ],
  states: [
    { name: 'default' },
    { name: 'single', props: { points: [100], label } },
    { name: 'empty', props: { points: [], label } },
  ],
  usage: '<PriceLine :points="closes" label="VOD, last month" />',
});
