import assert from "node:assert/strict";
import test from "node:test";
import { createServiceStream, READ_LIMIT_MS, type ServicePage, type PollRequest, type ServiceFailure } from "../../../../packages/features/service-stream/src/index.ts";
import { createRoot } from "solid-js";
import { createBatchDelivery } from "../../../../packages/features/service-stream/src/index.ts";
import { createThreadsStore } from "../../../../packages/features/chat/src/queries/threads-store.ts";
import { createRouter } from "../../../../packages/features/machines/src/queries/router.ts";
import { Fleet } from "@danil/fleet";
import type { ChatEvent, Session } from "../../../../packages/features/chat/src/index.ts";
import type { PushedBatch } from "../../../../packages/features/service-stream/src/index.ts";

{
const page = (extra: Partial<ServicePage> = {}): ServicePage => ({ cursor: 1, gap: false, replay: false, runtime: "r1", reset: false, ...extra });
const settle = () => new Promise(resolve => setImmediate(resolve));
function fixture(read: (request: PollRequest) => Promise<ServicePage>, failure: ServiceFailure = "unavailable", ready = Promise.resolve()) {
  let now = 0, nextId = 0, visible = ["s1"];
  const scheduled = new Map<number, { run: () => void; delay: number }>();
  const requests: PollRequest[] = [], filters: string[][] = [], status: (string | null)[] = [], order: string[] = [];
  const stream = createServiceStream({ ready: () => ready, read: request => { requests.push(request); return read(request); },
    filter: async sessions => { filters.push(sessions); }, visibleSessions: () => visible,
    applyBatches: () => { order.push("batches"); }, applyPage: (result, recovered) => { order.push(recovered ? "recovered" : "page"); },
    classifyFailure: () => failure, connectionStatus: value => status.push(value),
    clock: { now: () => now, schedule: (run, delay) => { const id = ++nextId; scheduled.set(id, { run, delay }); return id; }, cancel: handle => scheduled.delete(handle as number), microtask: queueMicrotask },
  });
  return { stream, requests, filters, status, order, scheduled, setNow: (value: number) => { now = value; }, visible: (items: string[]) => { visible = items; },
    next: async () => { const [id, timer] = scheduled.entries().next().value!; scheduled.delete(id); timer.run(); await settle(); return timer.delay; } };
}
test("push mode delivers batches before page, enables filter and loops immediately", async () => {
  const f = fixture(async () => page({ push: true, batches: [] })); f.stream.start(); await settle();
  assert.deepEqual(f.order, ["batches", "page"]); assert.equal(f.stream.paged(), true); assert.deepEqual(f.filters, [["s1"]]); assert.equal(await f.next(), 0); f.stream.dispose();
});
test("filter changes coalesce and identical visible sessions do not resend", async () => {
  const f = fixture(async () => page({ push: true })); f.stream.start(); await settle(); f.stream.filterChanged(); f.stream.filterChanged(); await settle(); assert.equal(f.filters.length, 1);
  f.visible(["s1", "s2"]); f.stream.filterChanged(); f.stream.filterChanged(); await settle(); assert.deepEqual(f.filters[1], ["s1", "s2"]); f.stream.dispose();
});
test("generic failure threshold and recovery preserve stream replay state", async () => {
  let failed = true; const f = fixture(async () => { if (failed) throw Error("offline"); return page(); }); f.stream.start(); await settle(); assert.deepEqual(f.status, []);
  f.setNow(10_000); await f.next(); assert.deepEqual(f.status, []); f.setNow(10_001); await f.next(); assert.deepEqual(f.status, ["chat.error.service_unavailable"]);
  failed = false; await f.next(); assert.equal(f.order.at(-1), "recovered"); assert.equal(f.status.at(-1), null); f.stream.dispose();
});
test("engine failure threshold is two seconds and sleeping is quiet", async () => {
  const f = fixture(async () => { throw Error("missing"); }, "missing"); f.stream.start(); await settle(); f.setNow(2001); await f.next(); assert.deepEqual(f.status, ["shell.service.engine_missing"]); f.stream.dispose();
  const sleeping = fixture(async () => { throw Error("sleep"); }, "sleep"); sleeping.stream.start(); await settle(); sleeping.setNow(20000); await sleeping.next(); assert.deepEqual(sleeping.status, [null, null]); sleeping.stream.dispose();
});
test("an answer lost on the way does not leave the window without events", async () => {
  let reads = 0, late!: (value: ServicePage) => void;
  const f = fixture(() => ++reads === 2 ? new Promise(resolve => { late = resolve; }) : Promise.resolve(page({ push: true, cursor: reads === 1 ? 7 : 9, batches: [] })));
  f.stream.start(); await settle(); await f.next();
  assert.equal(await f.next(), READ_LIMIT_MS, "only the limit is waiting"); assert.deepEqual(f.status, [], "one lost answer is not an outage");
  await f.next(); assert.deepEqual(f.requests.map(request => request.cursor), [null, 7, 7], "the same stretch is asked again");
  assert.equal(f.order.at(-1), "recovered"); const applied = f.order.length;
  late(page({ cursor: 8, batches: [] })); await settle(); assert.equal(f.order.length, applied, "the late answer is not applied twice");
  await f.next(); assert.equal(f.requests.at(-1)!.cursor, 9); f.stream.dispose(); assert.equal(f.scheduled.size, 0);
});

}

