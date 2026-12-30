import assert from "node:assert/strict";
import test from "node:test";
import { activityElapsed, createActivityProjection } from "../../../../packages/features/chat/src/model/activity.ts";
import type { Msg } from "../../../../packages/features/chat/src/index.ts";
const message = (text: string, extra: Partial<Msg> = {}): Msg => ({ role: "agent", text, ...extra });

test("last observed action follows updates to an earlier native message, not array position", () => {
  const model = createActivityProjection(); model.begin("A", "s", 1_000);
  const reasoning = message("already answered", { nativeMessageId: "native", razonamiento: [{ text: "first" }] });
  const tool = message("Read", { role: "system", meta: "usó" });
  model.observe("A", "s", [], [reasoning]); model.observe("A", "s", [reasoning], [reasoning, tool]);
  assert.equal(model.project("A", "s", [reasoning, tool])[0].observation?.message, tool);
  const updated = { ...reasoning, razonamiento: [{ text: "first continued" }] };
  model.observe("A", "s", [reasoning, tool], [updated, tool]);
  assert.equal(model.project("A", "s", [updated, tool])[0].observation?.message, updated);
  assert.equal(model.project("A", "s", [updated, tool])[0].observation?.kind, "thinking");
  const savedTool = { ...tool, tramo: "saved" };
  model.observe("A", "s", [updated, tool], [updated, savedTool]);
  assert.equal(model.project("A", "s", [updated, savedTool])[0].observation?.message, updated);
});

test("question permission and an injected user never create a turn boundary", () => {
  const model = createActivityProjection(); model.begin("A", "s", 1_000);
  const first = message("first"), steer = message("continue", { role: "user", inyectado: { tras: null } });
  const question = message("", { questionRequestId: "request", preguntas: [] });
  const permission = message("decision", { role: "user" }), last = message("last");
  const rows = [first, steer, question, permission, last]; model.observe("A", "s", [], rows);
  const activities = model.project("A", "s", rows);
  assert.equal(activities.length, 1); assert.equal(activities[0].anchor, first); assert.deepEqual(activities[0].messages, rows);
});
test("a message sent while the turn only waits for a background child gets its own row below it", () => {
  const model = createActivityProjection();
  const first = message("first prompt", { role: "user", turno: "u1" });
  model.begin("A", "s", 1_000, [first], true, "u1");
  const tool = message("ssh", { role: "system", meta: "usó" });
  model.observe("A", "s", [first], [first, tool]);
  assert.equal(model.continueWith("A", "s", 5_000, [first, tool], "u2"), true);
  const second = message("second prompt", { role: "user", turno: "u2" });
  model.observe("A", "s", [first, tool], [first, tool, second]);
  // The engine is still in the same turn: its next `started` and `done` name the first input.
  model.begin("A", "s", 1_000, null, true, "u1");
  const rows = [first, tool, second];
  let [before, now] = model.project("A", "s", rows);
  assert.equal(before.active, false); assert.equal(before.anchorIndex, 1); assert.deepEqual(before.messages, [tool]);
  assert.equal(now.active, true); assert.equal(now.anchorIndex, 3); assert.equal(now.startedAt, 5_000);
  const answer = message("answer", { turno: "a2", duration_ms: 900 });
  model.observe("A", "s", rows, [...rows, answer]);
  model.finish("A", "s", "done", { agentTurnId: "a2", inputTurnId: "u1" });
  [before, now] = model.project("A", "s", [...rows, answer]);
  assert.equal(now.active, false); assert.equal(now.anchorIndex, 3); assert.ok(now.messages.includes(answer));
  assert.equal(before.anchorIndex, 1);
  assert.equal(model.continueWith("A", "s", 6_000, rows, "u3"), false, "a closed turn has nothing to continue");
});
test("an active turn keeps the rows it already showed when a re-read cannot bind them", () => {
  const model = createActivityProjection();
  model.begin("A", "s", 1_000, []);
  const prompt = message("prompt", { role: "user" });
  const tool = message("Read a.ts", { role: "system", meta: "usó" });
  model.observe("A", "s", [], [prompt, tool]);
  assert.equal(model.project("A", "s", [prompt, tool])[0].messages.length, 2);
  // Una relectura trae objetos nuevos y todavía sin el id de turno que los ata
  // al registro: el dueño se resuelve por identidad y por `clave`, y aquí falla.
  const rereadPrompt = message("prompt", { role: "user", clave: "otro:0" });
  const rereadTool = message("Read a.ts", { role: "system", meta: "usó", clave: "otro:1" });
  model.reconcile("A", "s", [prompt, tool], [rereadPrompt, rereadTool], false);
  const kept = model.project("A", "s", [rereadPrompt, rereadTool])[0];
  assert.equal(kept.active, true);
  assert.ok(kept.messages.some(row => row.meta === "usó"), "the tool row already shown survives the re-read");
  assert.ok(kept.anchorIndex >= 0 && kept.anchorIndex <= 2, "the row stays inside the thread");
});

