/** Stock removals the Stocks tab has hidden but the server may still list (spec 008, T059). Module-level
 * because the undo toast is teleported to body and outlives a route change. `pending`: the toast is
 * open, no DELETE sent. `gone`: the DELETE succeeded, but an older board read may still list the id. */
import { reactive } from 'vue';

const pending = reactive(new Set<string>());
// ponytail: if another device re-adds a removed company before any board without it is read here, it
// stays hidden until the page reloads; expire `gone` ids by age if that matters.
const gone = reactive(new Set<string>());

export const isPending = (id: string) => pending.has(id);
export const isGone = (id: string) => gone.has(id);
export const markRemoved = (id: string) => void pending.add(id);
export const restore = (id: string) => {
  pending.delete(id);
  gone.delete(id);
};
/** The DELETE succeeded (or was a 404). */
export const sent = (id: string) => {
  pending.delete(id);
  gone.add(id);
};
export const visible = <T extends { id: string }>(listings: T[]): T[] =>
  listings.filter((l) => !pending.has(l.id) && !gone.has(l.id));
/** A board straight from the server: forget removals it no longer lists. */
export const reconcile = (listings: { id: string }[]) => {
  const ids = new Set(listings.map((l) => l.id));
  for (const id of [...gone]) if (!ids.has(id)) gone.delete(id);
};
export const resetStockRemovals = () => {
  pending.clear();
  gone.clear();
};
