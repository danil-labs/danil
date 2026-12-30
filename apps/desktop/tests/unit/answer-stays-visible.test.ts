/** Lo que ya fue la respuesta a la persona no se esconde en la fila de actividad, ni en vivo ni al recargar. */
import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
import "../helpers/catalog.ts";
import { createChatBlocksCache } from "../../../../packages/features/chat/src/model/chatBlocksCache.ts";
import type { Msg } from "../../../../packages/features/chat/src/model/messageTypes.ts";
import { sealLiveIntoBase } from "../../../../packages/features/chat/src/model/turnSeal.ts";
import { transcripcion, type ChatEvent, type Turn } from "../../../../packages/features/chat/src/model/transcript.ts";
import { createChatEvents } from "../../../../packages/features/chat/src/queries/chat-events.ts";
import { createThreadsStore } from "../../../../packages/features/chat/src/queries/threads-store.ts";
import { pasoDe } from "../../../../packages/ui/src/lib/steps.ts";

const mcpNoticeLabels = { "chat.notice.free_router_mcp_unavailable": "mcp", "chat.notice.mcp_reserved_env": "mcp" };

const NARRATION = "Reviso el servidor.";
const ANSWER = "## Primero: qué es la atención cruzada\n\n![Diagrama](salida/atencion.png)\n\n¿Cuál prefieres?";
const NOTICE = "Novedades del procesamiento.";
const user: Msg = { role: "user", text: "hola", turno: "u1" };

function split(msgs: readonly Msg[], activities: Parameters<ReturnType<typeof createChatBlocksCache>["build"]>[0]["activities"], busy: boolean) {
  const blocks = createChatBlocksCache().build({ msgs, activities, busy, hasHandoff: false, mcpNoticeLabels,
    activityOwners: new Map(activities.flatMap((a) => a.messages.map((m) => [m, a] as const))),
    helpers: { isInterruption: () => false, systemStep: (m) => pasoDe(m.text) } }, undefined);
  return {
    visible: blocks.flatMap((b) => (b.tipo === "trabajo" ? [b.msg.text.trim()] : [])),
    folded: blocks.flatMap((b) => b.activity?.messages.flatMap((m) => m.razonamiento?.map((r) => r.text.trim()) ?? []) ?? []),
  };
}

/** El hilo vivo de verdad: eventos del motor, dueño de la actividad y bloques. `observed` apaga la fila observada. */
function live(observed: boolean) {
  return createRoot((dispose) => {
    const store = createThreadsStore({ scope: { workspace: () => "A", generation: () => 1, paged: () => false }, activeSession: () => "s", project: () => "p",
      invoke: async <T>() => ({ turns: [], provider: "claude" }) as T, route: () => ({ headers: {} }), liveThreads: () => new Set<string>() });
    const send = (kind: ChatEvent["kind"], text = "", extra: Partial<ChatEvent> = {}) =>
      store.event({ kind, text, session: "s", meta: null, ok: null, request_id: null, ...extra }, { author: null });
    store.appendPersisted("s", [user]);
    if (observed) store.beginActivity("s", 1_000, true, "u1");
    return {
      store, send,
      say: (text: string) => send("delta", text, { starts_message: true }),
      tool: (id: string) => { send("tool", "Bash", { id, target: id }); send("tool_done", "Bash", { id, ok: true }); },
      show: (busy = true) => { store.flush(); return split(store.messages(), observed ? store.activities("s", store.messages()) : [], busy); },
      dispose: () => { store.dispose(); dispose(); },
    };
  });
}

for (const observed of [true, false]) {
  const label = observed ? "observed activity" : "live tail";
  test(`${label}: a finished answer stays visible when a subagent notice follows it`, () => {
    const f = live(observed);
    f.say(NARRATION); f.tool("a"); f.say(ANSWER); f.send("background"); f.say(NOTICE);
    assert.deepEqual(f.show(), { visible: [ANSWER, NOTICE], folded: [NARRATION] });
    f.send("background"); f.tool("b");
    assert.deepEqual(f.show(), { visible: [ANSWER, NOTICE], folded: [NARRATION] });
    f.dispose();
  });

  test(`${label}: a finished answer stays visible while the turn goes on with another tool`, () => {
    const f = live(observed);
    f.tool("a"); f.say(ANSWER); f.send("background"); f.tool("b");
    assert.deepEqual(f.show(), { visible: [ANSWER], folded: [] });
    f.say(NARRATION); f.tool("c");
    assert.deepEqual(f.show(), { visible: [ANSWER], folded: [NARRATION] }, "what follows the answer is narration again");
    f.dispose();
  });

  test(`${label}: a background process notice opens another turn before the closed one is read back`, () => {
    const f = live(observed);
    f.say(NARRATION); f.tool("a"); f.say(ANSWER);
    // `done`: settleTurn closes the row and the steps; the next `started` discards its read.
    if (observed) f.store.finishActivity("s", "A", "done", { agentTurnId: "a1", inputTurnId: "u1" });
    f.store.finishSteps("s");
    if (observed) f.store.beginActivity("s", 2_000, true, null);
    f.tool("b"); f.say(NOTICE);
    assert.deepEqual(f.show(), { visible: [ANSWER, NOTICE], folded: [NARRATION] });
    f.dispose();
  });

  test(`${label}: narration between tools still folds without an engine signal`, () => {
    const f = live(observed);
    f.say(NARRATION); f.tool("a"); f.say(ANSWER); f.tool("b");
    assert.deepEqual(f.show(), { visible: [], folded: [NARRATION, ANSWER] });
    f.say("Listo.");
    assert.deepEqual(f.show(), { visible: ["Listo."], folded: [NARRATION, ANSWER] });
    f.dispose();
  });
}

