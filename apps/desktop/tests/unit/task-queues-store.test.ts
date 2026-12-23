import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { createTaskQueues, type QueueScope } from "../../../../packages/features/task-queues/src/index.ts";
import type { Encolado } from "../../../../packages/features/chat/src/index.ts";
const settled = () => new Promise<void>(done => setTimeout(done, 0));
const idsOf = (items?: Encolado[]) => items?.map(item => item.id);
const message = (id: string, text = id): Encolado => ({ id, text, provider: "codex", model: null, effort: null, permission_mode: null, attachments: [] });
function fixture(read: (scope: QueueScope) => Promise<Encolado[]> = async () => []) {
  return createRoot(dispose => {
    const [scope, setScope] = createSignal<QueueScope>({ workspace: "A", generation: 1, session: "s1", project: "p1" });
    const writes: { scope: QueueScope; items: Encolado[]; known: string[] }[] = [], failures: unknown[] = [];
    // El motor guarda lo que se le escribe: `read` es lo que tenía al empezar.
    const engine = new Map<string, Encolado[]>(); let failing = 0;
    const queue = createTaskQueues({ scope, readQueue: async (scope) => engine.get(scope.session!) ?? read(scope), writeQueue: async (scope, items, _route, known) => { if (writes.push({ scope, items, known }) === failing) throw new Error("link_down"); engine.set(scope.session!, items); }, onSaveFailure: error => { failures.push(error); } });
    return { queue, scope, setScope, writes, failures, engine, dispose, failOn: (write: number) => { failing = write; } };
  });
}
test("detach empties hand without overwriting departed session", async () => {
  const f = fixture(); await f.queue.openSession("s1", "p1"); f.queue.enqueue(message("a")); await settled();
  const writes = f.writes.length; f.queue.detach(); assert.equal(f.writes.length, writes);
  assert.deepEqual(f.queue.saved("s1")?.items.map(item => item.id), ["a"]); f.dispose();
});
test("the memory copy of a disk queue takes precedence when the task is reopened", async () => {
  let reads = 0; const f = fixture(async () => { reads++; return [message("disk")]; });
  await f.queue.openSession("s1", "p1"); f.queue.enqueue(message("fresh")); await settled(); f.queue.detach();
  const before = reads; await f.queue.openSession("s1", "p1"); assert.equal(reads, before); assert.deepEqual(f.queue.items().map(item => item.id), ["disk", "fresh"]); f.dispose();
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
  f.queue.remove("disk"); await settled();
  assert.equal(f.writes.length, 1, "removing the last item persists the empty queue");
  f.queue.remove("missing"); await settled();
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
  await settle();
  assert.equal(pending.length, 1);
  pending[0].reject(new Error("service_busy"));
  await settle();
  assert.equal(failures.length, 0, "superseded failure stays quiet while newer write runs");
  assert.equal(pending.length, 2);
  pending[1].resolve();
  await settle();
  assert.equal(failures.length, 0);
  dispose.queue.enqueue(message("c"));
  await settle();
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
test("a save keeps what the engine or another window queued meanwhile, and shows it", async () => {
  const f = fixture(); await f.queue.openSession("s1", "p1"); f.queue.enqueue(message("a")); await settled();
  f.engine.set("s1", [message("a"), message("other")]); f.queue.enqueue(message("b")); f.queue.enqueue(message("c")); await settled();
  assert.deepEqual(idsOf(f.engine.get("s1")), ["a", "b", "c", "other"]); assert.deepEqual(idsOf(f.queue.items()), ["a", "b", "c", "other"]); f.dispose();
});
test("a save does not bring back what another window removed or the engine already sent", async () => {
  const f = fixture(); await f.queue.openSession("s1", "p1"); f.queue.enqueue(message("a")); f.queue.enqueue(message("b")); await settled();
  f.engine.set("s1", [message("b")]); f.queue.enqueue(message("c")); f.queue.edit("b", "changed"); await settled();
  assert.deepEqual(f.engine.get("s1")?.map(item => item.text), ["changed", "c"]); assert.deepEqual(idsOf(f.queue.items()), ["b", "c"]); f.dispose();
});
test("removing here still removes, and a message queued again with its id stays", async () => {
  const f = fixture(async () => [message("a"), message("b")]); await f.queue.openSession("s1", "p1");
  f.queue.remove("a"); await settled(); assert.deepEqual(idsOf(f.engine.get("s1")), ["b"]);
  f.queue.enqueue(message("a"), true); await settled(); assert.deepEqual(idsOf(f.engine.get("s1")), ["a", "b"]); f.dispose();
});
test("the queue is not written when its current content could not be read", async () => {
  let down = false; const f = fixture(async () => { if (down) throw new Error("machine_off"); return [message("a")]; });
  await f.queue.openSession("s1", "p1"); down = true; f.queue.remove("a"); await settled();
  assert.equal(f.writes.length, 0); assert.equal(f.failures.length, 1); f.dispose();
});
test("a failed save keeps in hand what the engine does not have, and the next one stores it", async () => {
  const f = fixture(); await f.queue.openSession("s1", "p1"); f.engine.set("s1", [message("other")]);
  f.queue.enqueue(message("b")); f.queue.enqueue(message("c")); f.failOn(2); await settled();
  assert.equal(f.failures.length, 1); assert.deepEqual(idsOf(f.engine.get("s1")), ["b", "other"]); assert.deepEqual(idsOf(f.queue.items()), ["b", "c"]);
  f.queue.enqueue(message("d")); await settled();
  assert.deepEqual(idsOf(f.engine.get("s1")), ["b", "c", "d", "other"]); assert.deepEqual(idsOf(f.queue.items()), ["b", "c", "d", "other"]); f.dispose();
});
test("a save goes where its task was when it was asked for, even if the person moved on while it read", async () => {
  let context = "org-a", answer = () => {}; const used: (string | undefined)[] = [];
  const queue = createRoot(() => createTaskQueues({
    scope: () => ({ workspace: "A", generation: 1, session: null, project: "p1" }), route: () => ({ headers: { context } }), onSaveFailure: () => {},
    readQueue: (_scope, _live, route) => { used.push(route?.headers.context); return new Promise(done => { answer = () => done([]); }); },
    writeQueue: async (_scope, _items, route) => { used.push(route?.headers.context); },
  }));
  const save = queue.persist("s1", "p1", [message("a")]); context = "org-b"; answer(); await save;
  assert.deepEqual(used, ["org-a", "org-a"]);
});
test("a save tells the engine what this window has seen, and not what it queues again", async () => {
  const f = fixture(async () => [message("a"), message("b")]); await f.queue.openSession("s1", "p1");
  f.engine.set("s1", [message("a"), message("b"), message("other")]); f.queue.remove("a"); await settled();
  assert.deepEqual(f.writes.at(-1)?.known.sort(), ["a", "b", "other"]); assert.deepEqual(idsOf(f.engine.get("s1")), ["b", "other"]);
  f.queue.enqueue(message("a")); await settled();
  assert.deepEqual(f.writes.at(-1)?.known.sort(), ["b", "other"]); f.dispose();
});
