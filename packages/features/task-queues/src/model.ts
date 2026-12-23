import type { Encolado } from "../../../ui/src/lib/queue.ts";
import type { Machine as FleetMachine } from "../../../ui/src/lib/machine.ts";

/** What an engine announces in `status.service_features` for `get_turn`, `stop_turn_if` and its queue. */
export const QUEUE_FEATURE = "chat_queue_v1";
/** Only an engine with its queue dispatch switched on announces it. */
export const QUEUE_DISPATCH_FEATURE = "chat_queue_dispatch_v1";

export type Route = { headers: Record<string, string> } | undefined;
/** A task and the envelope of its machine (`conversationScope` in `App.tsx`). */
export type EngineScope = { project: string; session: string; route?: Route };
export type Machine = Pick<FleetMachine, "id" | "local" | "features">;
export type { QueueScope } from "../../../ui/src/lib/queue.ts";

/**
 * The queue to save: this window's order and changes over what the engine has now. `known` is what this window
 * has seen of it. Unknown to the window: stays, at the end. Seen and gone from the engine: it went out or another
 * window removed it, so it does not come back.
 */
export function mergeQueue(known: ReadonlyMap<string, Encolado>, mine: readonly Encolado[], stored: readonly Encolado[]): Encolado[] {
  const theirs = new Map(stored.map((item) => [item.id, item]));
  const kept = mine.flatMap((item) => {
    const engine = theirs.get(item.id), before = known.get(item.id);
    if (!engine) return before ? [] : [item];
    return [before && before.text === item.text ? engine : item];
  });
  const held = new Set(mine.map((item) => item.id));
  return [...kept, ...stored.filter((item) => !held.has(item.id) && !known.has(item.id))];
}
