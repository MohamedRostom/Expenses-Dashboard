type MotionToken = '--motion-fast' | '--motion-base' | '--motion-slow';

/** A motion token in milliseconds for `el`; 0 when unset or under reduced motion. */
export function motionMs(el: Element, token: MotionToken | '--motion-stagger'): number {
  const value = getComputedStyle(el).getPropertyValue(token).trim();
  // A minifier may rewrite 200ms as .2s.
  return (parseFloat(value) || 0) * (value.endsWith('ms') ? 1 : 1000);
}

/** Runs an animation for a motion token. At 0ms (reduced motion) or without `el.animate`, nothing. */
export function play(
  el: Element,
  frames: Keyframe[],
  token: MotionToken,
  opts: { easing?: string; delay?: number; fill?: FillMode } = {},
): Animation | undefined {
  const duration = motionMs(el, token);
  if (!duration || !el.animate) return undefined;
  const style = getComputedStyle(el);
  const easing = style.getPropertyValue('--ease-standard').trim() || 'ease';
  return el.animate(frames, { duration, easing, ...opts });
}