test("preserving prior tools on re-read still keeps fresh duration and failure outcome", () => {
  const model = createActivityProjection();
  model.begin("A", "s", 1_000, []);
  const tool1 = message("Read a.ts", { role: "system", meta: "usó" });
  const tool2 = message("Edit b.ts", { role: "system", meta: "usó" });
  model.observe("A", "s", [], [tool1, tool2]);
  assert.equal(model.project("A", "s", [tool1, tool2])[0].messages.length, 2);

  // Partial re-read with only 1 tool keeps both tools.
  const partialTool = message("Read a.ts", { role: "system", meta: "usó", turno: "t1" });
  model.observe("A", "s", [tool1, tool2], [partialTool]);
  assert.equal(model.project("A", "s", [partialTool])[0].messages.filter(m => m.meta === "usó").length, 2);

  // Closing with final answer + duration_ms (no tools in fresh) keeps tools AND duration_ms.
  model.finish("A", "s", "done");
  const finalAnswer = message("Listo", { role: "agent", turno: "t1", duration_ms: 4_200 });
  model.reconcile("A", "s", [tool1, tool2], [finalAnswer], true);
  const doneActivity = model.project("A", "s", [finalAnswer])[0];
  assert.equal(doneActivity.durationMs, 4_200);
  assert.equal(doneActivity.outcome, "done");
  assert.equal(doneActivity.messages.filter(m => m.meta === "usó").length, 2);
});

test("elapsed uses the real epoch and unknown start remains unknown", () => {
  assert.equal(activityElapsed(1_000, 6_000), 5_000); assert.equal(activityElapsed(null, 6_000), null);
  assert.equal(activityElapsed(0, 6_000), null); assert.equal(activityElapsed(7_000, 6_000), 0);
  const model = createActivityProjection(); model.begin("A", "s", null);
  assert.equal(model.project("A", "s", [])[0].startedAt, null);
});
test("thread owner publishes begin and finish without waiting for another message", async () => {
  const { createRoot, createEffect } = await import("solid-js");
  const { createThreadsStore } = await import("../../../../packages/features/chat/src/queries/threads-store.ts");
  const states: boolean[] = [];
  const f = createRoot(dispose => {
    const store = createThreadsStore({ scope: { workspace: () => "A", generation: () => 1, paged: () => false },
      activeSession: () => "s", project: () => "p", invoke: async <T>() => ({ turns: [] }) as T,
      route: () => undefined, liveThreads: () => new Set() });
    createEffect(() => { const activities = store.activities("s", store.messages()); states.push(activities[0]?.active ?? false); });
    return { store, dispose: () => { store.dispose(); dispose(); } };
  });
  await Promise.resolve(); f.store.replaceHistory("s", [], true); f.store.beginActivity("s", 1_000); assert.equal(states.at(-1), true);
  f.store.appendLive("s", [message("answer")]); f.store.finishActivity("s"); assert.equal(states.at(-1), false);
  const key = f.store.activities("s", f.store.messages())[0].key;
  f.store.replaceHistory("s", [message("answer", { turno: "persisted", clave: "persisted:0", duration_ms: 10 })], true);
  const completed = f.store.activities("s", f.store.messages())[0]; assert.equal(completed.key, key); assert.equal(completed.active, false);
  f.dispose();
});
test("closed run does not adopt unknown older history prepended before its saved frontier", () => {
  const model = createActivityProjection(); const history = message("known history", { turno: "known", clave: "known:0" });
  model.begin("A", "s", 1_000, [history]); const live = message("current"); model.observe("A", "s", [], [live]); model.finish("A", "s");
  const older = message("older", { turno: "older", clave: "older:0" }); model.reconcile("A", "s", [history], [older, history], true);
  assert.deepEqual(model.project("A", "s", [older, history, live])[0].messages, [live]);
  const unknown = createActivityProjection(); unknown.begin("A", "s", null); unknown.finish("A", "s");
  unknown.reconcile("A", "s", [], [older], true); assert.deepEqual(unknown.project("A", "s", [older]), []);
});
test("dropping a thread and resetting service remove its presentation activity", async () => {
  const { createRoot } = await import("solid-js");
  const { createThreadsStore } = await import("../../../../packages/features/chat/src/queries/threads-store.ts");
  const f = createRoot(dispose => {
    const store = createThreadsStore({ scope: { workspace: () => "A", generation: () => 1, paged: () => false }, activeSession: () => "s", project: () => "p",
      invoke: async <T>() => ({ turns: [] }) as T, route: () => undefined, liveThreads: () => new Set() });
    return { store, dispose: () => { store.dispose(); dispose(); } };
  });
  try {
    f.store.beginActivity("s", 1_000); f.store.appendLive("s", [message("first")]); f.store.drop("s");
    assert.deepEqual(f.store.activities("s", f.store.messages()), []);
    f.store.beginActivity("s", 2_000); f.store.appendLive("s", [message("second")]); f.store.resetService();
    assert.deepEqual(f.store.activities("s", f.store.messages()), []);
  } finally { f.dispose(); }
});