const tool = (name: string) => ({ name: "Bash", target: name, ok: true });
const saved = (pieces: Turn["pieces"], answer_ends?: number[]): Turn[] => [
  { role: "user", id: "u1", text: "hola" } as Turn,
  { role: "agent", id: "a1", text: "", tools: [tool("a"), tool("b")], pieces, duration_ms: 900, ...(answer_ends ? { answer_ends } : {}) } as Turn,
].map((t) => (t.role === "agent" ? { ...t, text: (t.pieces ?? []).flatMap((p) => ("text" in p ? [p.text] : [])).join("") } : t));
const history = (turns: Turn[]) => split(transcripcion(turns), [], false);
const NOTICE_LATER: Turn["pieces"] = [{ text: NARRATION }, { tool: 0 }, { text: ANSWER }, { tool: 1 }, { text: NOTICE }];

test("history: the engine's answer_ends keeps the earlier answer visible", () => {
  assert.deepEqual(history(saved(NOTICE_LATER, [3])), { visible: [ANSWER, NOTICE], folded: [NARRATION] });
  assert.deepEqual(history(saved([{ text: NARRATION }, { tool: 0 }, { text: ANSWER }, { text: NOTICE }], [3])),
    { visible: [ANSWER, NOTICE], folded: [NARRATION] }, "a notice without tools is not glued to the answer");
  assert.deepEqual(history(saved([{ tool: 0 }, { text: ANSWER }, { tool: 1 }], [2])), { visible: [ANSWER], folded: [] });
});

test("history: without answer_ends, or with out-of-range ones, only the last text is the answer", () => {
  for (const ends of [undefined, [], [0]]) assert.deepEqual(history(saved(NOTICE_LATER, ends)), { visible: [NOTICE], folded: [NARRATION, ANSWER] });
  assert.deepEqual(history(saved(NOTICE_LATER, [99])), { visible: [NOTICE], folded: [NARRATION, ANSWER] });
});

test("closing a turn saved by an engine without answer_ends keeps what was seen live", () => {
  const vivo: Msg[] = [
    { role: "agent", text: NARRATION }, { role: "system", text: "Bash", meta: "usó", paso: pasoDe("Bash", "a", { ok: true }) },
    { role: "agent", text: ANSWER, respondido: true }, { role: "system", text: "Bash", meta: "usó", paso: pasoDe("Bash", "b", { ok: true }) },
    { role: "agent", text: NOTICE },
  ];
  const [before, ...rest] = transcripcion(saved(NOTICE_LATER));
  const sealed = sealLiveIntoBase([before], vivo, [before, ...rest]);
  assert.deepEqual(split(sealed, [], false), { visible: [ANSWER, NOTICE], folded: [NARRATION] });
});

test("the background event marks the answer before the queued message goes in, and only frees the open workspace", () => {
  const steps: string[] = [];
  const own: Record<string, unknown> = {
    threads: { event: (e: ChatEvent) => steps.push(`paint ${e.kind}`), flush: () => steps.push("flush") },
    setEnFondo: () => steps.push("free"), mandarAhora: async (id: string) => { steps.push(`send ${id}`); },
    cola: () => [{ id: "q1" }], enFondo: () => [], editando: () => null, sessionId: () => "s", agent: () => "claude",
    firmas: {}, modelosEnVivo: {}, liveThreads: new Set(['["B","s"]', "B:s", "B/s"]), workspaceActivo: () => "A",
    esDelWorkspaceAbierto: (w?: string) => !w || w === "A", handoff: { view: () => ({ stopping: false, pending: null }) },
    reintento: () => null, filaDe: () => null, conversationScope: (id: string) => id,
  };
  const deps = new Proxy(own, { get: (target, key: string) => key in target ? target[key] : () => undefined });
  const { alEventoDeChat } = createChatEvents(deps as unknown as Parameters<typeof createChatEvents>[0]);
  const background = (workspace: string) => alEventoDeChat({ payload: { kind: "background", session: "s", workspace, text: "", meta: null, ok: null, request_id: null } } as unknown as Parameters<typeof alEventoDeChat>[0]);
  background("A");
  assert.deepEqual(steps, ["flush", "paint background", "free", "send q1"]);
  steps.length = 0;
  background("B");
  assert.ok(!steps.includes("free") && !steps.includes("send q1"));
});
