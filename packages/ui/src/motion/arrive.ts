/** `v-arrive`: a figure that new data changes turns over, and the light sweeps once across its
 * closest `[data-sweep]` host. A new scope (another month, unit, place) is a different figure. */
import type { Directive } from 'vue';
import { play } from './play.js';

type Figure = string | { value: string; scope: string } | undefined;

const read = (f: Figure) => (typeof f === 'object' ? f : { value: f, scope: '' });
/** Hosts with a sweep still running: two figures changing together give one. */
const sweeping = new WeakSet<Element>();

function sweep(host: Element) {
  if (sweeping.has(host)) return;
  const band = host.querySelector(':scope > .surface-sweep > i');
  if (!band) return;
  const frames = ['-110%', '300%'].map((x) => ({
    transform: `translateX(${x}) skewX(-18deg)`,
    opacity: 1,
  }));
  const animation = play(band, frames, '--motion-slow', { easing: 'linear' });
  if (!animation) return;
  sweeping.add(host);
  const done = () => sweeping.delete(host);
  void animation.finished.then(done, done);
}

export const vArrive: Directive<HTMLElement, Figure> = {
  updated(el, { value, oldValue }) {
    const now = read(value);
    const before = read(oldValue as Figure);
    if (now.value === undefined || before.value === undefined) return;
    if (now.value === before.value || now.scope !== before.scope) return;
    // Inert figures are stale (another month is loading): what changes in them is not news.
    if (el.closest('[inert]')) return;
    const turn = ['90deg', '0deg'].map((a) => ({ transform: `perspective(600px) rotateX(${a})` }));
    play(el, turn, '--motion-base');
    const host = el.closest('[data-sweep]');
    if (host) sweep(host);
  },
};
