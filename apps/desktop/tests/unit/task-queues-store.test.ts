import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { createTaskQueues, type QueueScope } from "../../../../packages/features/task-queues/src/index.ts";
import type { Encolado } from "../../../../packages/features/chat/src/index.ts";
const message = (id: string, text = id): Encolado => ({ id, text, provider: "codex", model: null, effort: null, permission_mode: null, attachments: [] });
function fixture(read: (scope: QueueScope) => Promise<Encolado[]> = async () => []) {
  return createRoot(dispose => {
    const [scope, setScope] = createSignal<QueueScope>({ workspace: "A", generation: 1, session: "s1", project: "p1" });
    const writes: { scope: QueueScope; items: Encolado[] }[] = [], failures: unknown[] = [];
    const queue = createTaskQueues({ scope, readQueue: read, writeQueue: async (scope, items) => { writes.push({ scope, items }); }, onSaveFailure: error => { failures.push(error); } });
    return { queue, scope, setScope, writes, failures, dispose };
  });
}
test("detach empties hand without overwriting departed session", async () => {
  const f = fixture(); await f.queue.openSession("s1", "p1"); f.queue.enqueue(message("a"));
  const writes = f.writes.length; f.queue.detach(); assert.equal(f.writes.length, writes);
  assert.deepEqual(f.queue.saved("s1")?.items.map(item => item.id), ["a"]); f.dispose();
});
test("the memory copy of a disk queue takes precedence when the task is reopened", async () => {
  let reads = 0; const f = fixture(async () => { reads++; return [message("disk")]; });
  await f.queue.openSession("s1", "p1"); f.queue.enqueue(message("fresh")); f.queue.detach();
  await f.queue.openSession("s1", "p1"); assert.equal(reads, 1); assert.deepEqual(f.queue.items().map(item => item.id), ["disk", "fresh"]); f.dispose();
});
test("old same-workspace task reopen cannot replace a fresh read", async () => {
  const resolves: ((rows: Encolado[]) => void)[] = [];
  const f = fixture(() => new Promise(done => resolves.push(done)));
  const old = f.queue.openSession("s1", "p1"); f.queue.detach();
  f.setScope({ ...f.scope(), session: "s2" }); f.queue.detach(); f.setScope({ ...f.scope(), session: "s1" });
  const fresh = f.queue.openSession("s1", "p1"); resolves[0]([message("obsolete")]); await old;
  resolves[1]([message("fresh")]); await fresh; assert.deepEqual(f.queue.items().map(item => item.id), ["fresh"]); f.dispose();
});
test("accepted queued saves survive view disposal without accepting new work", async () => {
  const pending: (() => void)[] = [];
  const queue = createRoot(() => createTaskQueues({ scope: () => ({ workspace: "A", generation: 1, session: null, project: "p1" }), readQueue: async () => [], writeQueue: async () => new Promise<void>(done => pending.push(done)), onSaveFailure: () => {} }));
  const first = queue.persist("s1", "p1", [message("old")]), second = queue.persist("s1", "p1", [message("new")]);
  queue.dispose(); await queue.persist("s1", "p1", [message("late")]); pending[0](); await first; await Promise.resolve(); assert.equal(pending.length, 2); pending[1](); await second;
});
test("opening or rereading a session from the engine hydrates without writing back", async () => {
  const f = fixture(async () => [message("disk")]);
  await f.queue.openSession("s1", "p1");
  assert.equal(f.writes.length, 0, "initial hydration must not call save_queue");
  await f.queue.openSession("s1", "p1", () => true, true);
  assert.equal(f.writes.length, 0, "engine reread must not call save_queue");
  f.queue.remove("disk");
  assert.equal(f.writes.length, 1, "removing the last item persists the empty queue");
  f.queue.remove("missing");
  assert.equal(f.writes.length, 1, "removing from an already empty queue does not write again");
  f.dispose();
});
test("a failed write superseded by a newer queued write does not trigger onSaveFailure", async () => {
  const settle = () => new Promise<void>(r => setTimeout(r, 0));
  const pending: { resolve: () => void; reject: (err: unknown) => void }[] = [];
  const failures: unknown[] = [];
  const dispose = createRoot(end => {
    const [scope] = createSignal<QueueScope>({ workspace: "A", generation: 1, session: "s1", project: "p1" });
    const queue = createTaskQueues({
      scope,
      readQueue: async () => [],
      writeQueue: () => new Promise<void>((resolve, reject) => pending.push({ resolve, reject })),
      onSaveFailure: error => { failures.push(error); },
    });
    return { queue, end };
  });
  await dispose.queue.openSession("s1", "p1");
  dispose.queue.enqueue(message("a"));
  dispose.queue.enqueue(message("b"));
  assert.equal(pending.length, 1);
  pending[0].reject(new Error("service_busy"));
  await settle();
  assert.equal(failures.length, 0, "superseded failure stays quiet while newer write runs");
  assert.equal(pending.length, 2);
  pending[1].resolve();
  await settle();
  assert.equal(failures.length, 0);
  dispose.queue.enqueue(message("c"));
  assert.equal(pending.length, 3);
  pending[2].reject(new Error("still_busy"));
  await settle();
  assert.equal(failures.length, 1, "latest write failing still notifies the user");
  dispose.end();
});

test("a resend accepted while its task is being reopened keeps the rest of the queue", async () => {
  const f = fixture(async () => [message("a"), message("b")]); await f.queue.openSession("s1", "p1");
  f.queue.detach(); f.setScope({ ...f.scope(), session: "s2" }); f.queue.detach(); f.setScope({ ...f.scope(), session: "s1" });
  f.queue.sent("a", "s1", "p1", true); await new Promise(done => setTimeout(done, 0));
  assert.deepEqual(f.writes.map(write => write.items.map(item => item.id)), [["b"], ["b"]]); f.dispose();
});
