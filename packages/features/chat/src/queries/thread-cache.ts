import { batch, type Setter, untrack } from "solid-js";
import type { HistoryPager } from "../model/history.ts";
import type { OptimisticHistoryState } from "../model/optimistic-history.ts";
import { hasUnsettledPrefix } from "../model/optimistic-history.ts";
import { forget, planEviction, sync, touch, type ThreadOrder } from "../model/threadLru.ts";
import { rowsWeight } from "../model/threadWeight.ts";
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
  /** What the hidden threads may weigh together (`threadWeight.ts`). */
  weightLimit: number;
  workspace: () => string | null;
  active: () => string | null;
  /** Visible elsewhere (subtask cells, live turns, pending permissions): mounted by the shell. */
  protectedSessions?: () => Iterable<string>;
  /** Keys `${workspace}/${id}`, as `thread-stream.ts` writes them. */
  live: () => ReadonlySet<string>;
  loading: () => string | null;
  reading: ReadonlySet<string>;
  threads: () => Readonly<Record<string, H>>;
  setThreads: Setter<Record<string, H>>;
  /** The threads kept for the workspaces that are not open (`workspaceThreads`). */
  saved: Map<string, Record<string, H>>;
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
  /** A thread that must outlive a workspace change: its turn runs or its own send is not settled. */
  const held = (workspace: string, id: string, thread: H | undefined) =>
    deps.live().has(`${workspace}/${id}`) || (thread?.optimistic?.length ?? 0) > 0 || hasUnsettledPrefix(thread);
  /** Built once per plan: the shell's protected list is read a single time. */
  const protection = () => {
    const shown = new Set(deps.protectedSessions?.() ?? []), workspace = deps.workspace(), active = deps.active(), loading = deps.loading();
    return (id: string, thread: H | undefined) =>
      id === "" || id === active || id === loading || deps.reading.has(id) || shown.has(id)
      || (workspace !== null && held(workspace, id, thread)) || (thread?.optimistic?.length ?? 0) > 0 || hasUnsettledPrefix(thread)
      || (deps.tail()[id]?.length ?? 0) > 0 || !!thread?.vivo.some(row => (row.preguntas?.length ?? 0) > 0);
  };
  /** Frees only the heavy painted state of `id`: never the sidebar rows, tabs or drafts. */
  const release = (id: string, painted: boolean) => {
    deps.pagers.get(id)?.close();
    deps.pagers.delete(id);
    deps.projects.delete(id);
    deps.dropAssistant(id);
    deps.dropFlags(id);
    if ((untrack(deps.tail)[id]?.length ?? 0) === 0) deps.setTail(all => without(all, id));
    if (painted) deps.setThreads(all => without(all, id) as Record<string, H>);
    released.add(id);
  };
  const pick = (workspace: string, threads: Readonly<Record<string, H>>) =>
    Object.fromEntries(Object.entries(threads).filter(([id, thread]) => held(workspace, id, thread))) as Record<string, H>;
  return {
    /** The thread was shown now (a cache hit): it becomes the newest. */
    touch: (id: string | null) => { if (id) order = touch(order, id); },
    /** A full read of `id` was accepted: newest, and complete again. */
    loaded: (id: string) => { order = touch(order, id); released.delete(id); },
    /** Releases the hidden, unprotected threads beyond the capacity, oldest first. */
    prune: (): string[] => untrack(() => {
      const threads = deps.threads();
      const active = deps.active();
      if (active && active in threads) order = touch(order, active);
      order = sync(order, Object.keys(threads));
      const isProtected = protection();
      const protectedIds = new Set(order.filter(id => isProtected(id, threads[id])));
      const victims = planEviction({
        order, protectedIds, capacity: deps.capacity,
        budget: { limit: deps.weightLimit, weightOf: id => rowsWeight(threads[id].base) + rowsWeight(threads[id].vivo) },
      });
      if (victims.length === 0) return victims;
      deps.flush();
      batch(() => { for (const id of victims) release(id, true); });
      order = forget(order, victims);
      return victims;
    }),
    /**
     * Leaving `previous`: it and every saved workspace keep only their held threads; every pager
     * stops (`close` only cancels reads in flight, the pager stays usable), and each id no
     * workspace keeps loses its pager and side maps. The rows stay until `activateWorkspace`.
     */
    leave: (previous: string | null) => untrack(() => {
      const threads = deps.threads(), purged: string[] = [];
      for (const [workspace, saved] of deps.saved) {
        if (workspace === previous) continue;
        const kept = pick(workspace, saved);
        purged.push(...Object.keys(saved).filter(id => !(id in kept)));
        if (Object.keys(kept).length === 0) deps.saved.delete(workspace); else deps.saved.set(workspace, kept);
      }
      const kept = previous ? pick(previous, threads) : {};
      if (previous && Object.keys(kept).length > 0) deps.saved.set(previous, kept); else if (previous) deps.saved.delete(previous);
      const keep = new Set([...deps.saved.values()].flatMap(Object.keys));
      for (const pager of deps.pagers.values()) pager.close();
      const gone = [...new Set([...deps.pagers.keys(), ...Object.keys(threads), ...purged])].filter(id => id !== "" && !keep.has(id));
      batch(() => { for (const id of gone) release(id, false); });
      order = [];
    }),
    /**
     * A write for a released thread that no full read has brought back must not paint a partial
     * copy (no history `base`), even when its turn runs again: the open tab, or the panel that
     * shows it, reads it complete.
     */
    blocks: (id: string, workspace: string | null) => untrack(() => {
      if (!released.has(id)) return false;
      if (workspace && workspace !== deps.workspace()) return !(id in (deps.saved.get(workspace) ?? {}));
      return id !== deps.active() && !(id in deps.threads());
    }),
    /** The service restarted: the order rebuilds from the rows; released ids stay released. */
    reset: () => { order = []; },
    clear: () => { order = []; released.clear(); },
  };
}
