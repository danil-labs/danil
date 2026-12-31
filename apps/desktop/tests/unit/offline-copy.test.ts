import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import type { Session } from "../../../../packages/features/chat/src/index.ts";
import { COPY_LIMITS, copyKey, copyText, findCopy, overflow, sessionOfCopy, unreachable, ambiguous, type CopyMeta } from "../../../../packages/features/chat/src/model/offline-copy.ts";
import { createOfflineCopies, memoryBackend } from "../../../../packages/features/chat/src/queries/offline-copies.ts";
import { createOutbox } from "../../../../packages/features/chat/src/queries/outbox.ts";
import { createThreadsStore } from "../../../../packages/features/chat/src/queries/threads-store.ts";

type Turn = Session["turns"][number];
const turn = (id: string, text: string, role = "user"): Turn => ({ id, role, text }) as Turn;
const session = (turns: Turn[], extra: Partial<Session> = {}): Session =>
  ({ id: "t1", provider: "claude", model: "opus", effort: null, permission_mode: "plan", turns, sources: ["/secret/path"], ...extra }) as Session;
const scope = (task: string, workspace = "w1", context: string | null = "org_a", person = "ana") => ({ person, context, workspace, task });
const meta = (key: string, usedAt: number, bytes: number, workspace = "w1"): CopyMeta =>
  ({ key, person: "ana", context: "org_a", workspace, task: key, machine: "mac", project: "p", savedAt: usedAt, usedAt, bytes });
const machineOff = { what: { clave: "shell.service.machine_off" }, detail: "machine_off" };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the key names person, context, workspace, machine and task; a known machine must match", () => {
  assert.notEqual(copyKey(scope("t1"), "mac"), copyKey(scope("t1"), "nube"));
  assert.notEqual(copyKey(scope("t1"), "mac"), copyKey(scope("t1", "w1", "org_b"), "mac"));
  assert.notEqual(copyKey(scope("t1"), "mac"), copyKey(scope("t1", "w1", "org_a", "beto"), "mac"));
  const copies = [{ ...meta("a", 1, 10), task: "t1", machine: "mac" }, { ...meta("b", 2, 10), task: "t1", machine: "nube" }];
  assert.equal(findCopy(copies, scope("t1"), "mac")?.key, "a");
  assert.equal(findCopy(copies, scope("t1"), null)?.key, "b", "without a known machine, the newest copy of the task");
  assert.equal(findCopy(copies, scope("t1", "w2"), null), null, "another workspace never sees it");
  assert.equal(findCopy(copies, scope("t1", "w1", null), null), null, "another context never sees it");
});

test("a copy keeps only the transcript and the newest turns that fit", () => {
  const turns = Array.from({ length: 200 }, (_, i) => turn(`u${i}`, `mensaje ${i}`));
  const text = copyText(session(turns));
  assert.ok(text);
  const stored = JSON.parse(text);
  assert.equal(stored.turns.length, COPY_LIMITS.turnsPerThread);
  assert.equal(stored.turns.at(-1).text, "mensaje 199");
  assert.equal("sources" in stored, false, "no material or paths");
  const big = copyText(session(turns.map((t) => ({ ...t, text: "x".repeat(2_000) }))), { ...COPY_LIMITS, bytesPerThread: 20_000 });
  assert.ok(big && big.length <= 20_000 && JSON.parse(big).turns.at(-1).id === "u199");
  assert.equal(copyText(session([turn("u", "x".repeat(50_000))]), { ...COPY_LIMITS, bytesPerThread: 1_000 }), null);
  assert.equal(copyText(session([])), null, "an empty conversation is not worth a copy");
});

test("eviction drops the least used beyond 12 per workspace and context and beyond the total size", () => {
  const many = Array.from({ length: 14 }, (_, i) => meta(`k${i}`, i, 10));
  assert.deepEqual(overflow(many).sort(), ["k0", "k1"]);
  const other = [...many.slice(0, 12), meta("w2", 0, 10, "w2")];
  assert.deepEqual(overflow(other), [], "each workspace has its own 12");
  assert.deepEqual(overflow([meta("old", 1, 3_000_000), meta("new", 2, 3_000_000)]), ["old"]);
});

test("restored copies are one page with no older turns and say offline only when the machine did not answer", () => {
  const stored = { ...meta("k", 5, 10), session: copyText(session([turn("u1", "hola"), turn("a1", "listo", "agent")]))! };
  const offline = sessionOfCopy(stored, true)!;
  assert.deepEqual(offline.history, { total: 2, start: 0, end: 2, limit: 2, has_more: false });
  assert.deepEqual(offline.offline, { machine: "mac" });
  assert.equal(sessionOfCopy(stored, false)!.offline, null);
});