for (const startedOnSession of [false, true]) test(`adoption keeps the active draft after older closed session history (${startedOnSession ? "started" : "not started"})`, () => {
  const model = createActivityProjection(), old = message("previous", { turno: "old", clave: "old:0" });
  model.begin("A", "s", 1_000, []); model.observe("A", "s", [], [old]); model.finish("A", "s");
  const oldKey = model.project("A", "s", [old])[0].key;
  model.begin("A", "", 2_000, []);
  const draft = message("draft output"); model.observe("A", "", [], [draft]);
  const draftKey = model.project("A", "", [draft])[0].key;
  const answer = message("session output");
  if (startedOnSession) { model.begin("A", "s", 2_100, [old]); model.observe("A", "s", [], [answer]); }
  model.adopt("A", "", "s");
  const visible = [old, draft, ...(startedOnSession ? [answer] : [])];
  const adopted = model.project("A", "s", visible);
  assert.equal(adopted.find(activity => activity.key === oldKey)?.active, false);
  assert.deepEqual(adopted.filter(activity => activity.active).map(activity => activity.key), [draftKey]);
  assert.equal(model.finish("A", "s"), true);
  assert.equal(model.project("A", "s", visible).some(activity => activity.active), false);
  model.begin("A", "s", 3_000, visible);
  const next = message("next output"); model.observe("A", "s", [], [next]); model.finish("A", "s");
  assert.equal(model.project("A", "s", [...visible, next]).some(activity => activity.active), false);
});

for (const deferred of [false, true]) test(`recovered active activity stays between accepted input and saved response (${deferred ? "deferred history" : "snapshot"})`, () => {
  const model = createActivityProjection();
  const user = message("hola", { role: "user", turno: "u", clave: "u:0" });
  const answer = message("saved response", { turno: "a", clave: "a:0" });
  model.begin("A", "s", null, deferred ? null : [user, answer]);
  if (deferred) model.reconcile("A", "s", [], [user, answer], false);
  const activity = model.project("A", "s", [user, answer])[0];
  assert.equal(activity.anchor, answer); assert.equal(activity.anchorIndex, 1);
  assert.deepEqual(activity.messages, [], "placement does not invent history ownership");
  assert.equal(activity.active, true);
});

test("live output before recent history does not confirm a cached historical input", () => {
  const model = createActivityProjection();
  const oldUser = message("old input", { role: "user", turno: "old-u", clave: "old-u:0" });
  const oldAnswer = message("old answer", { turno: "old-a", clave: "old-a:0" });
  const user = message("external input", { role: "user", turno: "new-u", clave: "new-u:0" });
  const answer = message("external answer", { turno: "new-a", clave: "new-a:0" });
  const live = message("output arriving before history");
  model.begin("A", "s", 1_000, [oldUser, oldAnswer]);
  model.observe("A", "s", [], [live]);
  model.reconcile("A", "s", [oldUser, oldAnswer], [oldUser, oldAnswer, user, answer], false);
  const activity = model.project("A", "s", [oldUser, oldAnswer, user, answer, live])[0];
  assert.equal(activity.anchor, answer); assert.equal(activity.anchorIndex, 3);
  assert.deepEqual(activity.messages, [live]);
  model.reconcile("A", "s", [user, answer], [oldUser, oldAnswer], false, true);
  assert.equal(model.project("A", "s", [oldUser, oldAnswer, user, answer, live])[0].anchor, answer);
});

