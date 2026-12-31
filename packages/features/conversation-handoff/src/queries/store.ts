import { batch, createSignal } from "solid-js";

import type { ConversationScope, HandoffView, HandoffFact } from "../../../../ui/src/lib/handoff.ts"; export type { ConversationScope, HandoffView, HandoffFact };
import type { HandoffPresentation } from "../../../../ui/src/lib/handoff.ts";
export type { HandoffPresentation };
import type { ConversationHandoffDeps as Dependencies } from "../../../../ui/src/lib/handoff.ts";
const EMPTY: HandoffView = { stopping: false, pending: null, error: null, released: false };
type Barrier = { kind: "in-flight"; promise: Promise<void> } | { kind: "acknowledged" | "declined" } | { kind: "failed"; error: unknown };
type Cancelling = { kind: "cancelling"; scope: ConversationScope; barrier: Barrier; terminal: "unseen" | "observed"; queueItemId: string | null };
type Entry = Cancelling | { kind: "ready" | "awaiting-start"; scope: ConversationScope; queueItemId: string }
  | { kind: "submitting"; scope: ConversationScope; queueItemId: string; error: unknown | null; by?: "engine" };
/** Local cancellation barriers and queue references; execution remains with the runtime. */
export function createConversationHandoff(deps: Dependencies) {
  const entries = new Map<string, Entry>();
  const [revision, setRevision] = createSignal(0);
  let disposed = false;
  const key = (scope: ConversationScope) => JSON.stringify([scope.workspace, scope.generation, scope.project, scope.session]);
  const current = (scope: ConversationScope) => {
    const now = deps.current();
    return !disposed && now.workspace === scope.workspace && now.generation === scope.generation;
  };
  const publish = () => setRevision(value => value + 1);
  const capture = (scope: ConversationScope): ConversationScope => ({ ...scope, route: scope.route ? { headers: { ...scope.route.headers } } : undefined });
  const live = (entry: Entry) => current(entry.scope) && entries.get(key(entry.scope)) === entry;
  function settle(entry: Cancelling) {
    if (!live(entry) || entry.terminal !== "observed" || (entry.barrier.kind !== "acknowledged" && entry.barrier.kind !== "declined")) return;
    batch(() => {
      if (entry.queueItemId) {
        const next: Entry = { kind: "ready", scope: entry.scope, queueItemId: entry.queueItemId };
        entries.set(key(entry.scope), next); publish(); deps.queue.release(next.scope, next.queueItemId);
      } else { entries.delete(key(entry.scope)); publish(); }
    });
  }
  function beginCancellation(scope: ConversationScope, queueItemId: string | null): Promise<void> {
    let finish!: () => void;
    const promise = new Promise<void>(resolve => { finish = resolve; });
    const previous = entries.get(key(scope));
    const entry: Cancelling = { kind: "cancelling", scope: capture(scope), barrier: { kind: "in-flight", promise }, terminal: "unseen", queueItemId };
    let selected = true;
    batch(() => {
      entries.set(key(scope), entry); publish();
      if (queueItemId && !deps.queue.select(entry.scope, queueItemId)) {
        selected = false; if (previous) entries.set(key(scope), previous); else entries.delete(key(scope)); publish();
      }
    });
    if (!selected) { finish(); return promise; }
    void (async () => {
      try {
        const reply = await deps.runtime.stop(entry.scope);
        if (!live(entry)) return;
        const outcome = reply === false ? "declined" : "acknowledged";
        entry.barrier = { kind: outcome }; publish();
        if (reply === false && !entry.queueItemId) { entries.delete(key(entry.scope)); publish(); }
        else settle(entry);
        deps.runtime.onStopSettled?.(entry.scope, outcome);
      } catch (error) {
        if (!live(entry)) return;
        entry.barrier = { kind: "failed", error }; publish();
        if (entry.queueItemId) deps.queue.failed(entry.scope, entry.queueItemId, error);
        deps.runtime.onStopSettled?.(entry.scope, "failed");
      } finally { finish(); }
    })();
    return promise;
  }
  function requestStop(scope: ConversationScope): Promise<void> {
    if (!current(scope)) return Promise.resolve();
    const entry = entries.get(key(scope));
    if (entry?.kind === "cancelling") {
      if (entry.barrier.kind === "in-flight") return entry.barrier.promise;
      if (entry.barrier.kind === "acknowledged") return Promise.resolve();
    }
    if (!deps.runtime.active(scope)) return Promise.resolve();
    // A dispatched handoff is history, not a replacement for this new stop.
    const queued = entry?.kind === "cancelling" || entry?.kind === "ready" ? entry.queueItemId : null;
    return beginCancellation(scope, queued);
  }
  function replaceWithQueued(scope: ConversationScope, id: string): Promise<void> {
    if (!current(scope)) return Promise.resolve();
    const entry = entries.get(key(scope));
    if (entry?.kind === "cancelling" && entry.barrier.kind !== "failed") {
      const completion = entry.barrier.kind === "in-flight" ? entry.barrier.promise : Promise.resolve();
      if (entry.queueItemId === id) return completion;
      batch(() => { if (deps.queue.select(entry.scope, id)) { entry.queueItemId = id; publish(); settle(entry); } });
      return completion;
    }
    const failed = entry?.kind === "submitting" && entry.error !== null;
    if (entry?.kind !== "cancelling" && entry?.queueItemId === id && !failed) return Promise.resolve();
    if (deps.runtime.active(scope)) return beginCancellation(scope, id);
    batch(() => {
      const next: Entry = { kind: "ready", scope: capture(scope), queueItemId: id };
      entries.set(key(scope), next); publish();
      if (deps.queue.select(next.scope, id)) deps.queue.release(next.scope, id);
      else { if (entry) entries.set(key(scope), entry); else entries.delete(key(scope)); publish(); }
    });
    return Promise.resolve();
  }
  function observe(fact: HandoffFact) {
    if (!current(fact.scope)) return;
    const entry = entries.get(key(fact.scope));
    if (!entry) return;
    if (fact.kind === "terminal" && entry.kind === "cancelling") { entry.terminal = "observed"; settle(entry); }
    else if (fact.kind === "terminal" && (entry.kind === "submitting" || entry.kind === "awaiting-start")) { entries.delete(key(entry.scope)); publish(); }
    // From `submitting` too: the engine refused to send its queue and this window sends the message.
    else if (fact.kind === "dispatching" && (entry.kind === "ready" || entry.kind === "submitting") && fact.itemIds.includes(entry.queueItemId)) {
      entries.set(key(entry.scope), { kind: "submitting", scope: entry.scope, queueItemId: entry.queueItemId, error: null, by: fact.by }); publish();
    } else if (fact.kind === "accepted" && entry.kind === "submitting") {
      entries.set(key(entry.scope), { kind: "awaiting-start", scope: entry.scope, queueItemId: entry.queueItemId }); publish();
    } else if (fact.kind === "started" && (entry.kind === "submitting" || entry.kind === "awaiting-start")) { entries.delete(key(entry.scope)); publish(); }
    // The engine took the message before this window released it: nothing is pending, and a late Stop receipt has no turn left.
    else if (fact.kind === "started" && (entry.kind === "ready" || (entry.kind === "cancelling" && entry.terminal === "observed")) && deps.runtime.dispatches?.(entry.scope)) {
      entries.delete(key(entry.scope)); publish();
    } else if (fact.kind === "queue-removed" && entry.queueItemId === fact.queueItemId) {
      if (entry.kind === "cancelling" && entry.barrier.kind !== "failed") { entry.queueItemId = null; settle(entry); }
      else entries.delete(key(entry.scope));
      publish();
    // The engine has the queue released, or did not answer: either way the message is where it was, in the queue.
    } else if ((fact.kind === "handed-over" || fact.kind === "rejected") && entry.kind === "submitting" && entry.by === "engine") {
      entries.delete(key(entry.scope)); publish();
      if (fact.kind === "rejected") deps.queue.failed(entry.scope, entry.queueItemId, fact.error);
    } else if (fact.kind === "rejected" && entry.kind === "submitting" && entry.error === null) {
      entry.error = fact.error; publish(); deps.queue.failed(entry.scope, entry.queueItemId, fact.error);
    }
  }
  function view(scope: ConversationScope): HandoffView {
    revision();
    const entry = current(scope) ? entries.get(key(scope)) : undefined;
    if (!entry) return EMPTY;
    if (entry.kind === "cancelling") return {
      stopping: entry.barrier.kind === "in-flight" || entry.barrier.kind === "acknowledged",
      pending: entry.queueItemId ? { queueItemId: entry.queueItemId, phase: "waiting-close" } : null,
      error: entry.barrier.kind === "failed" ? entry.barrier.error : null, released: false,
    };
    return { stopping: false, pending: { queueItemId: entry.queueItemId, phase: entry.kind === "ready" ? "waiting-close" : entry.kind },
      error: entry.kind === "submitting" ? entry.error : null, released: true };
  }
  function presentation(scope: ConversationScope): HandoffPresentation {
    const state = view(scope), pending = state.pending;
    if (!pending || state.error !== null) return null;
    const entry = entries.get(key(scope)), engine = entry?.kind === "submitting" && entry.by === "engine";
    if (pending.phase !== "waiting-close" && !engine) return { phase: pending.phase, queueItemId: pending.queueItemId };
    const message = deps.queue.message(scope, pending.queueItemId);
    if (engine) return { phase: "submitting", queueItemId: pending.queueItemId, ...(message ? { pendingMessage: message } : {}) };
    return message ? { phase: "waiting-close", pendingMessage: message, queueItemId: pending.queueItemId } : null;
  }
  return { requestStop, replaceWithQueued, observe, view, presentation,
    blocked: (scope: ConversationScope) => { const state = view(scope); return state.stopping || !!state.pending && !state.released; },
    reset: () => { entries.clear(); publish(); }, dispose: () => { disposed = true; entries.clear(); publish(); } };
}