test("unreachable and ambiguous errors", () => {
  assert.equal(unreachable(machineOff), true);
  assert.equal(unreachable({ what: "x", detail: "machine_timeout" }), true);
  assert.equal(unreachable({ what: { clave: "shell.service.unreachable" }, detail: "" }), true);
  assert.equal(unreachable({ what: { clave: "history.error.busy" }, detail: "" }), false);
  assert.equal(ambiguous(machineOff), false, "refused before sending");
  assert.equal(ambiguous({ what: "x", detail: "machine_timeout" }), true, "a timeout may have arrived");
});

test("the store keeps the most used copies and replaces a task's copy from another machine", async () => {
  let clock = 0;
  const backend = memoryBackend();
  const copies = createOfflineCopies({ backend, now: () => ++clock, limits: { ...COPY_LIMITS, threadsPerScope: 2 } });
  await copies.save(scope("t1"), "mac", "p", session([turn("u1", "uno")]));
  await copies.save(scope("t2"), "mac", "p", session([turn("u2", "dos")]));
  assert.ok(await copies.load(scope("t1"), "mac"), "t1 used now");
  await copies.save(scope("t3"), "mac", "p", session([turn("u3", "tres")]));
  assert.deepEqual((await copies.list()).map((c) => c.task).sort(), ["t1", "t3"], "t2 was the least used");
  await copies.save(scope("t1"), "nube", "p", session([turn("u4", "movida")]));
  await copies.settled();
  const rows = await backend.all();
  assert.deepEqual(rows.filter((c) => c.task === "t1").map((c) => c.machine), ["nube"]);
  const reopened = createOfflineCopies({ backend });
  assert.equal(JSON.parse((await reopened.load(scope("t1"), null))!.session).turns[0].text, "movida", "a new window reads what the last one saved");
});

function fixture(options: { extra?: () => Partial<Session>; fail?: () => unknown; gate?: () => Promise<void>; copies?: ReturnType<typeof createOfflineCopies> } = {}) {
  return createRoot((dispose) => {
    const [on, setOn] = createSignal<boolean | undefined>(true);
    let generation = 1;
    let turns: Turn[] = [turn("u1", "hola"), turn("a1", "respuesta", "agent")];
    const calls: string[] = [];
    const copies = options.copies ?? createOfflineCopies({ backend: memoryBackend() });
    const store = createThreadsStore({
      scope: { workspace: () => "w1", generation: () => generation, paged: () => false }, activeSession: () => "t1", project: () => "p",
      invoke: async <T>(command: string) => {
        calls.push(command);
        await options.gate?.();
        const error = options.fail?.();
        if (error) throw error;
        return session(turns, options.extra?.()) as T;
      },
      route: () => ({ headers: { "x-danil-machine": "mac" } }), liveThreads: () => new Set(),
      machineOn: () => on(), copies, person: () => "ana", tick: null,
      outbox: createOutbox({ invoke: async () => { throw machineOff; }, storage: { read: () => [], write: () => {} } }),
    });
    const open = async (id = "t1") => {
      const g = generation;
      const result = await store.read("p", id);
      store.acceptSession(id, result, false, g);
      return result;
    };
    return { store, open, calls, copies, setOn, setTurns: (next: Turn[]) => { turns = next; }, drop: (id: string) => store.drop(id),
      texts: (id = "t1") => store.messages().map((m) => m.text).filter(Boolean), id: "t1", next: () => { generation++; },
      dispose: () => { store.dispose(); dispose(); } };
  });
}

test("with the machine off, the last copy opens read-only with its machine and time, and comes back live on reconnect", async () => {
  let down = false;
  const f = fixture({ fail: () => down && machineOff });
  await f.open();
  await f.copies.settled();
  f.drop("t1");
  down = true;
  f.setOn(false);
  const shown = await f.open();
  assert.deepEqual(shown.offline, { machine: "mac" });
  assert.deepEqual(f.texts(), ["hola", "respuesta"], "the copy is painted");
  const view = f.store.offlineCopies().t1;
  assert.equal(view?.offline, true);
  assert.equal(view?.machine, "mac");
  assert.ok(view && view.savedAt > 0);
  assert.equal(f.store.offline().t1, "mac", "the task reads as asleep, like any reply from an off machine");
  down = false;
  f.setTurns([turn("u1", "hola"), turn("a1", "respuesta", "agent"), turn("u2", "nuevo desde otra ventana")]);
  f.setOn(true);
  await flush(); await flush(); await flush();
  assert.equal(f.store.offlineCopies().t1, undefined, "the live read replaces the copy");
  assert.deepEqual(f.texts(), ["hola", "respuesta", "nuevo desde otra ventana"]);
  assert.equal(f.store.offline().t1, undefined);
  f.dispose();
});