// Merged from service-delivery.test.ts
{
test("a delayed history read and replay use durable IDs while equal new output remains legitimate", async () => {
  await createRoot(async dispose => {
    const saved = { id: "saved-one", role: "agent", text: "same answer" }, old = { turns: [saved], provider: "codex" } as Session;
    let finish!: (session: Session) => void;
    const threads = createThreadsStore({ scope: { workspace: () => "w", generation: () => 1, paged: () => false }, activeSession: () => "s", project: () => "p",
      invoke: async <T>() => new Promise<Session>(resolve => { finish = resolve; }) as Promise<T>, route: () => undefined, liveThreads: () => new Set() });
    const router = createRouter({ self: null, fleet: new Fleet({ self: null, connect: () => { throw new Error("not used"); } }), native: null });
    let lifecycle = 0;
    const deliver = createBatchDelivery({ resync: () => {}, replay: threads.replay, deliver: events => {
      for (const event of events) {
        const fact = event.payload as ChatEvent;
        if (fact.kind === "started" || fact.kind === "done") lifecycle++;
        threads.event(fact, { author: null });
      }
    } });
    const event = (kind: ChatEvent["kind"], text: string, fields: Partial<ChatEvent> = {}) => ({ name: "chat", payload: { workspace: "w", session: "s", kind, text, meta: null, ...fields } });
    const poll = async () => deliver((await router.handle("service_poll") as { batches: PushedBatch[] }).batches);
    try {
      threads.acceptSession("s", old, true, 1);
      const slow = threads.read("p", "s");
      router.events("m", [...Array.from({ length: 20 }, () => [event("started", ""), event("done", "", { ok: true })]).flat(),
        event("delta", saved.text, { starts_message: true, message_id: "native-one" }), event("segment_saved", "", { id: saved.id })], { replay: true, replayId: "subscription-one", cursor: 40 });
      await poll();
      assert.equal(lifecycle, 0, "historical lifecycle cannot fan out into fresh task/status reads");
      assert.equal(threads.messages().filter(row => row.text === saved.text).length, 1);
      finish(old); threads.acceptSession("s", await slow, false, 1);
      threads.beginActivity("s", 1000);
      router.events("m", [event("delta", saved.text, { starts_message: true, message_id: "native-two" })], { replay: false, cursor: 41 });
      await poll(); threads.flush();
      assert.equal(threads.messages().filter(row => row.text === saved.text).length, 2, "two distinct native executions can legitimately say the same thing");
    } finally { router.close(); threads.dispose(); dispose(); }
  });
});

}
