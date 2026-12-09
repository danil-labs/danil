import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import type { ChatEvent, Msg, Session } from "../../../../packages/features/chat/src/index.ts";
import { createThreadsStore } from "../../../../packages/features/chat/src/queries/threads-store.ts";

const msg = (text: string, role: Msg["role"] = "agent"): Msg => ({ role, text });
const session = (turns: Session["turns"] = [], extra: Partial<Session> = {}): Session => ({ turns, provider: "claude", ...extra }) as Session;

import commentaryFixture from "../fixtures/assistant-durable-commentary.json" with { type: "json" };

const metadata = { author: null };
const event = (kind: ChatEvent["kind"], text: string, extra: Partial<ChatEvent> = {}): ChatEvent => ({ kind, text, session: "s", meta: null, ...extra });
function fixture(read?: Parameters<typeof createThreadsStore>[0]["invoke"], extra: Partial<Parameters<typeof createThreadsStore>[0]> = {}) {
  return createRoot(dispose => {
    const [workspace, setWorkspace] = createSignal<string | null>("A");
    const [activeSession, setActive] = createSignal<string | null>("s");
    let generation = 1;
    const live = new Set<string>(); const calls: unknown[] = [];
    const store = createThreadsStore({ scope: { workspace, generation: () => generation, paged: () => false }, activeSession, project: () => "p",
      invoke: async <T>(command: string, args?: Record<string, unknown>, options?: { headers?: Record<string, string> }) => { calls.push({ command, args, options }); return read ? read<T>(command, args, options) : session() as T; },
      route: () => ({ headers: { "x-terminus-machine": "m1" } }), liveThreads: () => live, ...extra });
    return { store, live, calls, setActive, generation: () => generation,
      move: (id: string) => { store.saveWorkspace(workspace()); generation++; setWorkspace(id); store.activateWorkspace(id); },
      dispose: () => { store.dispose(); dispose(); } };
  });
}

test("persisted history keeps question reply routing and removes the duplicate live turn", () => {
  const f = fixture(); f.store.appendLive("s", [msg("answer")]);
  f.store.question("s", { turno: "turn1", questionRequestId: "request1" });
  f.store.replaceHistory("s", [{ ...msg("persisted"), turno: "turn1" }], false);
  assert.equal(f.store.rows().s.base[0].questionRequestId, "request1"); assert.deepEqual(f.store.rows().s.vivo, []);
  const base = f.store.rows().s.base; f.store.replaceHistory("s", [{ ...msg("persisted"), turno: "turn1" }], false);
  assert.equal(f.store.rows().s.base, base); f.dispose();
});

test("replay keeps human messages and optimistic adoption retains events already received", () => {
  const f = fixture(); const human = msg("pending", "user");
  f.store.appendPersisted("", [human]); f.store.appendLive("s", [msg("stream")]); f.store.adoptDraft("s");
  assert.equal(f.store.rows().s.base[0], human); assert.equal(f.store.rows().s.vivo[0].text, "stream");
  f.store.appendLive("s", [msg("steer", "user")]); f.store.replay("s");
  assert.equal(f.store.rows().s.vivo.length, 1); assert.equal(f.store.rows().s.vivo[0].text, "steer"); f.dispose();
});

test("optimistic updates and rejection affect only their own message references", () => {
  const f = fixture(); const optimistic = msg("own", "user"), other = msg("other", "user"); f.store.appendPersisted("s", [optimistic, other]);
  f.store.reviseOptimistic("s", optimistic, { author: null }); assert.notEqual(f.store.rows().s.base[0], optimistic); assert.equal(f.store.rows().s.base[1], other);
  f.store.rejectOptimistic("s", [other]); assert.equal(f.store.rows().s.base.length, 1); f.dispose();
});

test("metadata, loading and waking belong to the accepted task; finishing another load does not hide it", () => {
  const f = fixture(); f.store.startLoading("s"); f.store.startLoading("next"); f.store.finishLoading("s"); assert.equal(f.store.loading(), "next");
  assert.equal(f.store.acceptSession("s", session([], { offline: { machine: "m1" }, can_hand_over: true }), false, f.generation()), true);
  assert.equal(f.store.offline().s, "m1"); assert.equal(f.store.handovers().s.can, true);
  f.store.markMachineWait("s", { machine: "m1", phase: "waking" }); assert.deepEqual(f.store.machineWaits().s, { machine: "m1", phase: "waking" }); f.store.markAwake("s"); assert.equal(f.store.offline().s, undefined); f.dispose();
});

test("presence and empty painting facts do not create conversation rows", () => {
  const f = fixture();
  for (const kind of ["presence", "started", "task_launched", "segment_saved", "image"] as const) f.store.event(event(kind, ""), metadata);
  assert.deepEqual(f.store.rows(), {}); f.dispose();
});

test("a known durable id confirms an optimistic row without comparing message text", () => {
  const f = fixture(), own = { ...msg("original", "user"), turno: "durable" };
  f.store.appendOptimistic("s", [own]);
  f.store.replaceHistory("s", [{ ...own, text: "canonical" }], false);
  assert.deepEqual(f.store.messages().map(row => row.text), ["canonical"]); f.dispose();
});

