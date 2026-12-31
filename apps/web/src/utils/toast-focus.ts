/** Call while the toast's node is still there (inside `onClose` or `undo`). Null unless the toast
 * holds focus; else a check that focus has not gone to anything else since. */
export function heldByToast(toastId: number): (() => boolean) | null {
  const toast = document.querySelector(`[data-toast-undo="${toastId}"]`)?.closest('.desk-toast');
  if (!toast?.contains(document.activeElement)) return null;
  return () => document.activeElement === document.body || toast.contains(document.activeElement);
}
