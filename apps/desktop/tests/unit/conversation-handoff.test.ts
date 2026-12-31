import assert from "node:assert/strict";
import test from "node:test";
import { batch, createRoot, createSignal } from "solid-js";
import { createConversationHandoff, type ConversationScope } from "../../../../packages/features/conversation-handoff/src/index.ts";
import { createTaskQueues } from "../../../../packages/features/task-queues/src/index.ts";

const scope: ConversationScope = { workspace: "A", generation: 1, project: "p", session: "s", route: { headers: { "x-danil-machine": "m1" } } };
function fixture() {
  return createRoot(dispose => {
    let current = { workspace: scope.workspace, generation: scope.generation }, active = true;
    const stops: ConversationScope[] = [], released: string[] = [], selected: string[] = [], failures: string[] = [];
    const queued = new Map([["one", "queued text"], ["two", "queued text"]]);
    let resolve!: () => void, reject!: (error: unknown) => void;
    const pending = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
    const handoff = createConversationHandoff({ current: () => current,
      runtime: { active: () => active, stop: async captured => { stops.push(captured); await pending; } },
      queue: { message: (_scope, id) => queued.has(id) ? { text: queued.get(id)! } : undefined, select: (_scope, id) => { selected.push(id); return queued.has(id); }, release: (_scope, id) => { released.push(id); },
        failed: (_scope, id) => { failures.push(id); } } });
    return { handoff, stops, released, selected, failures, queued, resolve, reject, move: (workspace: string, generation: number) => { current = { workspace, generation }; },
      idle: () => { active = false; }, activate: () => { active = true; }, dispose: () => { handoff.dispose(); dispose(); } };
  });
}
test("stop intent is immediate with a blocked RPC and duplicate gestures issue one request", async () => {
  const f = fixture(), pending = f.handoff.requestStop(scope);
  assert.equal(f.handoff.view(scope).stopping, true); assert.equal(f.stops.length, 1);
  const second = f.handoff.requestStop(scope); assert.equal(f.stops.length, 1);
  f.resolve(); await Promise.all([pending, second]);
  assert.equal(f.handoff.view(scope).stopping, true); assert.deepEqual(f.released, []);
  f.handoff.observe({ kind: "terminal", scope }); assert.equal(f.handoff.view(scope).stopping, false); f.dispose();
});
test("replacement releases only after terminal and tracks submission through the actual start", async () => {
  const f = fixture(), pending = f.handoff.replaceWithQueued(scope, "one");
  assert.deepEqual(f.handoff.view(scope).pending, { queueItemId: "one", phase: "waiting-close" });
  f.resolve(); await pending; assert.deepEqual(f.released, []);
  f.handoff.observe({ kind: "terminal", scope }); f.handoff.observe({ kind: "terminal", scope });
  assert.deepEqual(f.released, ["one"]);
  f.handoff.observe({ kind: "dispatching", scope, itemIds: ["one"] }); assert.equal(f.handoff.view(scope).pending?.phase, "submitting");
  f.handoff.observe({ kind: "accepted", scope }); assert.equal(f.handoff.view(scope).pending?.phase, "awaiting-start");
  assert.equal(f.queued.get("one"), "queued text");
  f.handoff.observe({ kind: "started", scope }); assert.equal(f.handoff.view(scope).pending, null); f.dispose();
});

 
function integrated() {
  return createRoot(dispose => {
    const [active, setActive] = createSignal(true); let stopAck!: () => void, stopFailure!: (error: unknown) => void;
    let sends = 0;
    const queue = createTaskQueues({ scope: () => scope, readQueue: async () => [], writeQueue: async () => undefined, onSaveFailure: () => assert.fail("unexpected save failure") });
    const handoff = createConversationHandoff({ current: () => scope,
      runtime: { active, stop: async () => new Promise<void>((yes, no) => { stopAck = yes; stopFailure = no; }) },
      queue: { message: (_scope, id) => queue.items().find(item => item.id === id), select: (_scope, id) => { if (!queue.items().some(item => item.id === id)) return false; queue.prioritize(id); return true; },
        // The window sends the chosen item once, on release: there is no queue dispatcher.
        release: (_scope, id) => { sends++; handoff.observe({ kind: "dispatching", scope, itemIds: [id] }); }, failed: () => {} } });
    return { queue, handoff, sends: () => sends, stopAck: () => stopAck(), stopFailure: (error: unknown) => stopFailure(error),
      terminal: () => batch(() => { setActive(false); handoff.observe({ kind: "terminal", scope }); }),
      dispose: () => { handoff.dispose(); queue.dispose(); dispose(); } };
  });
}
for (const order of ["terminal-first", "ack-first"] as const) test(`the explicit send preserves handoff until both facts: ${order}`, async () => {
  const f = integrated(); await f.queue.openSession("s", "p");
  const original = { id: "original", text: "queued message", provider: "codex", model: null, effort: null, permission_mode: null, attachments: [] };
  f.queue.enqueue(original); const pending = f.handoff.replaceWithQueued(scope, original.id);
  assert.equal(f.queue.items()[0], original); assert.equal(f.sends(), 0);
  assert.equal(f.handoff.presentation(scope)?.phase, "waiting-close");
  assert.equal((f.handoff.presentation(scope) as { pendingMessage: unknown }).pendingMessage, original);
  if (order === "terminal-first") { f.terminal(); assert.equal(f.sends(), 0); f.stopAck(); await pending; }
  else { f.stopAck(); await pending; assert.equal(f.sends(), 0); f.terminal(); }
  assert.equal(f.sends(), 1); assert.equal(f.handoff.view(scope).pending?.phase, "submitting");
  assert.deepEqual(f.handoff.presentation(scope), { phase: "submitting", queueItemId: original.id });
  f.handoff.observe({ kind: "accepted", scope }); assert.equal(f.handoff.view(scope).pending?.phase, "awaiting-start");
  f.handoff.observe({ kind: "terminal", scope }); assert.equal(f.sends(), 1); assert.equal(f.handoff.view(scope).pending, null); f.dispose();
});

  
 
  test("changing the replacement after terminal preserves the same pending cancellation barrier", async () => {
  const f = fixture(), first = f.handoff.replaceWithQueued(scope, "one"); f.idle(); f.handoff.observe({ kind: "terminal", scope });
  const second = f.handoff.replaceWithQueued(scope, "two");
  assert.deepEqual(f.released, []); assert.equal(f.stops.length, 1);
  f.resolve(); await Promise.all([first, second]); assert.deepEqual(f.released, ["two"]); f.dispose();
});
for (const order of ["terminal-first", "ack-first"] as const) test(`stopping a submitted successor creates its own cancellation: ${order}`, async () => {
  const f = fixture(); f.idle(); await f.handoff.replaceWithQueued(scope, "one");
  f.handoff.observe({ kind: "dispatching", scope, itemIds: ["one"] }); f.handoff.observe({ kind: "accepted", scope }); f.activate();
  const stopping = f.handoff.requestStop(scope);
  f.handoff.observe({ kind: "started", scope });
  assert.equal(f.handoff.blocked(scope), true); assert.equal(f.handoff.view(scope).pending, null);
  if (order === "terminal-first") { f.idle(); f.handoff.observe({ kind: "terminal", scope }); assert.equal(f.handoff.blocked(scope), true); f.resolve(); await stopping; }
  else { f.resolve(); await stopping; assert.equal(f.handoff.blocked(scope), true); f.idle(); f.handoff.observe({ kind: "terminal", scope }); }
  assert.equal(f.handoff.blocked(scope), false); assert.equal(f.handoff.view(scope).stopping, false);
  assert.deepEqual(f.released, ["one"]); f.dispose();
});