test("a late older read cannot erase a newer confirmed snapshot", async () => {
  const replies: ((value: Session) => void)[] = [];
  const f = fixture(async <T>() => new Promise<Session>(yes => replies.push(yes)) as Promise<T>), generation = f.generation();
  const old = f.store.read("p", "s"), own = msg("sent", "user");
  f.store.appendOptimistic("s", [own]); f.store.acknowledgeOptimistic("s", [own]);
  const fresh = f.store.read("p", "s");
  replies[1](session([{ id: "durable", role: "user", text: "sent" }]));
  f.store.acceptSession("s", await fresh, false, generation);
  replies[0](session());
  assert.equal(f.store.acceptSession("s", await old, true, generation), false);
  assert.equal(f.store.messages()[0].turno, "durable"); f.dispose();
});

 
test("inverse ACKs defer partial snapshots and replace equal-text sends only after the last ACK", async () => {
  let answer = session();
  const f = fixture(async <T>() => structuredClone(answer) as T), generation = f.generation();
  const first = msg("same", "user"), second = msg("same", "user");
  f.store.appendOptimistic("s", [first]); f.store.appendOptimistic("s", [second]);
  f.store.acknowledgeOptimistic("s", [second]);
  answer = session([{ id: "two", role: "user", text: "same" }]);
  const partial = await f.store.read("p", "s");
  assert.equal(f.store.acceptSession("s", partial, false, generation), false);
  assert.deepEqual(f.store.messages(), [first, second]);
  f.store.acknowledgeOptimistic("s", [first]);
  assert.equal(f.store.acceptSession("s", partial, false, generation), false);
  answer = session([{ id: "one", role: "user", text: "same" }, { id: "two", role: "user", text: "same" }]);
  f.store.acceptSession("s", await f.store.read("p", "s"), false, generation);
  assert.deepEqual(f.store.messages().map(row => row.turno), ["one", "two"]); f.dispose();
});

test("a causal tail kept outside the reading window retains own sends until latest applies it", async () => {
  const page = (start: number, total: number) => ({ version: 1, start, end: start + 1, total, limit: 1, has_more: start > 0 });
  const tail = session([{ id: "durable", role: "user", text: "own" }], { history: page(20, 21) });
  const f = fixture(async <T>() => structuredClone(tail) as T), generation = f.generation();
  f.store.acceptSession("s", session([{ id: "old", role: "user", text: "older" }], { history: page(0, 10) }), false, generation);
  f.store.reading("s", true);
  const own = msg("own", "user"); f.store.appendOptimistic("s", [own]); f.store.acknowledgeOptimistic("s", [own]);
  f.store.acceptSession("s", await f.store.read("p", "s"), false, generation);
  assert.ok(f.store.messages().includes(own)); assert.equal(f.store.messages().filter(row => row.text === "own").length, 1);
  assert.equal(f.store.recentTail().s[0].turno, "durable");
  await f.store.latest("s");
  assert.deepEqual(f.store.messages().map(row => row.turno), ["durable"]);
  assert.equal(f.store.recentTail().s, undefined); f.dispose();
});

 test("an ACK arriving in B settles only its retained A send before returning to A", async () => {
  const f = fixture(async <T>() => session([{ id: "durable-A", role: "user", text: "A own" }]) as T);
  const own = msg("A own", "user"), other = msg("B own", "user");
  f.store.appendOptimistic("s", [own]); f.live.add("A/s"); f.move("B");
  f.store.appendOptimistic("s", [other]);
  f.store.acknowledgeOptimistic("s", [own]);
  assert.deepEqual(f.store.messages(), [other]);
  f.move("A");
  f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation());
  assert.deepEqual(f.store.messages().map(row => row.turno), ["durable-A"]); f.dispose();
});

 test("a rejection arriving in B removes only its retained A input", () => {
  const f = fixture(), own = msg("A own", "user"), other = msg("B own", "user");
  f.store.appendOptimistic("s", [own]); f.live.add("A/s"); f.move("B");
  f.store.appendOptimistic("s", [other]); f.store.rejectOptimistic("s", [own]);
  assert.deepEqual(f.store.messages(), [other]); f.move("A");
  assert.deepEqual(f.store.messages(), []); f.dispose();
});

test("older-page rewrite recovery cannot paint a durable own row before ACK", async () => {
  const page = (start: number, total: number) => ({ version: 1, start, end: start + 1, total, limit: 1, has_more: start > 0 });
  const f = fixture(async <T>(_command: string, args?: Record<string, unknown>) => {
    const before = (args?.history_request as { before: number | null }).before;
    return session([{ id: before === null ? "durable-own" : "rewritten", role: "user", text: before === null ? "own" : "rewrite" }], { history: page(0, 1) }) as T;
  });
  f.store.acceptSession("s", session([{ id: "old", role: "user", text: "older" }], { history: page(1, 2) }), false, f.generation());
  const own = msg("own", "user"); f.store.appendOptimistic("s", [own]);
  await f.store.older("p", "s");
  assert.deepEqual(f.store.messages().map(row => row.text), ["older", "own"]);
  f.store.acknowledgeOptimistic("s", [own]);
  await f.store.older("p", "s");
  assert.deepEqual(f.store.messages().map(row => row.turno), ["durable-own"]); f.dispose();
});