test("execution confirmation upgrades a pending activity without inventing a timestamp or output", () => {
  const model = createActivityProjection();
  model.begin("A", "s", null);
  const pending = model.project("A", "s", [])[0];
  assert.equal(pending.startConfirmed, false);
  assert.equal(model.begin("A", "s", null, null, true), true);
  const confirmed = model.project("A", "s", [])[0];
  assert.equal(confirmed.key, pending.key);
  assert.equal(confirmed.startConfirmed, true);
  assert.equal(confirmed.startedAt, null);
  assert.equal(confirmed.observation, null);
  assert.deepEqual(confirmed.messages, []);
  assert.equal(model.begin("A", "s", null, null, true), false);
  model.begin("A", "s", null);
  assert.equal(model.project("A", "s", [])[0].startConfirmed, true);
});

for (const confirmedDraft of [false, true]) test(`adoption preserves execution confirmation from ${confirmedDraft ? "draft" : "runtime"}`, () => {
  const model = createActivityProjection();
  model.begin("A", "", null, [], confirmedDraft);
  model.begin("A", "s", null, [], !confirmedDraft);
  model.adopt("A", "", "s");
  const activities = model.project("A", "s", []);
  assert.equal(activities.length, 1);
  assert.equal(activities[0].startConfirmed, true);
  assert.equal(activities[0].startedAt, null);
});

for (const field of ["turno", "tramo"] as const) test(`replayed output with a known ${field} keeps its closed owner`, () => {
  const model = createActivityProjection();
  const old = message("old output", { [field]: "old-segment" });
  model.begin("A", "s", 1_000);
  model.observe("A", "s", [], [old]);
  const oldKey = model.project("A", "s", [old])[0].key;
  model.finish("A", "s");
  model.begin("A", "s", null, [], true);
  const replay = { ...old };
  const current = message("new output");
  model.observe("A", "s", [], [replay, current]);
  const activities = model.project("A", "s", [replay, current]);
  assert.deepEqual(activities.find(activity => activity.key === oldKey)?.messages, [replay]);
  assert.deepEqual(activities.find(activity => activity.active)?.messages, [current]);
});

test("an optimistically interrupted turn keeps its interrupted outcome and never anchors below trailing stop failures", () => {
  const emptyModel = createActivityProjection();
  emptyModel.begin("A", "s", 1_000, []);
  emptyModel.finish("A", "s", "interrupted");
  assert.deepEqual(emptyModel.project("A", "s", []), [], "interrupted turn without work is hidden");

  const model = createActivityProjection();
  model.begin("A", "s", 1_000, []);
  const tool = message("Read a.ts", { role: "system", meta: "usó" });
  model.observe("A", "s", [], [tool]);
  assert.equal(model.project("A", "s", [tool])[0].messages.length, 1);
  model.finish("A", "s", "interrupted");
  const persisted = message("Compilando…", { turno: "t1", duration_ms: 8_000 });
  const stopFailure = message("No se pudo detener el turno", { role: "system", meta: "fallo", fallo: { clase: "stop_failed", detail: "" } });
  const projected = model.project("A", "s", [persisted, stopFailure]);
  assert.equal(projected.length, 1);
  assert.equal(projected[0].outcome, "interrupted");
  assert.equal(projected[0].anchorIndex, 1, "detached closed activity stays before trailing failure row");

  // A subsequent `done { ok: false }` (`failed`) must not overwrite an optimistic `interrupted` close.
  assert.equal(model.finish("A", "s", "failed"), false);
  assert.equal(model.project("A", "s", [persisted, stopFailure])[0].outcome, "interrupted");
});

