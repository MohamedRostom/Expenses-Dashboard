/** Calls `tick` on every minute boundary while the tab is visible, and at once when a hidden tab
 * returns. Answers the stop function. */
export function onEachMinute(tick: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        tick();
        wait();
      },
      60_000 - (Date.now() % 60_000),
    );
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') return clearTimeout(timer);
    tick();
    wait();
  };
  document.addEventListener('visibilitychange', onVisibility);
  if (document.visibilityState !== 'hidden') wait();
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