test("a superseded rewrite recovery cannot cancel a newer older-page request", async () => {
  const page = (start: number, end: number, total: number) => ({ version: 1, start, end, total, limit: 2, has_more: start > 0 });
  let recover!: (value: Session) => void, prepend!: (value: Session) => void;
  let recoveryStarted!: () => void, prependStarted!: () => void;
  const recoveryWaiting = new Promise<void>(yes => { recoveryStarted = yes; });
  const prependWaiting = new Promise<void>(yes => { prependStarted = yes; });
  let tails = 0, older = 0;
  const f = fixture(async <T>(_command: string, args?: Record<string, unknown>) => {
    const before = (args?.history_request as { before: number | null }).before;
    if (before === null && ++tails === 1) { recoveryStarted(); return new Promise<Session>(yes => { recover = yes; }) as Promise<T>; }
    if (before === null) return session([{ id: "latest", role: "user", text: "latest" }], { history: page(5, 6, 6) }) as T;
    if (++older === 1) return session([{ id: "rewrite", role: "user", text: "rewrite" }], { history: page(0, 1, 1) }) as T;
    prependStarted(); return new Promise<Session>(yes => { prepend = yes; }) as Promise<T>;
  });
  f.store.acceptSession("s", session([{ id: "old", role: "user", text: "old" }], { history: page(1, 2, 2) }), false, f.generation());
  const stale = f.store.older("p", "s"); await recoveryWaiting;
  await f.store.latest("s");
  const current = f.store.older("p", "s"); await prependWaiting;
  recover(session([{ id: "stale", role: "user", text: "stale" }], { history: page(0, 1, 1) }));
  await stale;
  prepend(session([{ id: "older-new", role: "user", text: "older-new" }, { id: "latest", role: "user", text: "latest" }], { history: page(4, 6, 6) }));
  const apply = await current; assert.ok(apply); apply();
  assert.deepEqual(f.store.messages().map(row => row.turno), ["older-new", "latest"]); f.dispose();
});

test("a persisted commentary snapshot cannot duplicate unbound live output or hide concurrent user input", async () => {
  const durable = commentaryFixture as Session["turns"][number], text = durable.pieces![0] as { text: string };
  const previous = { id: "earlier", role: "agent", text: "Earlier durable answer" };
  const answer = session([previous, { id: "prior", role: "user", text: "prior input" }, durable, { id: "concurrent", role: "user", text: "concurrent input" }]);
  const f = fixture(async <T>() => structuredClone(answer) as T);
  f.store.acceptSession("s", session([previous]), true, f.generation());
  f.store.event(event("delta", text.text, { starts_message: true, message_id: "native-commentary" }), metadata);
  f.store.flush();
  f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation());
  assert.equal(f.store.messages().filter(row => row.text === text.text).length, 1);
  assert.ok(f.store.messages().some(row => row.turno === "concurrent"));
  assert.ok(f.store.messages().some(row => row.turno === "earlier"));
  assert.equal(f.store.handovers().s.provider, "claude");
  f.store.event(event("segment_saved", "", { id: durable.id! }), metadata);
  assert.equal(f.store.messages().filter(row => row.text === text.text).length, 1);
  assert.ok(f.store.messages().some(row => row.text === text.text && row.avanceDe === durable.id)); f.dispose();
});

test("different pieces and native messages with equal commentary survive segment reconciliation", async () => {
  const text = "Same legitimate commentary";
  const durable = { id: "saved-equal-pieces", role: "agent", text: text + text + "Final", tools: [{ name: "Read", target: "fixture.txt", ok: true }],
    pieces: [{ text }, { tool: 0 }, { text }, { tool: 0 }, { text: "Final" }] };
  const f = fixture(async <T>() => session([durable]) as T);
  for (const id of ["native-first", "native-second"]) f.store.event(event("delta", text, { starts_message: true, message_id: id }), metadata);
  f.store.flush();
  f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation());
  assert.equal(f.store.messages().filter(row => row.text === text).length, 2);
  f.store.event(event("segment_saved", "", { id: durable.id }), metadata);
  const rows = f.store.messages().filter(row => row.text === text);
  assert.equal(rows.length, 2); assert.notEqual(rows[0].clave, rows[1].clave); f.dispose();
});

test("done materializes a deferred segment and its late marker cannot bind the next turn", async () => {
  const durable = commentaryFixture as Session["turns"][number], text = (durable.pieces![0] as { text: string }).text;
  const f = fixture(async <T>() => session([durable]) as T);
  f.store.beginActivity("s", 1000);
  f.store.event(event("delta", text, { starts_message: true, message_id: "cancelled-run" }), metadata); f.store.flush();
  f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation());
  f.store.finishActivity("s");
  f.store.acceptSession("s", await f.store.read("p", "s"), true, f.generation());
  assert.equal(f.store.messages().filter(row => row.text === text).length, 1);
  f.store.beginActivity("s", 2000);
  f.store.event(event("delta", text, { starts_message: true, message_id: "next-run" }), metadata); f.store.flush();
  f.store.event(event("segment_saved", "", { id: durable.id! }), metadata);
  assert.equal(f.store.messages().filter(row => row.text === text).length, 2);
  assert.equal(f.store.activities("s", f.store.messages()).at(-1)?.active, true);
  assert.equal(f.store.rows().s.vivo[0].tramo, undefined); f.dispose();
});

