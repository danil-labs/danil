import { batch, type Setter, untrack } from "solid-js";
import type { HistoryPager } from "../model/history.ts";
import type { OptimisticHistoryState } from "../model/optimistic-history.ts";
import { hasUnsettledPrefix } from "../model/optimistic-history.ts";
import { forget, planEviction, sync, touch, type ThreadOrder } from "../model/threadLru.ts";
import type { Msg } from "../screens/Chat.tsx";

type Thread = OptimisticHistoryState & { base: Msg[]; vivo: Msg[] };
const without = <T,>(all: Readonly<Record<string, T>>, id: string) => {
  if (!(id in all)) return all;
  const { [id]: _, ...rest } = all;
  return rest;
};

/** What `threads-store-core.ts` hands over so a hidden thread can be released and recognized. */
export type ThreadCacheDeps<H extends Thread> = {
  capacity: number;
  workspace: () => string | null;
  active: () => string | null;
  /** Visible elsewhere (split cells, delegated subtasks, pending permissions): mounted by the shell. */
  protectedSessions?: () => Iterable<string>;
  /** Keys `${workspace}/${id}`, as `thread-stream.ts` writes them. */
  live: () => ReadonlySet<string>;
  loading: () => string | null;
  reading: ReadonlySet<string>;
  threads: () => Readonly<Record<string, H>>;
  setThreads: Setter<Record<string, H>>;
  tail: () => Readonly<Record<string, Msg[]>>;
  setTail: Setter<Readonly<Record<string, Msg[]>>>;
  /** Removes `id` from the per-thread history flags (older, recent, older status). */
  dropFlags: (id: string) => void;
  pagers: Map<string, Pick<HistoryPager<unknown>, "close">>;
  projects: Map<string, string>;
  dropAssistant: (id: string) => void;
  flush: () => void;
};

/**
 * The LRU of painted threads: which hidden thread to release and when an id was released.
 * Runs only on explicit transitions (accepting a read, finishing a turn, saving a workspace).
 */
export function createThreadCache<H extends Thread>(deps: ThreadCacheDeps<H>) {
  let order: ThreadOrder = [];
  const released = new Set<string>();
  const isProtected = (id: string, thread = deps.threads()[id]) => {
    if (id === "" || id === deps.active() || id === deps.loading() || deps.reading.has(id)) return true;
    const workspace = deps.workspace();
    if (workspace && deps.live().has(`${workspace}/${id}`)) return true;
    if ((deps.tail()[id]?.length ?? 0) > 0 || (thread?.optimistic?.length ?? 0) > 0 || hasUnsettledPrefix(thread)) return true;
    if (thread?.vivo.some(row => (row.preguntas?.length ?? 0) > 0)) return true;
    for (const other of deps.protectedSessions?.() ?? []) if (other === id) return true;
    return false;
  };
  /** Frees only the heavy painted state of `id`: never the sidebar rows, tabs or drafts. */
  const release = (id: string, painted = true) => {
    deps.pagers.get(id)?.close();
    deps.pagers.delete(id);
    deps.projects.delete(id);
    deps.dropAssistant(id);
    deps.dropFlags(id);
    if ((untrack(deps.tail)[id]?.length ?? 0) === 0) deps.setTail(all => without(all, id));
    if (painted) deps.setThreads(all => without(all, id) as Record<string, H>);
    released.add(id);
  };
  return {
    /** The thread was read or shown now: it is the newest. */
    touch: (id: string) => { if (id) order = touch(order, id); released.delete(id); },
    /** Releases the hidden, unprotected threads beyond the capacity, oldest first. */
    prune: (): string[] => untrack(() => {
      const threads = deps.threads();
      const active = deps.active();
      if (active && active in threads) order = touch(order, active);
      order = sync(order, Object.keys(threads));
      const protectedIds = new Set(order.filter(id => isProtected(id, threads[id])));
      const victims = planEviction({ order, protectedIds, capacity: deps.capacity });
      if (victims.length === 0) return victims;
      deps.flush();
      batch(() => { for (const id of victims) release(id); });
      order = forget(order, victims);
      return victims;
    }),
    /**
     * Leaving the workspace: every pager stops, and each id not `kept` (saved for a live turn)
     * loses its pager and side maps. The painted rows stay until `activateWorkspace` replaces them.
     */
    leave: (kept: ReadonlySet<string>) => untrack(() => {
      for (const pager of deps.pagers.values()) pager.close();
      const gone = [...new Set([...deps.pagers.keys(), ...Object.keys(deps.threads())])].filter(id => id !== "" && !kept.has(id));
      batch(() => { for (const id of gone) release(id, false); });
      order = [];
    }),
    /** A late streaming fact for a released, unprotected thread must not repaint a partial copy. */
    blocks: (id: string) => released.has(id) && !untrack(() => isProtected(id)),
    clear: () => { order = []; released.clear(); },
  };
}