test("new live turn after a persisted question turn does not steal the prior user prompt as its anchor", () => {
  const model = createActivityProjection();
  const user = message("Empieza", { role: "user", turno: "u-p1", clave: "u-p1:0" });
  const tool = message("Bash", { role: "system", meta: "usó", turno: "t-antes", clave: "t-antes:0" });
  const qTurn = message("Antes de seguir", { role: "agent", turno: "t-tres", clave: "t-tres:0", preguntas: [{ id: "q1" } as never] });
  const answers = message("Hecho", { role: "user", turno: "resp-1", clave: "resp-1:0", respuestas: [{ turn: "t-tres", question: "q1", chosen: ["o1"], text: "Hecho" } as never] });
  const before = [user, tool, qTurn, answers];
  model.begin("A", "s", 2_000, before);
  const nextQuestion = message("", { role: "agent", turno: "t-otra", questionRequestId: "req-p1b", preguntas: [{ id: "q1" } as never] });
  model.observe("A", "s", before, [...before, nextQuestion]);
  const activities = model.project("A", "s", [...before, nextQuestion]);
  assert.equal(activities.length, 1);
  assert.equal(activities[0].anchorIndex, 4, "new live activity anchors at the new turn, never above the prior persisted question turn");
});

test("appendOptimistic before beginActivity anchors the new active run after the optimistic user message", () => {
  const model = createActivityProjection();
  const prevUser = message("turno 1", { role: "user", turno: "u1", clave: "u1:0" });
  const prevTool = message("Read a.ts", { role: "system", meta: "usó", tramo: "a1" });
  const artifacts = message("", { role: "system", artefactos: [{ rel: "a.js", bytes: 10, revision: false }] });
  const nextUser = message("turno 2", { role: "user", inyectado: { tras: "u1" } });

  model.begin("A", "s", 1_000, [prevUser]);
  model.observe("A", "s", [prevUser], [prevUser, prevTool, artifacts]);
  model.finish("A", "s", "done");

  // Optimistic message is appended BEFORE begin() snapshots the thread (matching send.ts order).
  const beforeBegin = [prevUser, prevTool, artifacts, nextUser];
  model.observe("A", "s", [prevUser, prevTool, artifacts], beforeBegin);
  model.begin("A", "s", 20_000, beforeBegin);

  const visible = [...beforeBegin];
  const activities = model.project("A", "s", visible);
  assert.equal(activities.length, 2);
  assert.equal(activities[0].active, false);
  assert.equal(activities[1].active, true);
  assert.equal(activities[1].anchorIndex, visible.length, "active turn anchors after the optimistic user bubble");
});

test("first turn of a new task with optimistic user reconciles without leaving a phantom trailing activity or leaking edits into turn 2", () => {
  const model = createActivityProjection();
  // Exact Mebsuta sequence: optimistic user bubble appended to draft BEFORE beginActivity("", ...).
  const optimisticUser1 = message("Prueba 1 utilizando danil light model", { role: "user" });
  model.begin("A", "", 1_000, [optimisticUser1]);
  model.adopt("A", "", "s");
  const editStep = message("Edit", {
    role: "system",
    meta: "usó",
    paso: { nombre: "Edit", clase: "editar", corriendo: false, ok: true, objetivo: "prueba-ligero.txt", detalle: null },
  });
  model.observe("A", "s", [optimisticUser1], [optimisticUser1, editStep]);
  assert.equal(model.project("A", "s", [optimisticUser1, editStep]).length, 1);

  model.finish("A", "s", "done");
  const persistedUser1 = message("Prueba 1 utilizando danil light model", { role: "user", turno: "u1", clave: "u1:0" });
  const persistedAgent1 = message("Los tres pasos funcionaron", { role: "agent", turno: "a1", clave: "a1:0", duration_ms: 78_890 });
  model.reconcile("A", "s", [], [persistedUser1, persistedAgent1], true);

  const afterTurn1 = model.project("A", "s", [persistedUser1, persistedAgent1]);
  assert.equal(afterTurn1.length, 1, "only one activity record exists after turn 1 settles");
  assert.equal(afterTurn1[0].anchor, persistedAgent1);
  assert.equal(afterTurn1[0].anchorIndex, 1, "turn 1 activity stays anchored on turn 1, not at visible.length");
  assert.equal(afterTurn1[0].durationMs, 78_890);

  // Turn 2 asks a plain question with no file edits: turn 1's Edit step must never leak into turn 2.
  const optimisticUser2 = message("qué modelo eres?", { role: "user" });
  const beforeTurn2 = [persistedUser1, persistedAgent1, optimisticUser2];
  model.observe("A", "s", [persistedUser1, persistedAgent1], beforeTurn2);
  model.begin("A", "s", 90_000, beforeTurn2, true);
  const afterTurn2Start = model.project("A", "s", beforeTurn2);
  assert.equal(afterTurn2Start.length, 2);
  assert.equal(afterTurn2Start[0].anchorIndex, 1);
  assert.equal(afterTurn2Start[1].active, true);
  assert.equal(afterTurn2Start[1].anchorIndex, 3);
  assert.equal(afterTurn2Start[1].messages.some((m) => m.paso?.clase === "editar"), false, "turn 2 must not inherit turn 1 edit steps");
});