test("deferred commentary survives a scoped A to B to A reload without tagging B output", async () => {
  const durable = commentaryFixture as Session["turns"][number], text = (durable.pieces![0] as { text: string }).text;
  const f = fixture(async <T>() => session([durable]) as T);
  f.store.event(event("delta", text, { starts_message: true, message_id: "A-output" }), metadata); f.store.flush(); f.live.add("A/s");
  f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation());
  f.move("B"); f.store.event(event("delta", "B output", { workspace: "B", starts_message: true }), metadata); f.store.flush();
  f.store.event(event("segment_saved", "", { workspace: "A", id: durable.id! }), metadata);
  assert.equal(f.store.rows().s.vivo[0].tramo, undefined);
  f.move("A");
  f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation());
  assert.equal(f.store.messages().filter(row => row.text === text).length, 1); f.dispose();
});

test("one replay epoch can span pages without discarding earlier native deltas", () => {
  const f = fixture();
  f.store.replay("s", "A", "subscription-one");
  f.store.event(event("delta", "first ", { starts_message: true, message_id: "native-one" }), metadata); f.store.flush();
  f.store.replay("s", "A", "subscription-one");
  f.store.event(event("delta", "second", { message_id: "native-one" }), metadata); f.store.flush();
  assert.equal(f.store.messages().at(-1)?.text, "first second");
  f.store.replay("s", "A", "subscription-two");
  f.store.event(event("delta", "replacement", { starts_message: true, message_id: "native-two" }), metadata); f.store.flush();
  assert.equal(f.store.messages().at(-1)?.text, "replacement"); f.dispose();
});

test("retained replay prefixes survive navigation and continuation reactivates its durable guard", () => {
  const f = fixture(); f.live.add("A/s");
  f.store.replay("s", "A", "subscription-one");
  f.store.event(event("delta", "first ", { workspace: "A", starts_message: true, message_id: "native-one" }), metadata); f.store.flush();
  f.move("B"); f.move("A");
  f.store.replay("s", "A", "subscription-one");
  f.store.event(event("delta", "second", { workspace: "A", message_id: "native-one" }), metadata); f.store.flush();
  assert.equal(f.store.messages().at(-1)?.text, "first second");
  f.store.acceptSession("s", session([{ id: "saved-one", role: "agent", text: "first second" }]), false, f.generation());
  f.store.event(event("segment_saved", "", { workspace: "A", id: "saved-one" }), metadata);
  assert.equal(f.store.messages().filter(row => row.text === "first second").length, 1); f.dispose();
});

for (const provider of ["codex", "claude", "gemini", "opencode"]) test(`producer segment identity prevents snapshot/replay duplication for ${provider} before its save marker`, () => {
  const f = fixture();
  try {
    const saved = { id: "segment-A", role: "agent", text: "same answer" };
    f.store.acceptSession("s", session([saved]), true, f.generation());
    f.store.beginActivity("s", 1000);
    f.store.event(event("delta", "same answer", { starts_message: true, message_id: "reused-native", segment_id: "segment-A" }), { author: null, provider });
    f.store.flush();
    assert.equal(f.store.messages().filter(row => row.text === "same answer").length, 1, "durable and live representations of one segment must not both paint");
    f.store.event(event("delta", "same answer", { starts_message: true, message_id: "reused-native", segment_id: "segment-B" }), { author: null, provider });
    f.store.flush();
    assert.equal(f.store.messages().filter(row => row.text === "same answer").length, 2, "different segments may legitimately have equal text");
  } finally { f.dispose(); }
});

test("a late tool result updates its bound segment even after the presentation stopped running", () => {
  const f = fixture();
  try {
    f.store.event(event("tool", "Read", { id: "tool", target: "file.ts", segment_id: "A" }), metadata);
    f.store.finishSteps("s");
    f.store.event(event("tool_done", "Read", { id: "tool", segment_id: "A", ok: true }), metadata);
    assert.equal(f.store.rows().s.vivo.filter(row => row.paso).length, 1);
    assert.equal(f.store.rows().s.vivo[0].paso?.ok, true);
  } finally { f.dispose(); }
});

test("a quick next input stays after the previous live answer and owns only the next activity", () => {
  const f = fixture();
  try {
    f.store.replaceHistory("s", [{ role: "user", text: "hola", turno: "u1", clave: "u1:0" }], false);
    f.store.beginActivity("s", 1000);
    f.store.event(event("delta", "Hola, ¿en qué te ayudo?", { message_id: "first-answer" }), metadata);
    f.store.flush(); f.store.finishActivity("s");
    f.store.beginActivity("s", 2000);
    const next = msg("qué haces?", "user");
    f.store.appendOptimistic("s", [next]);
    assert.deepEqual(f.store.messages().map(row => row.text), ["hola", "Hola, ¿en qué te ayudo?", "qué haces?"]);
    const activities = f.store.activities("s", f.store.messages());
    assert.equal(activities.length, 2);
    assert.equal(activities[0].anchorIndex, 1);
    assert.equal(activities[1].anchorIndex, 3);
    f.store.event(event("delta", "Estoy listo", { starts_message: true, message_id: "second-answer" }), metadata); f.store.flush();
    assert.deepEqual(f.store.messages().map(row => row.text), ["hola", "Hola, ¿en qué te ayudo?", "qué haces?", "Estoy listo"]);
    f.store.rejectOptimistic("s", [next]);
    assert.deepEqual(f.store.messages().map(row => row.text), ["hola", "Hola, ¿en qué te ayudo?", "Estoy listo"]);
  } finally { f.dispose(); }
});

