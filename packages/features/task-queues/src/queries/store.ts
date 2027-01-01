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
  // Queues whose last save failed: the hand holds what the engine does not.
  const unsaved = new Set<string>();
  // Written during a first turn, before its task has an id: by provisional id, once the person looks elsewhere.
  const waiting = new Map<string, Encolado[]>();
  let nascent: string | null = null;
  let epoch = 0, readRevision = 0, disposed = false, hydrating = false;
  const currentScope = () => untrack(deps.scope);
  const current = (scope: QueueScope) => {
    const now = currentScope();
    return !disposed && now.workspace === scope.workspace && now.generation === scope.generation;
  };
  // Without the project: a task moved to another one keeps what this window has seen of its queue.
  const keyOf = (scope: QueueScope & { session: string }) => JSON.stringify([scope.workspace, scope.session]);
  function persist(scope: QueueScope & { session: string }, queued: Encolado[]) {
    if (disposed) return Promise.resolve();
    const key = keyOf(scope);
    const snapshot = queued.slice();
    const seen = known.get(key) ?? new Map<string, Encolado>();
    // Taken now: by the time the read answers, the person may be looking at another organization.
    const route = deps.route?.(scope);
    known.set(key, seen);
    // The engine replaces the whole queue: what it queued by itself, or another window did, has to go back in.
    const save = async () => {
      const stored = await deps.readQueue(scope, true, route);
      const merged = mergeQueue(seen, snapshot, stored);
      // What gets in between that read and this write, only the engine can keep: it is told what was seen. It says
      // so with a `queue` notice. An engine that does not know `known` ignores it, hence the read.
      await deps.writeQueue(scope, merged, route, [...new Set([...seen.keys(), ...stored.map((item) => item.id)])]);
      for (const item of snapshot) seen.set(item.id, item);
      if (merged.length !== snapshot.length || merged.some((item, i) => item.id !== snapshot[i].id)) behind.add(key);
    };
    const run = () => save().then(() => { unsaved.delete(key); }, (error) => { unsaved.add(key); throw error; });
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
  /** Puts a queue in hand without saving it. What was queued while it was on its way goes behind it, and is saved. */
  function show(session: string, queued: Encolado[]) {
    const early = untrack(owner) === null ? untrack(items).filter((item) => !queued.some((row) => row.id === item.id)) : [];
    hydrating = true;
    try {
      batch(() => { setItems(queued); setOwner(session); });
    } finally {
      hydrating = false;
    }
    if (early.length) setItems([...queued, ...early]);
  }
  /**
   * `fromEngine`: waits for what the engine has. Without it, the copy in memory shows at once and the engine's
   * follows. An engine that does not answer leaves the copy in hand: an empty hand would save as "all removed".
   */
  async function openSession(session: string, project: string, isCurrent: () => boolean = () => true, fromEngine = false): Promise<void> {
    const scope = { ...currentScope(), session, project }, key = keyOf(scope), requestEpoch = epoch, revision = ++readRevision;
    const live = () => current(scope) && currentScope().session === session && currentScope().project === project && requestEpoch === epoch && revision === readRevision && isCurrent();
    const copy = saved.get(session);
    if (copy && !fromEngine) {
      if (!live()) return;
      show(session, copy.items);
      void openSession(session, project, isCurrent, true).catch(() => {});
      return;
    }
    try {
      // A reread waits for this window's saves, and one started while it reads is newer than what it brings.
      const saving = writes.get(key);
      if (saving) await saving.catch(() => {});
      // Over a copy, only the engine itself is newer: never a stored answer, nor a read that left before its notice.
      const queued = await deps.readQueue(scope, copy ? "awake" : undefined);
      if (!live()) return;
      if (writes.has(key)) {
        if (untrack(owner) === session) return void behind.add(key);
        return await openSession(session, project, isCurrent, true);
      }
      const kept = unsaved.has(key) ? saved.get(session)?.items : undefined;
      const shown = kept ? mergeQueue(known.get(key) ?? new Map(), kept, queued) : queued;
      known.set(key, new Map(queued.map((item) => [item.id, item])));
      show(session, shown);
      if (kept) {
        // Saved again, and then read again: that save may have arrived with only its answer lost.
        behind.add(key);
        void persist(scope, shown).catch(() => {});
      }
    } catch (error) {
      const memory = saved.get(session);
      if (!live()) throw error;
      if (memory) {
        if (untrack(owner) !== session) show(session, memory.items);
        return;
      }
      // Never read: nothing here says the person removed what the engine has.
      known.delete(key);
      setOwner(session);
      if (!untrack(items).length) saved.delete(session);
      throw error;
    }
  }
  function detach() {
    readRevision++;
    const left = untrack(items);
    if (nascent && untrack(owner) === null && left.length) waiting.set(nascent, left);
    nascent = null;
    batch(() => { setOwner(null); setItems([]); setEditing(false); });
  }
  /** The task born as `provisional` has its id: what was queued during its first turn goes to it, in view or not. */
  function born(provisional: string, session: string, project: string) {
    const early = waiting.get(provisional);
    if (!early || !waiting.delete(provisional)) return;
    if (untrack(owner) === session) { setItems((queued) => [...early, ...queued]); return; }
    const queued = [...early, ...(saved.get(session)?.items ?? [])];
    saved.set(session, { project, items: queued });
    void write({ ...currentScope(), session, project }, queued);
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

  // What joins a queue the engine holds waits with it (`load_queue` marks it on the next read).
  function enqueue(message: Encolado, front = false) {
    return setItems(queued => {
      if (untrack(owner) === null && !currentScope().session) nascent = deps.unborn?.() ?? null;
      for (const seen of known.values()) seen.delete(message.id);
      const item = queued.some(row => row.held) ? { ...message, held: true } : message;
      return front ? [item, ...queued] : [...queued, item];
    });
  }
  /** Encola para `session` esté en mano o no (p. ej. panel inline): actualiza `saved` y guarda con `write()`. */
  function enqueueFor(session: string, project: string, message: Encolado) {
    if (untrack(owner) === session) { enqueue(message); return; }
    for (const seen of known.values()) seen.delete(message.id);
    const prev = saved.get(session)?.items ?? [];
    const item = prev.some(row => row.held) ? { ...message, held: true } : message;
    const queued = [...prev, item];
    saved.set(session, { project, items: queued });
    void write({ ...currentScope(), session, project }, queued);
  }

  return {
    items, owner, editing,
    saved: (session: string): Readonly<Saved> | undefined => saved.get(session),
    openSession, detach, remove, sent,
    /** `at`: the workspace it was asked in, when that was before now. */
    persist: (session: string, project: string, queued: Encolado[], at: Pick<QueueScope, "workspace" | "generation"> = currentScope()) =>
      persist({ workspace: at.workspace, generation: at.generation, session, project }, queued),
    adopt: (session: string) => { nascent = null; return setOwner(session); }, born,
    /** On opening, asks the engine to dispatch what is in hand. Opening never starts a machine that is off. */
    handOver: (session: string, project: string) => {
      const scope = { ...currentScope(), session, project };
      return deps.asleep?.(scope) || untrack(owner) !== session ? Promise.resolve() : persist(scope, untrack(items));
    },
    editMode: (value: boolean) => setEditing(value),
    enqueue,
    enqueueFor,
    edit: (id: string, text: string, mentions?: TaskMention[]) => setItems(queued => queued.map(item => item.id === id ? { ...item, text, task_mentions: mentions ?? editMentions(item, text) } : item)),
    prioritize: (id: string) => setItems(queued => { const item = queued.find(row => row.id === id); return item ? [item, ...queued.filter(row => row.id !== id)] : queued; }),
    workspaceChanged: () => { epoch++; saved.clear(); known.clear(); behind.clear(); unsaved.clear(); waiting.clear(); nascent = null; },
    dispose: () => { disposed = true; epoch++; },
  };
}
