import { batch, createEffect, createSignal, on, untrack } from "solid-js";
import { guardable, type Encolado } from "../../../../ui/src/lib/queue.ts";
import { editMentions, type TaskMention } from "../../../../ui/src/lib/taskMentions.ts";
import type { Saved, TaskQueuesDeps as Dependencies } from "../../../../ui/src/lib/queue.ts";
import { mergeQueue, type QueueScope } from "../model.ts"; export type { QueueScope };
/** Owns the queue in hand and its per-task copies. Nothing here sends: the engine or the person does. */
export function createTaskQueues(deps: Dependencies) {
  const [items, setItems] = createSignal<Encolado[]>([]);
  const [owner, setOwner] = createSignal<string | null>(null);
  const [editing, setEditing] = createSignal(false);
  const saved = new Map<string, Saved>();
  const writes = new Map<string, Promise<unknown>>();
  // What this window has seen of each queue: by comparing, a save tells what it removed from what it never knew.
  const known = new Map<string, Map<string, Encolado>>();
  // Queues whose engine copy holds something the hand does not show yet.
  const behind = new Set<string>();
  let epoch = 0, readRevision = 0, disposed = false, hydrating = false;
  const currentScope = () => untrack(deps.scope);
  const current = (scope: QueueScope) => {
    const now = currentScope();
    return !disposed && now.workspace === scope.workspace && now.generation === scope.generation;
  };
  const keyOf = (scope: QueueScope & { session: string }) => JSON.stringify([scope.workspace, scope.project, scope.session]);
  function persist(scope: QueueScope & { session: string }, queued: Encolado[]) {
    if (disposed) return Promise.resolve();
    const key = keyOf(scope);
    const snapshot = queued.slice();
    const seen = known.get(key) ?? new Map<string, Encolado>();
    // Taken now: by the time the read answers, the person may be looking at another organization.
    const route = deps.route?.(scope);
    known.set(key, seen);
    // The engine replaces the whole queue: what it queued by itself, or another window did, has to go back in.
    const run = async () => {
      const stored = await deps.readQueue(scope, true, route);
      const merged = mergeQueue(seen, snapshot, stored);
      // What gets in between that read and this write, only the engine can keep: it is told what was seen. It says
      // so with a `queue` notice. An engine that does not know `known` ignores it, hence the read.
      await deps.writeQueue(scope, merged, route, [...new Set([...seen.keys(), ...stored.map((item) => item.id)])]);
      for (const item of snapshot) seen.set(item.id, item);
      if (merged.length !== snapshot.length || merged.some((item, i) => item.id !== snapshot[i].id)) behind.add(key);
    };
    const previous = writes.get(key);
    const promise = previous ? previous.then(run, run) : run();
    writes.set(key, promise);
    void promise.then(() => true, () => false).then((stored) => {
      if (writes.get(key) !== promise) return;
      writes.delete(key);
      // A failed save leaves in the hand what the engine does not have: rereading now would erase it.
      if (stored && behind.delete(key) && current(scope) && currentScope().session === scope.session) void openSession(scope.session, scope.project, undefined, true).catch(() => {});
    });
    return promise;
  }
  function write(scope: QueueScope & { session: string }, queued: Encolado[]) {
    if (disposed) return Promise.resolve();
    const key = keyOf(scope);
    const promise = persist(scope, queued);
    return promise.catch(error => {
      if (current(scope) && (!writes.has(key) || writes.get(key) === promise)) deps.onSaveFailure(error, scope);
    });
  }
  createEffect(on([items, owner], ([queued, id], before) => {
    const scope = currentScope();
    if (disposed || !guardable(id, scope.session)) return;
    saved.set(id, { project: scope.project, items: queued });
    if (hydrating) return;
    if (before && before[0].length === 0 && queued.length === 0) return;
    void write({ ...scope, session: id }, queued);
  }));
  async function openSession(session: string, project: string, isCurrent: () => boolean = () => true, fromEngine = false) {
    const scope = { ...currentScope(), session, project }, requestEpoch = epoch, revision = ++readRevision;
    const live = () => current(scope) && currentScope().session === session && currentScope().project === project && requestEpoch === epoch && revision === readRevision && isCurrent();
    try {
      const cached = fromEngine ? undefined : saved.get(session);
      // A reread waits for this window's saves, and one started while it reads is newer than what it brings.
      if (fromEngine) await writes.get(keyOf(scope))?.catch(() => {});
      const queued = cached?.items ?? await deps.readQueue(scope);
      if (!live()) return;
      if (fromEngine && untrack(owner) === session && writes.has(keyOf(scope))) return void behind.add(keyOf(scope));
      if (!cached) known.set(keyOf(scope), new Map(queued.map((item) => [item.id, item])));
      const restored = fromEngine ? undefined : saved.get(session);
      hydrating = true;
      try {
        batch(() => { setItems(restored?.items ?? queued); setOwner(session); });
      } finally {
        hydrating = false;
      }
    } catch (error) {
      if (live()) setOwner(session);
      throw error;
    }
  }
  function detach() {
    readRevision++;
    batch(() => { setOwner(null); setItems([]); setEditing(false); });
  }
  function remove(id: string, session = currentScope().session) {
    if (session) { const queue = saved.get(session); if (queue) saved.set(session, { ...queue, items: queue.items.filter(item => item.id !== id) }); }
    if (session === currentScope().session || session === untrack(owner)) setItems(queued => queued.filter(item => item.id !== id));
  }

  /**
   * El motor ya aceptó este mensaje: sale de la cola y se guarda, esté su tarea en mano o no. Se guarda la copia
   * de la tarea: la cola en mano está vacía mientras se vuelve a abrir. `again` («Enviar de nuevo») guarda otra
   * vez: si el motor se cortó a medio despacho, uno sin `chat_queue_known_v1` le devuelve ese lote en el primero.
   */
  function sent(id: string, session: string, project: string, again = false) {
    const autosaved = session === currentScope().session && session === untrack(owner);
    remove(id, session);
    const kept = saved.get(session);
    if (!kept) return;
    for (let saves = Number(!autosaved) + Number(again); saves > 0; saves--) void persist({ ...currentScope(), session, project }, kept.items).catch(() => {});
  }

  return {
    items, owner, editing,
    saved: (session: string): Readonly<Saved> | undefined => saved.get(session),
    openSession, detach, remove, sent,
    persist: (session: string, project: string, queued: Encolado[]) => persist({ ...currentScope(), session, project }, queued),
    adopt: (session: string) => setOwner(session),
    editMode: (value: boolean) => setEditing(value),
    // What joins a queue the engine holds waits with it (`load_queue` marks it on the next read).
    enqueue: (message: Encolado, front = false) => setItems(queued => {
      for (const seen of known.values()) seen.delete(message.id);
      const item = queued.some(row => row.held) ? { ...message, held: true } : message;
      return front ? [item, ...queued] : [...queued, item];
    }),
    edit: (id: string, text: string, mentions?: TaskMention[]) => setItems(queued => queued.map(item => item.id === id ? { ...item, text, task_mentions: mentions ?? editMentions(item, text) } : item)),
    prioritize: (id: string) => setItems(queued => { const item = queued.find(row => row.id === id); return item ? [item, ...queued.filter(row => row.id !== id)] : queued; }),
    workspaceChanged: () => { epoch++; saved.clear(); known.clear(); behind.clear(); },
    dispose: () => { disposed = true; epoch++; },
  };
}