test("late identified tokens stay above the next input in their original segment", () => {
  const f = fixture();
  try {
    f.store.event(event("delta", "first", { message_id: "native", segment_id: "A" }), metadata); f.store.flush();
    f.store.appendOptimistic("s", [msg("next input", "user")]);
    f.store.event(event("delta", " tail", { message_id: "native", segment_id: "A" }), metadata); f.store.flush();
    assert.deepEqual(f.store.messages().map(row => row.text), ["first tail", "next input"]);
  } finally { f.dispose(); }
});

test("pending submission does not adopt earlier orphan output before confirmation", () => {
  const f = fixture();
  try {
    const answer = msg("output before confirmation");
    f.store.appendLive("s", [answer]);
    f.store.beginActivity("s", 1_000);
    assert.deepEqual(f.store.activities("s", f.store.messages())[0].messages, []);
    f.store.beginActivity("s", null, true);
    assert.deepEqual(f.store.activities("s", f.store.messages())[0].messages, [answer]);
  } finally { f.dispose(); }
});

for (const earlyNextOutput of [false, true]) test(`post-ACK history preserves the live prefix until terminal settlement: early output ${earlyNextOutput}`, async () => {
  let saved = session([{ id: "u1", role: "user", text: "first" }]);
  const f = fixture(async <T>() => structuredClone(saved) as T);
  try {
    f.store.acceptSession("s", await f.store.read("p", "s"), true, f.generation());
    f.store.beginActivity("s", 1000, true);
    f.store.event(event("delta", "previous answer", { message_id: "answer-a" }), metadata); f.store.flush();
    f.store.finishActivity("s");
    const next = msg("next input", "user");
    f.store.beginActivity("s", 2000);
    f.store.appendOptimistic("s", [next]);
    f.store.acknowledgeOptimistic("s", [next]);
    if (earlyNextOutput) { f.store.event(event("delta", "next answer", { message_id: "answer-b", starts_message: true }), metadata); f.store.flush(); }
    saved = session([{ id: "u1", role: "user", text: "first" }, { id: "a1", role: "agent", text: "previous answer" }, { id: "u2", role: "user", text: "next input" }]);
    f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation());
    const expected = ["first", "previous answer", "next input", ...(earlyNextOutput ? ["next answer"] : [])];
    assert.deepEqual(f.store.messages().map(row => row.text), expected);
    f.store.event(event("segment_saved", "", { id: "a1" }), metadata);
    assert.deepEqual(f.store.messages().map(row => row.text), expected, "late A marker cannot capture B or reorder input");
    if (earlyNextOutput) saved.turns.push({ id: "a2", role: "agent", text: "next answer" });
    f.store.finishActivity("s");
    assert.equal(f.store.acceptSession("s", await f.store.read("p", "s"), true, f.generation()), true);
    assert.deepEqual(f.store.messages().map(row => row.text), expected);
    assert.equal(f.store.rows().s.optimistic?.length, 0);
    assert.equal(f.store.rows().s.vivo.length, 0);
  } finally { f.dispose(); }
});

for (const clear of ["replay", "reset"] as const) test(`removing legacy output through ${clear} releases the history deferral`, async () => {
  const f = fixture(async <T>() => session([{ id: "a1", role: "agent", text: "previous" }, { id: "u2", role: "user", text: "next" }]) as T);
  try {
    f.store.event(event("delta", "previous"), metadata); f.store.flush();
    const next = msg("next", "user"); f.store.appendOptimistic("s", [next]); f.store.acknowledgeOptimistic("s", [next]);
    if (clear === "replay") f.store.replay("s", "A", "recovered"); else f.store.resetService();
    assert.equal(f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation()), true);
    assert.deepEqual(f.store.messages().map(row => row.text), ["previous", "next"]);
  } finally { f.dispose(); }
});

test("a post-ACK read cannot erase an unsaved previous reply", async () => {
  const f = fixture(async <T>() => session([{ id: "u2", role: "user", text: "next" }]) as T);
  try {
    f.store.event(event("delta", "unsaved previous"), metadata); f.store.flush(); f.store.finishActivity("s");
    f.store.appendLive("s", [{ role: "system", text: "could not save", meta: "fallo" }]);
    const next = msg("next", "user"); f.store.appendOptimistic("s", [next]); f.store.acknowledgeOptimistic("s", [next]);
    f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation());
    assert.deepEqual(f.store.messages().map(row => row.text), ["unsaved previous", "could not save", "next"]);
  } finally { f.dispose(); }
});