test("without a copy an unreachable read still fails, and other failures never fall back", async () => {
  const f = fixture({ fail: () => machineOff });
  await assert.rejects(f.store.read("p", "t1"), (e: unknown) => e === machineOff);
  f.dispose();
  const refused = { what: { clave: "history.error.missing" }, detail: "" };
  let fail: unknown = null;
  const g = fixture({ fail: () => fail });
  await g.open();
  await g.copies.settled();
  fail = refused;
  await assert.rejects(g.store.read("p", "t1"), (e: unknown) => e === refused);
  g.dispose();
});

test("at startup the copy paints at once and the live read replaces it", async () => {
  const copies = createOfflineCopies({ backend: memoryBackend() });
  const first = fixture({ copies });
  await first.open();
  await copies.settled();
  first.dispose();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const second = fixture({ copies, gate: () => gate });
  second.setTurns([turn("u1", "hola"), turn("a1", "respuesta", "agent"), turn("u2", "lo más nuevo")]);
  const reading = second.store.read("p", "t1");
  await flush(); await flush();
  assert.deepEqual(second.texts(), ["hola", "respuesta"], "stale copy while the read is out");
  assert.equal(second.store.offlineCopies().t1?.offline, false, "no banner while revalidating");
  release();
  second.store.acceptSession("t1", await reading, false, 1);
  assert.deepEqual(second.texts(), ["hola", "respuesta", "lo más nuevo"]);
  assert.equal(second.store.offlineCopies().t1, undefined);
  second.dispose();
});

test("a conversation already painted live keeps its rows and only gains the notice", async () => {
  let down = false;
  const f = fixture({ fail: () => down && machineOff });
  await f.open();
  await f.copies.settled();
  f.setTurns([turn("u1", "hola")]);
  down = true;
  const result = await f.store.read("p", "t1");
  assert.equal(f.store.acceptSession("t1", result, false, 1), false);
  assert.deepEqual(f.texts(), ["hola", "respuesta"]);
  assert.equal(f.store.offlineCopies().t1?.offline, true);
  f.dispose();
});

test("the copy does not answer whether the task may change agent: until its engine does, it is not known", async () => {
  const copies = createOfflineCopies({ backend: memoryBackend() });
  const first = fixture({ copies, extra: () => ({ can_hand_over: true }) });
  await first.open(); await copies.settled();
  assert.equal(first.store.handovers().t1.can, true);
  first.dispose();
  for (const [engine, blocked] of [[{ can_hand_over: false, hand_over_blocked: "chat.handover.adopted" }, "chat.handover.adopted"], [{}, null]] as [Partial<Session>, string | null][]) {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const next = fixture({ copies, gate: () => gate, extra: () => engine });
    const reading = next.store.read("p", "t1");
    await flush(); await flush();
    assert.deepEqual(next.texts(), ["hola", "respuesta"], "painted from the copy");
    assert.equal(next.store.handovers().t1.can, null); assert.equal(next.store.handovers().t1.blocked, null);
    release();
    next.store.acceptSession("t1", await reading, false, 1);
    assert.equal(next.store.handovers().t1.can, false, "a real answer without the field is an old engine: no");
    assert.equal(next.store.handovers().t1.blocked, blocked);
    next.dispose();
  }
});

test("a copy shown because the machine is off leaves what its engine said last, and says nothing if it never did", async () => {
  const copies = createOfflineCopies({ backend: memoryBackend() });
  let down = false;
  const f = fixture({ copies, fail: () => down && machineOff, extra: () => ({ can_hand_over: false, hand_over_blocked: "chat.handover.fork" }) });
  await f.open(); await copies.settled();
  down = true; await f.open();
  assert.equal(f.store.handovers().t1.can, false); assert.equal(f.store.handovers().t1.blocked, "chat.handover.fork");
  f.dispose();
  const g = fixture({ copies, fail: () => machineOff });
  await g.open();
  assert.equal(g.store.handovers().t1.can, null);
  g.dispose();
});

test("a «no» of the engine stays while its copy is shown, and a new «yes» replaces it", async () => {
  let down = false, engine: Partial<Session> = { can_hand_over: false, hand_over_blocked: "chat.handover.fork" };
  const f = fixture({ fail: () => down && machineOff, extra: () => engine });
  const said = () => { const { can, blocked } = f.store.handovers().t1; return { can, blocked }; };
  await f.open(); await f.copies.settled();
  assert.deepEqual(said(), { can: false, blocked: "chat.handover.fork" });
  f.drop("t1"); down = true; await f.open();
  assert.equal(f.store.offlineCopies().t1?.painted, true, "painted from the copy");
  assert.deepEqual(said(), { can: false, blocked: "chat.handover.fork" });
  down = false; engine = { can_hand_over: true }; await f.open();
  assert.deepEqual(said(), { can: true, blocked: null });
  f.dispose();
});
