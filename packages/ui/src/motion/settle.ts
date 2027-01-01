/** Panels and tiles rise 8px and fade in once per page load, one stagger apart, at most six steps
 * (DESIGN.md Motion). One second after the first, settling is over, so moving around the app never
 * repeats it. */
import { motionMs, play } from './play.js';

let step = 0;
let over = false;

export function settle(el: Element): void {
  if (over) return;
  if (!step) setTimeout(() => (over = true), 1000);
  const delay = Math.min(step++, 5) * motionMs(el, '--motion-stagger');
  play(
    el,
    [
      { opacity: 0, transform: 'translateY(8px)' },
      { opacity: 1, transform: 'none' },
    ],
    '--motion-base',
    // `backwards`, never `both`: a held transform would block the list glide.
    { delay, fill: 'backwards' },
  );
}
