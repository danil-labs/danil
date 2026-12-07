/**
 * Recency order of the conversation threads kept in memory, and which of them to release.
 * Pure: no SolidJS, no I/O. `threads-store-core.ts` owns when it runs (see `queries/thread-cache.ts`).
 */

/**
 * How many hidden, unprotected threads stay painted in memory. Mirrors the tab LRU
 * (`RECENT_TASK_LIMIT` in `packages/ui/src/lib/activeView.ts`) without importing `ui`.
 */
export const MAX_CACHED_HIDDEN = 8;

/** Oldest first, newest last. */
export type ThreadOrder = readonly string[];

/** Moves `id` to the newest end; the same array when it already is there. */
export function touch(order: ThreadOrder, id: string): ThreadOrder {
  if (order.at(-1) === id) return order;
  return [...order.filter(other => other !== id), id];
}

/** Removes `ids` from the order; the same array when none of them is in it. */
export function forget(order: ThreadOrder, ids: Iterable<string>): ThreadOrder {
  const drop = new Set(ids);
  if (drop.size === 0 || !order.some(id => drop.has(id))) return order;
  return order.filter(id => !drop.has(id));
}

/**
 * Keeps the order in step with the threads that exist: ids no longer present leave,
 * present ids the order never saw enter as the newest (in the order given).
 */
export function sync(order: ThreadOrder, present: Iterable<string>): ThreadOrder {
  const exists = new Set(present);
  const kept = order.filter(id => exists.has(id));
  const known = new Set(kept);
  const unseen = [...exists].filter(id => !known.has(id));
  if (unseen.length === 0 && kept.length === order.length) return order;
  return [...kept, ...unseen];
}

export type EvictionPlan = {
  order: ThreadOrder;
  /** Never released, and they do not count against `capacity`. */
  protectedIds: ReadonlySet<string>;
  capacity: number;
};

/**
 * The unprotected ids beyond `capacity`, oldest first. Protected ids neither leave nor
 * use a slot: while many are protected the memory overshoots softly, and it drains on
 * a later plan, once they stop being protected.
 */
export function planEviction({ order, protectedIds, capacity }: EvictionPlan): string[] {
  const limit = Math.max(0, Math.floor(capacity));
  const candidates = order.filter(id => !protectedIds.has(id));
  const excess = candidates.length - limit;
  return excess > 0 ? candidates.slice(0, excess) : [];
}
