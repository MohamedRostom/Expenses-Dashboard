/** Runs an animation for a motion token. At 0ms (reduced motion) or without `el.animate`, nothing. */
export function play(
  el: Element,
  frames: Keyframe[],
  token: '--motion-fast' | '--motion-base' | '--motion-slow',
  opts: { easing?: string; delay?: number; fill?: FillMode } = {},
): Animation | undefined {
  const style = getComputedStyle(el);
  const value = style.getPropertyValue(token).trim();
  // A minifier may rewrite 200ms as .2s.
  const duration = parseFloat(value) * (value.endsWith('ms') ? 1 : 1000);
  if (!duration || !el.animate) return undefined;
  const easing = style.getPropertyValue('--ease-standard').trim() || 'ease';
  return el.animate(frames, { duration, easing, ...opts });
}