test("a marker received in another workspace cannot capture the successor output", async () => {
  let saved = session([{ id: "u1", role: "user", text: "first" }]);
  const f = fixture(async <T>() => structuredClone(saved) as T);
  try {
    f.store.acceptSession("s", await f.store.read("p", "s"), true, f.generation());
    f.store.event(event("delta", "previous", { message_id: "a" }), metadata); f.store.flush(); f.store.finishActivity("s");
    const next = msg("next", "user"); f.store.appendOptimistic("s", [next]); f.store.acknowledgeOptimistic("s", [next]);
    f.store.event(event("delta", "new output", { starts_message: true, message_id: "b" }), metadata); f.store.flush();
    f.live.add("A/s"); f.move("B");
    f.store.event(event("segment_saved", "", { workspace: "A", id: "a1" }), metadata);
    f.move("A");
    saved = session([{ id: "u1", role: "user", text: "first" }, { id: "a1", role: "agent", text: "previous" }, { id: "u2", role: "user", text: "next" }]);
    f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation());
    assert.deepEqual(f.store.messages().map(row => row.text), ["first", "previous", "next", "new output"]);
  } finally { f.dispose(); }
});

// Un mensaje metido en el turno que corre se guarda en disco al momento; lo que el
// agente ya dijo en ese turno sigue vivo. Releer a mitad del turno no lo sube por encima.
test("a message steered into the open turn stays after the live output it followed", () => {
  const f = fixture();
  f.store.acceptSession("s", session([{ id: "u1", role: "user", text: "first" }]), true, f.generation());
  f.store.event(event("delta", "reply before the steer", { message_id: "m1", starts_message: true }), metadata); f.store.flush();
  f.store.appendLive("s", [{ ...msg("steered", "user"), turno: "u2" }]);
  f.store.acceptSession("s", session([{ id: "u1", role: "user", text: "first" }, { id: "u2", role: "user", text: "steered" }]), false, f.generation());
  f.store.event(event("delta", "reply after the steer", { message_id: "m2", starts_message: true }), metadata); f.store.flush();
  assert.deepEqual(f.store.messages().map(row => row.text), ["first", "reply before the steer", "steered", "reply after the steer"]);
  f.dispose();
});

test("an injected message without a saved id keeps its place after the live output", () => {
  const f = fixture();
  f.store.acceptSession("s", session([{ id: "u1", role: "user", text: "first" }]), true, f.generation());
  f.store.event(event("delta", "reply before the steer", { message_id: "m1", starts_message: true }), metadata); f.store.flush();
  f.store.appendLive("s", [{ ...msg("steered", "user"), inyectado: { tras: "u1" } }]);
  f.store.acceptSession("s", session([{ id: "u1", role: "user", text: "first" }, { id: "u2", role: "user", text: "steered" }]), false, f.generation());
  assert.deepEqual(f.store.messages().map(row => row.text), ["first", "reply before the steer", "steered"]);
  f.dispose();
});

test("the same workspace and conversation keep separate views for two session contexts", async () => {
  const { setDisplayWorkspaceContext } = await import("../../src/lib/workspace-context.ts");
  setDisplayWorkspaceContext("ana");
  const f = fixture();
  try {
    f.live.add("A/s");
    f.store.appendLive("s", [msg("Ana private")]);
    setDisplayWorkspaceContext("bea");
    f.move("A");
    assert.deepEqual(f.store.messages(), []);
    f.store.appendLive("s", [msg("Bea private")]);
    await f.store.read("p", "s");
    assert.equal((f.calls.at(-1) as { options: { headers: Record<string, string> } }).options.headers["x-danil-context"], "bea");
    setDisplayWorkspaceContext("ana");
    f.move("A");
    assert.deepEqual(f.store.messages().map((row) => row.text), ["Ana private"]);
    await f.store.read("p", "s");
    assert.equal((f.calls.at(-1) as { options: { headers: Record<string, string> } }).options.headers["x-danil-context"], "ana");
    setDisplayWorkspaceContext("bea");
    f.move("A");
    assert.deepEqual(f.store.messages().map((row) => row.text), ["Bea private"]);
  } finally { f.dispose(); setDisplayWorkspaceContext(null); }
});

test("cold load with a trailing persisted segment defers only the trailing segment while keeping earlier agent replies", async () => {
  const f = fixture(async <T>() => session([
    { id: "u1", role: "user", text: "first prompt" },
    { id: "a1", role: "agent", text: "first answer" },
    { id: "u2", role: "user", text: "second prompt" },
    { id: "a2", role: "agent", text: "second answer" },
    { id: "u3", role: "user", text: "third prompt" },
    { id: "a3", role: "agent", text: "live third reply" },
  ]) as T);
  try {
    f.store.beginActivity("s", 1000, true);
    f.store.event(event("delta", "live third reply", { starts_message: true, message_id: "native-3" }), metadata);
    f.store.flush();
    f.store.acceptSession("s", await f.store.read("p", "s"), false, f.generation());
    assert.deepEqual(
      f.store.messages().map((row) => row.text),
      ["first prompt", "first answer", "second prompt", "second answer", "third prompt", "live third reply"],
    );
    f.store.event(event("segment_saved", "", { id: "a3" }), metadata);
    assert.deepEqual(
      f.store.messages().map((row) => row.text),
      ["first prompt", "first answer", "second prompt", "second answer", "third prompt", "live third reply"],
    );
    assert.equal(f.store.messages().filter((row) => row.text === "live third reply").length, 1);
  } finally { f.dispose(); }
});