for (const phase of ["submitting", "awaiting-start"] as const) test(`an authoritative terminal before started retires ${phase} without resending the consumed queue item`, async () => {
  const f = fixture(); f.idle(); await f.handoff.replaceWithQueued(scope, "one");
  f.handoff.observe({ kind: "dispatching", scope, itemIds: ["one"] });
  if (phase === "awaiting-start") f.handoff.observe({ kind: "accepted", scope });
  f.handoff.observe({ kind: "terminal", scope });
  assert.equal(f.handoff.view(scope).pending, null); assert.equal(f.handoff.blocked(scope), false);
  assert.deepEqual(f.released, ["one"]); f.handoff.observe({ kind: "accepted", scope });
  assert.equal(f.handoff.presentation(scope), null); f.dispose();
});

test("an engine that does not send the queue keeps the chosen message pending when another turn starts", async () => {
  const f = fixture(), pending = f.handoff.replaceWithQueued(scope, "one");
  f.resolve(); await pending; f.handoff.observe({ kind: "terminal", scope });
  f.handoff.observe({ kind: "started", scope });
  assert.equal(f.handoff.view(scope).pending?.queueItemId, "one"); f.dispose();
});

/** A chosen message whose turn already closed, handed to the engine that sends the queue. */
async function handedToEngine() {
  const f = fixture(); f.idle(); await f.handoff.replaceWithQueued(scope, "one");
  f.handoff.observe({ kind: "dispatching", scope, itemIds: ["one"], by: "engine" });
  return f;
}
test("while the engine takes the message it is still painted; sent by the window, its own bubble paints it", async () => {
  const f = await handedToEngine();
  assert.deepEqual(f.handoff.presentation(scope), { phase: "submitting", queueItemId: "one", pendingMessage: { text: "queued text" } });
  f.queued.delete("one");
  assert.deepEqual(f.handoff.presentation(scope), { phase: "submitting", queueItemId: "one" });
  f.handoff.observe({ kind: "started", scope });
  assert.equal(f.handoff.presentation(scope), null); f.dispose();
});
test("an engine that has the queue released gives the message back to the queue, without a failure", async () => {
  const f = await handedToEngine();
  f.handoff.observe({ kind: "handed-over", scope });
  assert.equal(f.handoff.view(scope).pending, null); assert.equal(f.handoff.blocked(scope), false);
  assert.deepEqual(f.failures, []); assert.deepEqual(f.released, ["one"]); f.dispose();
});
test("an engine that did not answer gives the message back to the queue with its failure, and it can be chosen again", async () => {
  const f = await handedToEngine();
  f.handoff.observe({ kind: "rejected", scope, error: new Error("io") });
  assert.equal(f.handoff.view(scope).pending, null); assert.deepEqual(f.failures, ["one"]);
  await f.handoff.replaceWithQueued(scope, "one"); assert.deepEqual(f.released, ["one", "one"]); f.dispose();
});
test("an engine that refuses to send its queue leaves the same message to the window, released once", async () => {
  const f = await handedToEngine();
  assert.equal(f.handoff.blocked(scope), false);
  f.handoff.observe({ kind: "dispatching", scope, itemIds: ["one"] });
  assert.deepEqual(f.handoff.presentation(scope), { phase: "submitting", queueItemId: "one" });
  f.handoff.observe({ kind: "handed-over", scope });
  assert.equal(f.handoff.view(scope).pending?.phase, "submitting", "what the window sends is not the engine's to give back");
  assert.deepEqual(f.released, ["one"]); f.dispose();
});
test("a message the window could not send can be sent again", async () => {
  const f = fixture(); f.idle(); await f.handoff.replaceWithQueued(scope, "one");
  f.handoff.observe({ kind: "dispatching", scope, itemIds: ["one"] });
  await f.handoff.replaceWithQueued(scope, "one"); assert.deepEqual(f.released, ["one"], "not while it is on its way");
  f.handoff.observe({ kind: "rejected", scope, error: new Error("busy") });
  await f.handoff.replaceWithQueued(scope, "one"); assert.deepEqual(f.released, ["one", "one"]); f.dispose();
});

test("onStopSettled observes the updated barrier synchronously for declined and failed stops", async () => {
  for (const mode of ["declined", "failed"] as const) {
    const observed: { outcome: string; stopping: boolean; hasError: boolean }[] = [];
    const handoff = createConversationHandoff({
      current: () => ({ workspace: scope.workspace, generation: scope.generation }),
      runtime: {
        active: () => true,
        stop: async () => {
          if (mode === "failed") throw new Error("stop boom");
          return false;
        },
        onStopSettled: (settledScope, outcome) => {
          const view = handoff.view(settledScope);
          observed.push({ outcome, stopping: view.stopping, hasError: view.error !== null });
        },
      },
      queue: { message: () => undefined, select: () => false, release: () => {}, failed: () => {} },
    });
    await handoff.requestStop(scope);
    assert.deepEqual(observed, [{ outcome: mode, stopping: false, hasError: mode === "failed" }]);
    handoff.dispose();
  }
});