test("deterministic input_turn_id and done.id correlation binds a turn even when begin started without prior history", () => {
  const model = createActivityProjection();
  // External/reconnected start with before=null (unknown baseline).
  model.begin("A", "s", 1_000, null, true, "u1");
  const liveStep = message("Read", {
    role: "system",
    meta: "usó",
    paso: { nombre: "Read", clase: "leer", corriendo: false, ok: true, objetivo: "README.md", detalle: null },
  });
  model.observe("A", "s", [], [liveStep]);
  model.finish("A", "s", "done", { agentTurnId: "a1", inputTurnId: "u1" });

  const persistedUser = message("hola", { role: "user", turno: "u1", clave: "u1:0" });
  const persistedAgent = message("listo", { role: "agent", turno: "a1", clave: "a1:0", duration_ms: 4_500 });
  model.reconcile("A", "s", [], [persistedUser, persistedAgent], true);

  const projected = model.project("A", "s", [persistedUser, persistedAgent]);
  assert.equal(projected.length, 1);
  assert.equal(projected[0].anchor, persistedAgent);
  assert.equal(projected[0].anchorIndex, 1);
  assert.equal(projected[0].durationMs, 4_500);
});

test("autonomous wakeup without a new user message never steals the previous turn's anchor or duration", () => {
  const model = createActivityProjection();
  const user1 = message("pon un timer de 10s", { role: "user", turno: "u1", clave: "u1:0" });
  const tool1 = message("schedule", {
    role: "system",
    meta: "usó",
    tramo: "a1",
    clave: "a1:0",
    paso: { nombre: "schedule", clase: "otro", corriendo: false, ok: true, objetivo: null, detalle: null },
  });
  const agent1 = message("Listo, timer programado.", { role: "agent", turno: "a1", clave: "a1:1", duration_ms: 17_865 });
  model.begin("A", "s", 1_000, [user1], true, "u1");
  model.observe("A", "s", [user1], [user1, tool1, agent1]);
  model.finish("A", "s", "done", { agentTurnId: "a1", inputTurnId: "u1" });
  const afterTurn1 = [user1, tool1, agent1];
  model.reconcile("A", "s", afterTurn1, afterTurn1, true);

  // Autonomous timer wakeup starts AFTER settled agent1 with no new user message (`inputTurnId: null`).
  model.begin("A", "s", 18_000, afterTurn1, true, null);
  const whileRunning = model.project("A", "s", afterTurn1);
  assert.equal(whileRunning.length, 2);
  assert.equal(whileRunning[0].anchorIndex, 1, "turn 1 stays anchored right after user1");
  assert.equal(whileRunning[0].durationMs, 17_865);
  assert.equal(whileRunning[1].anchorIndex, 3, "autonomous wakeup must anchor AFTER settled agent1, never above it");

  const wakeupAgent = message("WAKEUP_OK", { role: "agent", turno: "a2", clave: "a2:0", duration_ms: 89 });
  model.observe("A", "s", afterTurn1, [...afterTurn1, wakeupAgent]);
  model.finish("A", "s", "done", { agentTurnId: "a2", inputTurnId: null });
  const afterWakeup = [...afterTurn1, wakeupAgent];
  model.reconcile("A", "s", afterTurn1, afterWakeup, true);

  const projected = model.project("A", "s", afterWakeup);
  assert.equal(projected.length, 2);
  assert.equal(projected[0].anchorIndex, 1);
  assert.equal(projected[0].durationMs, 17_865, "turn 1 preserves its own 17.8s duration");
  assert.equal(projected[1].anchorIndex, 3, "wakeup anchors at its own reply, never colliding with turn 1");
  assert.equal(projected[1].durationMs, 89);
});