// Ola 1B: hidden threads beyond the cache capacity release their painted state.
const lruPage = (start: number, total: number) => ({ version: 1, start, end: start + 1, total, limit: 1, has_more: start > 0 });
const turnsOf = (id: string, count = 1): Session["turns"] => Array.from({ length: count }, (_, n) => ({ id: `${id}-${n}`, role: "user", text: `${id} ${n}` }));
const loadHidden = (f: ReturnType<typeof fixture>, id: string, count = 1) =>
  f.store.acceptSession(id, session(turnsOf(id, count), { history: lruPage(5, 6) }), false, f.generation());

test("1B-1 loading 15 hidden threads keeps at most N painted and releases pagers and sibling maps", async () => {
  const f = fixture(undefined, { cacheCapacity: 4 });
  for (let n = 1; n <= 15; n++) assert.equal(loadHidden(f, `t${n}`), true);
  assert.deepEqual(Object.keys(f.store.rows()).sort(), ["t12", "t13", "t14", "t15"]);
  for (const id of ["t1", "t11"]) {
    assert.equal(id in f.store.olderAvailable(), false); assert.equal(id in f.store.recentAvailable(), false);
    assert.equal(id in f.store.olderStatus(), false); assert.equal(id in f.store.recentTail(), false);
    assert.equal(await f.store.older("p", id), null, "the released pager is gone");
  }
  assert.equal(f.store.olderAvailable().t15, true);
  const reads = f.calls.length; await f.store.latest("t1");
  assert.equal(f.calls.length, reads, "a released thread has no pager to refresh"); f.dispose();
});

test("1B-2 a cache hit promotes the thread without a new read and the next oldest is released", () => {
  const f = fixture(undefined, { cacheCapacity: 2 });
  loadHidden(f, "t1"); loadHidden(f, "t2");
  const reads = f.calls.length;
  f.store.touch("t1");
  loadHidden(f, "t3");
  assert.equal(f.calls.length, reads, "promotion reads nothing");
  assert.deepEqual(Object.keys(f.store.rows()).sort(), ["t1", "t3"]); f.dispose();
});

test("1B-3 protected threads are never released and drain once unprotected", () => {
  const shown = new Set(["shown"]);
  const f = fixture(undefined, { cacheCapacity: 1, protectedSessions: () => shown });
  loadHidden(f, "s");
  f.store.appendLive("", [msg("draft", "user")]);
  loadHidden(f, "shown");
  f.live.add("A/live"); loadHidden(f, "live");
  f.store.appendOptimistic("unsettled", [msg("own", "user")]);
  f.store.startLoading("loading"); loadHidden(f, "loading");
  f.store.reading("far", true); loadHidden(f, "far");
  f.store.question("asked", { turno: "q-turn", questionRequestId: "q1", preguntas: [{ id: "q1", question: "?", options: [], multiple: false, free_text: false }] });
  f.store.acceptSession("tail", session(turnsOf("tail-old"), { history: lruPage(0, 10) }), false, f.generation());
  f.store.reading("tail", true);
  f.store.acceptSession("tail", session(turnsOf("tail-new"), { history: lruPage(20, 21) }), false, f.generation());
  f.store.reading("tail", false);
  assert.ok(f.store.recentTail().tail?.length);
  for (let n = 1; n <= 6; n++) loadHidden(f, `h${n}`);
  const kept = ["", "s", "shown", "live", "unsettled", "loading", "far", "asked", "tail"];
  assert.deepEqual(Object.keys(f.store.rows()).sort(), [...kept, "h6"].sort());
  shown.clear(); f.live.delete("A/live"); f.store.finishLoading("loading"); f.store.reading("far", false);
  assert.deepEqual(f.store.pruneHidden().sort(), ["far", "live", "loading", "shown"]);
  assert.deepEqual(Object.keys(f.store.rows()).sort(), ["", "asked", "h6", "s", "tail", "unsettled"]); f.dispose();
});

test("1B-4 reopening a released thread reads its whole history again under the current generation", async () => {
  const f = fixture(async <T>() => session(turnsOf("t1", 3)) as T, { cacheCapacity: 1 });
  loadHidden(f, "t1", 3); loadHidden(f, "t2"); loadHidden(f, "t3");
  assert.equal(f.store.rows().t1, undefined);
  f.setActive("t1");
  assert.equal(!f.store.rows().t1, true, "abrirSesion sees no thread and shows the skeleton");
  f.store.startLoading("t1");
  const read = await f.store.read("p", "t1");
  assert.equal(f.store.acceptSession("t1", read, false, f.generation() - 1), false, "a stale generation is ignored");
  assert.equal(f.store.rows().t1, undefined);
  assert.equal(f.store.acceptSession("t1", read, false, f.generation()), true); f.store.finishLoading("t1");
  assert.deepEqual(f.store.messages().map(row => row.turno), ["t1-0", "t1-1", "t1-2"]);
  assert.deepEqual(Object.keys(f.store.rows()).sort(), ["t1", "t3"]); f.dispose();
});

