import type { Session } from "../model/transcript.ts";

const MAX_SAVED_IDLE_THREADS = 8;
const MAX_SAVED_WORKSPACES = 6;
const PREFETCH_TTL_MS = 10_000;
const PREFETCH_MAX = 4;

type CachedThread = { base: readonly unknown[]; vivo: readonly unknown[] };

/**
 * Caché acotado por workspace para hilos recientes y deduplicación de lecturas
 * anticipadas (`prefetch`), fuera del núcleo para mantenerlo bajo el tope R6.
 */
export function createThreadsCache<H extends CachedThread>() {
  const workspaceThreads = new Map<string, Record<string, H>>();
  const touched = new Map<string, number>();
  let touchSeq = 0;

  type PrefetchEntry = { at: number; workspace: string | null; promise: Promise<Session> };
  const prefetched = new Map<string, PrefetchEntry>();
  const prefetchKey = (project: string, id: string) => `${project}\0${id}`;

  const touch = (id: string) => {
    if (id) touched.set(id, ++touchSeq);
  };

  function consumePrefetch(project: string, id: string, workspace: string | null): Promise<Session> | null {
    const key = prefetchKey(project, id);
    const hit = prefetched.get(key);
    if (!hit) return null;
    prefetched.delete(key);
    if (hit.workspace !== workspace || Date.now() - hit.at >= PREFETCH_TTL_MS) return null;
    touch(id);
    return hit.promise;
  }

  function storePrefetch(project: string, id: string, workspace: string | null, start: () => Promise<Session>) {
    const key = prefetchKey(project, id);
    const current = prefetched.get(key);
    if (current && current.workspace === workspace && Date.now() - current.at < PREFETCH_TTL_MS) return;
    if (prefetched.size >= PREFETCH_MAX) {
      const oldest = prefetched.keys().next().value;
      if (oldest !== undefined) prefetched.delete(oldest);
    }
    const promise = start();
    prefetched.set(key, { at: Date.now(), workspace, promise });
    void promise.catch(() => {
      if (prefetched.get(key)?.promise === promise) prefetched.delete(key);
    });
  }

  function saveWorkspace(previous: string, rows: Record<string, H>, live: ReadonlySet<string>) {
    const kept: Record<string, H> = {};
    const idle: [string, H][] = [];
    for (const [id, thread] of Object.entries(rows)) {
      if (live.has(`${previous}/${id}`)) kept[id] = thread;
      else if (id && thread.base.length > 0) idle.push([id, thread.vivo.length > 0 ? { ...thread, vivo: [] } : thread]);
    }
    idle.sort((a, b) => (touched.get(b[0]) ?? 0) - (touched.get(a[0]) ?? 0));
    for (const [id, thread] of idle.slice(0, MAX_SAVED_IDLE_THREADS)) kept[id] = thread;
    workspaceThreads.delete(previous);
    if (Object.keys(kept).length > 0) workspaceThreads.set(previous, kept);
    if (workspaceThreads.size > MAX_SAVED_WORKSPACES) {
      for (const ws of [...workspaceThreads.keys()]) {
        if (workspaceThreads.size <= MAX_SAVED_WORKSPACES) break;
        const saved = workspaceThreads.get(ws);
        if (saved && Object.keys(saved).some((id) => live.has(`${ws}/${id}`))) continue;
        workspaceThreads.delete(ws);
      }
    }
  }

  return {
    workspaces: workspaceThreads,
    touch,
    consumePrefetch,
    storePrefetch,
    clearPrefetch: () => prefetched.clear(),
    saveWorkspace,
  };
}