test("1B-5 late streaming facts and a new background turn cannot resurrect a partial copy of a released thread", async () => {
  let saved = turnsOf("t1", 2);
  const f = fixture(async <T>() => session(saved) as T, { cacheCapacity: 1 });
  loadHidden(f, "t1", 2); loadHidden(f, "t2");
  assert.equal("t1" in f.store.rows(), false);
  f.store.event(event("segment_saved", "", { session: "t1", id: "t1-1" }), metadata);
  f.store.event(event("delta", "late", { session: "t1", starts_message: true, message_id: "late" }), metadata);
  f.store.event(event("tool", "Read", { session: "t1" }), metadata);
  f.store.event(event("notice", "late notice", { session: "t1" }), metadata);
  f.store.flush();
  assert.equal("t1" in f.store.rows(), false);
  f.live.add("A/t1");
  f.store.event(event("delta", "new turn", { session: "t1", starts_message: true, message_id: "fresh" }), metadata);
  f.store.appendLive("t1", [msg("notice", "system")]);
  f.store.question("t1", { turno: "t1-q", questionRequestId: "q", preguntas: [] });
  f.store.replay("t1"); f.store.finishSteps("t1"); f.store.flush();
  assert.equal("t1" in f.store.rows(), false, "a new background turn does not paint a thread without its base");
  saved = [...turnsOf("t1", 2), { id: "t1-new", role: "agent", text: "new turn" }];
  f.setActive("t1");
  f.store.acceptSession("t1", await f.store.read("p", "t1"), false, f.generation());
  assert.deepEqual(f.store.messages().map(row => row.turno), ["t1-0", "t1-1", "t1-new"]);
  assert.equal(f.store.messages().some(row => row.text.includes("late")), false);
  f.store.event(event("delta", " more", { session: "t1", message_id: "fresh-2", starts_message: true }), metadata); f.store.flush();
  assert.equal(f.store.rows().t1.vivo.at(-1)?.text, " more", "once read again it streams");
  f.setActive("s");
  f.store.event(event("delta", " again", { session: "t1", message_id: "fresh-3", starts_message: true }), metadata); f.store.flush();
  assert.equal(f.store.rows().t1.vivo.at(-1)?.text, " again", "a complete hidden thread keeps streaming"); f.dispose();
});

test("1B-6 changing workspace keeps live and unsettled threads, keeps their pagers usable and blocks released ids everywhere", async () => {
  const f = fixture();
  for (const id of ["t1", "t2", "t3"]) loadHidden(f, id);
  f.live.add("A/t2");
  f.store.appendOptimistic("o1", [msg("own", "user")]);
  f.move("B");
  assert.deepEqual(f.store.rows(), {});
  for (const id of ["t1", "t2", "t3"]) assert.equal(id in f.store.olderAvailable(), id === "t2");
  f.store.event(event("notice", "late", { session: "t1", workspace: "A" }), metadata);
  f.store.event(event("notice", "kept", { session: "t2", workspace: "A" }), metadata);
  f.move("A");
  assert.deepEqual(Object.keys(f.store.rows()).sort(), ["o1", "t2"], "a released id is not resurrected from another workspace");
  assert.equal(f.store.rows().o1.optimistic?.length, 1, "the unsettled send survives the round trip");
  assert.ok(f.store.rows().t2.vivo.some(row => row.text === "kept"));
  const reads = f.calls.length; await f.store.latest("t2");
  assert.equal(f.calls.length, reads + 1, "the kept pager still reads after close()");
  f.store.event(event("notice", "late", { session: "t1" }), metadata);
  assert.equal("t1" in f.store.rows(), false, "a released id stays released after the round trip");
  f.store.rejectOptimistic("o1", f.store.rows().o1.optimistic!.map(entry => entry.row));
  f.move("B"); f.live.delete("A/t2"); f.move("C"); f.move("A");
  assert.deepEqual(f.store.rows(), {}, "the saved copy of a finished turn was dropped"); f.dispose();
});

test("reconcileMachineWaits limpia «Encendiendo…» al recibir online del relay sin esperar a send_message", async () => {
  const { createThreadsCore, isMachineReadyForWait } = await import("../../../../packages/features/chat/src/queries/threads-store-core.ts");
  const core = createThreadsCore({
    scope: { workspace: () => "ws_1", generation: () => 1, paged: () => false },
    activeSession: () => "s_1",
    project: () => "p_1",
    invoke: async () => ({}) as never,
    route: () => undefined,
    liveThreads: () => new Set(),
  });
  try {
    core.markMachineWait("s_1", { machine: "vm_1", phase: "waking" });
    core.markMachineWait("s_2", { machine: "vm_2", phase: "connecting" });

    core.reconcileMachineWaits([
      { id: "vm_1", local: false, on: false, connection: "starting" },
      { id: "vm_2", local: false, on: true, connection: "unknown" },
    ]);
    assert.equal(core.machineWaits().s_1?.phase, "waking");
    assert.equal(core.machineWaits().s_2?.phase, "connecting");
    assert.equal(isMachineReadyForWait("vm_1", [{ id: "vm_1", local: false, on: false, connection: "starting" }]), false);

    const onlineRows = [
      { id: "vm_1", local: false, on: true, connection: "online" },
      { id: "vm_2", local: false, on: true, connection: "unknown" },
    ];
    core.reconcileMachineWaits(onlineRows);
    assert.equal(core.machineWaits().s_1, undefined, "la espera de vm_1 se limpia al pasar a online");
    assert.equal(core.machineWaits().s_2?.phase, "connecting", "vm_2 en connection=unknown sigue esperando");
    assert.equal(isMachineReadyForWait("vm_1", onlineRows), true);
  } finally {
    core.dispose();
  }
});
