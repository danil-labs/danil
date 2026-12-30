import assert from "node:assert/strict";
import test from "node:test";
import { coalesceLiveActivity, consolidateTurnActivities, visibleActivityMessages, placeActivities, isActivityOnlyMessage, type ActivityBlock, type PresentedActivityBlock } from "../../../../packages/features/chat/src/model/activityBlocks.ts";
import { pasoDe } from "../../../../packages/ui/src/lib/steps.ts";
type Message = { nativeMessageId?: string; turno?: string; duration_ms?: number; text: string; preguntas?: unknown[] };
const work = (i: number, msg: Message): ActivityBlock<Message> => ({ tipo: "trabajo", i, msg, pasos: [] });

test("completed and unknown messages do not get reclassified as live progress", () => {
  for (const previous of [{ turno: "saved", text: "old" }, { duration_ms: 12, text: "old", nativeMessageId: "1" }, { text: "unknown" }]) {
    const input = [work(0, previous), work(2, { nativeMessageId: "2", text: "new" })];
    assert.equal(coalesceLiveActivity(input, true), input);
  }
});
test("finished history and intervening user or failure rows preserve their boundaries", () => {
  const first = work(0, { nativeMessageId: "1", text: "one" }), last = work(2, { nativeMessageId: "2", text: "two" });
  const input: ActivityBlock<Message>[] = [first, { tipo: "msg", i: 1, msg: { text: "user or error" } }, last];
  assert.equal(coalesceLiveActivity(input, true), input); assert.equal(coalesceLiveActivity([first, last], false).length, 2);
});

test("search keeps both same-ID answers and answers before a tool tail, excluding explicit hidden progress", () => {
  const first = { nativeMessageId: "same", text: "Primera respuesta única" }, last = { nativeMessageId: "same", text: "Segunda respuesta distinta" };
  const grouped = coalesceLiveActivity([work(0, first), work(2, last)], true)[0];
  assert.deepEqual(visibleActivityMessages(grouped), [first, last]);
  const tail = coalesceLiveActivity([work(0, first), { tipo: "pasos", pasos: [], i: 1 }], true)[0];
  assert.deepEqual(visibleActivityMessages(tail), [first]);
  assert.deepEqual(visibleActivityMessages({ tipo: "trabajo", pasos: [], msg: last, i: 0, avance: [{ pasos: [], msg: first }] }), [last]);
});

test("a semantic activity anchor precedes every response without merging injected inputs or no-ID messages", () => {
  const first = { text: "First answer without provider ID" }, second = { text: "Second answer" }, injected = { text: "Injected user input" };
  const activity = { key: "scope:turn:1", anchor: first, anchorIndex: 1, active: true, startedAt: 100, durationMs: null, messages: [first, injected, second] };
  const rows = [work(2, first), { tipo: "msg", i: 3, msg: injected } as ActivityBlock<Message>, work(5, second)];
  const projected = placeActivities(rows, [activity]);
  assert.equal(projected[0].activity, activity);
  assert.equal(projected[1], rows[0]); assert.equal(projected[2], rows[1]); assert.equal(projected[3], rows[2]);
  assert.equal(projected[1].tipo === "trabajo" && projected[1].msg, first);
  assert.equal(projected[3].tipo === "trabajo" && projected[3].msg, second);
});

test("manual shell output remains a separate card even when it carries a tool step", () => {
  assert.equal(isActivityOnlyMessage({ role: "system", meta: "usó", paso: {}, shell: { output: "manual command result" } }), false);
  assert.equal(isActivityOnlyMessage({ role: "system", meta: "usó", paso: {} }), true);
});

test("consolidateTurnActivities absorbs unowned mid-turn steps and thinking segments into the single active TurnActivity", () => {
  const step1 = pasoDe("read_file", "a.ts", { id: "t1", ok: true });
  const step2 = pasoDe("edit_file", "b.ts", { id: "t2", ok: true });
  const step3 = pasoDe("run_command", "pnpm test", { id: "t3", corriendo: true });
  const liveActivity = {
    key: "ws:s:activity:1",
    anchor: null,
    anchorIndex: 1,
    active: true,
    startedAt: 1_000,
    durationMs: null,
    messages: [
      { role: "agent", text: "", razonamiento: [{ text: "Target elements render identical child content" }] },
      { role: "system", text: "a.ts", meta: "usó", paso: step1 },
    ],
  };
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "revisa" } },
    { tipo: "pasos", i: 1, pasos: [], activity: liveActivity },
    // Unowned reloaded segments that previously rendered duplicate "Trabajo >", "Trabajo >", and "Preparando… >"
    { tipo: "trabajo", i: 2, pasos: [step1, step2], msg: { role: "agent", text: "", razonamiento: [{ text: "Checking second segment" }] } },
    { tipo: "pasos", i: 3, pasos: [step3] },
  ];
  const consolidated = consolidateTurnActivities(blocks);
  assert.equal(consolidated.length, 2, "only user message + one single active TurnActivity remain");
  assert.equal(consolidated[0].tipo, "msg");
  assert.equal(consolidated[1].activity?.key, "ws:s:activity:1");
  // step1 was already in liveActivity so it must not be duplicated; step2 and step3 are merged cleanly
  const mergedSteps = consolidated[1].activity!.messages.filter((m) => Boolean(m.paso));
  assert.equal(mergedSteps.length, 3, "deduplicates overlapping step1 and keeps step2 + step3");
});

test("consolidateTurnActivities collapses consecutive historical work-only segments into one unified activity above the answer", () => {
  const s1 = pasoDe("read_file", "1.ts", { ok: true });
  const s2 = pasoDe("read_file", "2.ts", { ok: true });
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "hola" } },
    { tipo: "trabajo", i: 1, pasos: [s1], msg: { role: "agent", text: "", razonamiento: [{ text: "p1" }] } },
    { tipo: "pasos", i: 2, pasos: [s2] },
    { tipo: "trabajo", i: 3, pasos: [], msg: { role: "agent", text: "Listo", duration_ms: 12_000 } },
  ];
  const consolidated = consolidateTurnActivities(blocks);
  assert.equal(consolidated.length, 3, "user + single unified activity + responseOnly answer");
  assert.ok(consolidated[1].activity, "synthesizes one unified TurnActivity for historical work");
  assert.equal(consolidated[1].observedActivity, false);
  assert.equal(consolidated[1].activity!.durationMs, 12_000);
  assert.equal(consolidated[1].activity!.messages.filter((m) => Boolean(m.paso)).length, 2);
  assert.equal(consolidated[2].tipo, "trabajo");
  assert.equal(consolidated[2].responseOnly, true, "answer block never renders a second activity dropdown");
  if (consolidated[2].tipo === "trabajo") {
    assert.equal(consolidated[2].pasos.length, 0);
    assert.equal(consolidated[2].msg.text, "Listo");
  }
});

test("consolidateTurnActivities never crosses a new user message boundary", () => {
  const step = pasoDe("read_file", "a.ts", { ok: true });
  const activity = {
    key: "ws:s:activity:1",
    anchor: null,
    anchorIndex: 1,
    active: false,
    startedAt: 1_000,
    durationMs: 5_000,
    messages: [{ role: "system", text: "a.ts", meta: "usó", paso: step }],
  };
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "turno 1" } },
    { tipo: "pasos", i: 1, pasos: [], activity, observedActivity: true },
    { tipo: "trabajo", i: 2, pasos: [], msg: { role: "agent", text: "resp 1" }, responseOnly: true },
    { tipo: "msg", i: 3, msg: { role: "user", text: "turno 2" } },
    { tipo: "trabajo", i: 4, pasos: [step], msg: { role: "agent", text: "resp 2", duration_ms: 9_000 } },
  ];
  const consolidated = consolidateTurnActivities(blocks);
  assert.equal(consolidated.length, 6, "turn 1 (user+activity+answer) + turn 2 (user+activity+answer)");
  assert.equal(consolidated[1].activity?.durationMs, 5_000);
  assert.equal(consolidated[4].activity?.durationMs, 9_000, "turn 2 gets its own unified activity header");
  assert.equal(consolidated[5].responseOnly, true, "turn 2 answer renders without a duplicate dropdown");
});

test("consolidateTurnActivities absorbs legacy pasos BEFORE an activity anchor and folds progress followed by work", () => {
  const sBefore = pasoDe("read_file", "before.ts", { id: "b1", ok: true });
  const sAfter = pasoDe("read_file", "after.ts", { id: "a1", ok: true });
  const activeRun = {
    key: "ws:s:activity:1",
    anchor: null,
    anchorIndex: 2,
    active: true,
    startedAt: 1_000,
    durationMs: null,
    messages: [],
  };
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "ejecuta" } },
    { tipo: "pasos", i: 1, pasos: [sBefore] },
    { tipo: "pasos", i: 2, pasos: [], activity: activeRun, observedActivity: true },
    {
      tipo: "pasos",
      i: 3,
      pasos: [sAfter],
      avance: [{ pasos: [], msg: { role: "agent", text: "Avance visible" }, outside: true }],
    },
  ];
  const consolidated = consolidateTurnActivities(blocks);
  assert.equal(consolidated.filter((b) => Boolean(b.activity)).length, 1, "exactly ONE activity block in the span");
  assert.equal(consolidated.filter((b) => b.tipo === "pasos" && !b.activity).length, 0, "zero legacy pasos blocks survive");
  assert.equal(consolidated[1].activity!.messages.filter((m) => Boolean(m.paso)).length, 2, "absorbs both before and after steps");
  assert.equal(consolidated.length, 2, "live progress already followed by work is narration, not a visible answer");
  assert.deepEqual(
    consolidated[1].activity!.messages.flatMap((m) => (m.razonamiento as { text: string }[] | undefined)?.map((r) => r.text) ?? []),
    ["Avance visible"],
    "the narration enters the fold as thinking",
  );
});

const narrationTexts = (block: PresentedActivityBlock<Record<string, unknown>> | undefined) =>
  block?.activity?.messages.flatMap((m) => (m.razonamiento as { text: string }[] | undefined)?.map((r) => r.text) ?? []) ?? [];

test("live: a streamed text stays visible until work follows it, then the next text replaces it", () => {
  const step = pasoDe("read_file", "a.ts", { id: "r1", corriendo: true });
  const streaming: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "arregla" } },
    { tipo: "trabajo", i: 1, pasos: [], msg: { role: "agent", text: "Reviso a.ts primero." } },
  ];
  const first = consolidateTurnActivities(streaming, { liveTail: true });
  assert.deepEqual(first.filter((b) => b.tipo === "trabajo").map((b) => (b.tipo === "trabajo" ? b.msg.text : null)), ["Reviso a.ts primero."]);

  const afterTool: PresentedActivityBlock<Record<string, unknown>>[] = [...streaming, { tipo: "pasos", i: 2, pasos: [step] }];
  const second = consolidateTurnActivities(afterTool, { liveTail: true });
  assert.equal(second.filter((b) => b.tipo === "trabajo").length, 0, "the earlier text is no longer shown as an answer");
  assert.deepEqual(narrationTexts(second.find((b) => b.activity)), ["Reviso a.ts primero."]);

  const withFinal: PresentedActivityBlock<Record<string, unknown>>[] = [...afterTool, { tipo: "trabajo", i: 3, pasos: [], msg: { role: "agent", text: "Corregido." } }];
  const third = consolidateTurnActivities(withFinal, { liveTail: true });
  assert.deepEqual(third.filter((b) => b.tipo === "trabajo").map((b) => (b.tipo === "trabajo" ? b.msg.text : null)), ["Corregido."], "only the newest text is visible");
});

test("narration that carries questions keeps its questions visible but not its text", () => {
  const step = pasoDe("read_file", "a.ts", { id: "q1", ok: true });
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "decide" } },
    {
      tipo: "trabajo",
      i: 1,
      pasos: [step],
      msg: { role: "agent", text: "Hecho.", turno: "t2", duration_ms: 1_000 },
      avance: [{ pasos: [], msg: { role: "agent", text: "Antes, una pregunta.", preguntas: [{ id: "p" }] }, outside: true }],
    },
  ];
  const rows = consolidateTurnActivities(blocks).filter((b) => b.tipo === "trabajo");
  assert.equal(rows.length, 2);
  if (rows[0].tipo === "trabajo") {
    assert.equal(rows[0].msg.text, "");
    assert.equal((rows[0].msg.preguntas as unknown[]).length, 1);
  }
  if (rows[1].tipo === "trabajo") assert.equal(rows[1].msg.text, "Hecho.");
});

test("consolidateTurnActivities omits activity header for plain answers without tools, reasoning, or duration", () => {
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "Hola" } },
    { tipo: "trabajo", i: 1, pasos: [], msg: { role: "agent", text: "¡Hola!" } },
  ];
  const consolidated = consolidateTurnActivities(blocks);
  assert.equal(consolidated.length, 2);
  assert.equal(consolidated.filter((b) => Boolean(b.activity)).length, 0);
  assert.equal(consolidated[1].responseOnly, true);
});

test("consolidateTurnActivities liveTail never reactivates a finished historical turn before a new user message", () => {
  const oldStep = pasoDe("read_file", "old.ts", { id: "old1", ok: true });
  const consolidated = consolidateTurnActivities(
    [
      { tipo: "msg", i: 0, msg: { role: "user", text: "pregunta vieja" } },
      { tipo: "trabajo", i: 1, pasos: [oldStep], msg: { role: "agent", turno: "a1", text: "respuesta terminada", duration_ms: 4_000 } },
      { tipo: "msg", i: 2, msg: { role: "user", text: "nueva pregunta" } },
    ],
    { liveTail: true },
  );
  const oldActivity = consolidated.find((b) => Boolean(b.activity))?.activity;
  assert.ok(oldActivity, "old turn keeps its closed historical activity");
  assert.equal(oldActivity.active, false, "liveTail must never flip a turn preceding a newer user prompt to active");
  assert.equal(oldActivity.outcome, "done");
  assert.equal(oldActivity.durationMs, 4_000);
});

test("consolidateTurnActivities reconciles historical step without ID and observed step with ID symmetrically regardless of order", () => {
  const historicalNoId = pasoDe("read_file", "same.ts", { ok: true });
  const observedWithId = pasoDe("read_file", "same.ts", { id: "tool-1", ok: true });
  const secondDistinctId = pasoDe("read_file", "same.ts", { id: "tool-2", corriendo: true });
  const observedRun = {
    key: "ws:s:activity:1",
    anchor: null,
    anchorIndex: 2,
    active: true,
    startedAt: 1_000,
    durationMs: null,
    messages: [{ role: "system", text: "same.ts", meta: "usó", paso: observedWithId }],
  };

  // Order A: historical (no ID) BEFORE anchor + observed (tool-1) -> 1 reconciled step.
  type TestMsg = { role: string; text: string; meta?: string; paso?: ReturnType<typeof pasoDe> };
  const histBefore = consolidateTurnActivities<TestMsg>([
    { tipo: "msg", i: 0, msg: { role: "user", text: "lee" } },
    { tipo: "pasos", i: 1, pasos: [historicalNoId] },
    { tipo: "pasos", i: 2, pasos: [], activity: observedRun, observedActivity: true },
  ]);
  assert.equal(histBefore[1].activity!.messages.filter((m) => Boolean(m.paso)).length, 1);
  assert.equal(histBefore[1].activity!.messages.find((m) => Boolean(m.paso))?.paso?.id, "tool-1");

  // Order B: observed (tool-1) BEFORE historical (no ID) -> 1 reconciled step.
  const obsBefore = consolidateTurnActivities<TestMsg>([
    { tipo: "msg", i: 0, msg: { role: "user", text: "lee" } },
    { tipo: "pasos", i: 1, pasos: [], activity: { ...observedRun, anchorIndex: 1 }, observedActivity: true },
    { tipo: "pasos", i: 2, pasos: [historicalNoId] },
  ]);
  assert.equal(obsBefore[1].activity!.messages.filter((m) => Boolean(m.paso)).length, 1);

  // Historical (no ID) BEFORE anchor + observed with TWO distinct IDs (tool-1, tool-2) -> 2 steps (tool-1 reconciled, tool-2 kept).
  const histBeforeTwo = consolidateTurnActivities([
    { tipo: "msg", i: 0, msg: { role: "user", text: "lee dos veces" } },
    { tipo: "pasos", i: 1, pasos: [historicalNoId] },
    {
      tipo: "pasos",
      i: 2,
      pasos: [],
      activity: {
        ...observedRun,
        messages: [
          { role: "system", text: "same.ts", meta: "usó", paso: observedWithId },
          { role: "system", text: "same.ts", meta: "usó", paso: secondDistinctId },
        ],
      },
      observedActivity: true,
    },
  ]);
  assert.deepEqual(
    histBeforeTwo[1].activity!.messages.map((m) => m.paso?.id).filter(Boolean),
    ["tool-1", "tool-2"],
  );
});

test("consolidateTurnActivities reconciliation preserves settled failure state and MCP arguments/result against an incomplete observed step", () => {
  const historicalSettled = pasoDe("mcp__danil__send_message", "cnv_1", {
    corriendo: false,
    ok: false,
    mcpApp: {
      server: "danil",
      tool: "send_message",
      arguments: { conversation_id: "cnv_1", text: "Hola" },
      result: { error: "window_expired" },
    },
  });
  const observedIncomplete = pasoDe("mcp__danil__send_message", "cnv_1", {
    id: "mcp-1",
    corriendo: true,
    ok: null,
    mcpApp: { server: "danil", tool: "send_message" },
  });
  const observedRun = {
    key: "ws:s:activity:1",
    anchor: null,
    anchorIndex: 2,
    active: true,
    startedAt: 1_000,
    durationMs: null,
    messages: [{ role: "system", text: "cnv_1", meta: "usó", paso: observedIncomplete }],
  };

  for (const blocks of [
    // Historical settled BEFORE incomplete observed
    [
      { tipo: "msg" as const, i: 0, msg: { role: "user", text: "envia" } },
      { tipo: "pasos" as const, i: 1, pasos: [historicalSettled] },
      { tipo: "pasos" as const, i: 2, pasos: [], activity: observedRun, observedActivity: true },
    ],
    // Incomplete observed BEFORE historical settled
    [
      { tipo: "msg" as const, i: 0, msg: { role: "user", text: "envia" } },
      { tipo: "pasos" as const, i: 1, pasos: [], activity: { ...observedRun, anchorIndex: 1 }, observedActivity: true },
      { tipo: "pasos" as const, i: 2, pasos: [historicalSettled] },
    ],
  ]) {
    const consolidated = consolidateTurnActivities(blocks);
    const steps = consolidated[1].activity!.messages.map((m) => m.paso).filter(Boolean);
    assert.equal(steps.length, 1);
    assert.equal(steps[0]!.id, "mcp-1");
    assert.equal(steps[0]!.corriendo, false, "settled completion must never regress to running");
    assert.equal(steps[0]!.ok, false, "settled failure must never be overwritten by null");
    assert.deepEqual(steps[0]!.mcpApp?.arguments, { conversation_id: "cnv_1", text: "Hola" });
    assert.deepEqual(steps[0]!.mcpApp?.result, { error: "window_expired" });
  }
});

test("consolidateTurnActivities closes tool-only empty turns with duration and uses optimistic injected user messages as turn boundaries", () => {
  const oldStep = pasoDe("Bash", "pnpm test", { id: "old-tool", ok: true });
  const nextStep = pasoDe("Read", "next.ts", { id: "new-tool", corriendo: true });
  const liveRun = {
    key: "ws:s:activity:2",
    anchor: null,
    anchorIndex: 4,
    active: true,
    startedAt: 20_000,
    durationMs: null,
    observation: { message: { role: "system", text: "Read", paso: nextStep }, kind: "step" as const },
    messages: [{ role: "system", text: "Read", meta: "usó", paso: nextStep }],
  };
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "turno 1", turno: "u1" } },
    { tipo: "trabajo", i: 1, pasos: [oldStep], msg: { role: "agent", turno: "a1", text: "", duration_ms: 9_200 } },
    { tipo: "msg", i: 2, msg: { role: "system", text: "", artefactos: [{ path: "out.js" }] } },
    { tipo: "msg", i: 3, msg: { role: "user", text: "turno 2", inyectado: { tras: "a1" } } },
    { tipo: "pasos", i: 4, pasos: [], activity: liveRun, observedActivity: true },
  ];

  const consolidated = consolidateTurnActivities(blocks, { liveTail: true });
  const turn1Activity = consolidated[1];
  const artifactsRow = consolidated[2];
  const user2Row = consolidated[3];
  const turn2Activity = consolidated[4];

  assert.equal(consolidated.length, 5, "no empty agent answer bubble emitted for tool-only turn 1");
  assert.equal(turn1Activity.activity?.active, false, "tool-only turn 1 remains closed");
  assert.equal(turn1Activity.activity?.durationMs, 9_200, "preserves tool-only turn duration");
  assert.equal(artifactsRow.tipo, "msg", "artifact row stays after turn 1 activity");
  assert.equal(user2Row.tipo, "msg");
  assert.equal((user2Row as { msg: { text?: string } }).msg.text, "turno 2");
  assert.equal(turn2Activity.activity?.key, "ws:s:activity:2", "live turn 2 stays below user 2 and never merges into turn 1");
  assert.equal(turn2Activity.activity?.active, true);
});

test("consolidateTurnActivities omits activity header for text-only finished turns even with duration_ms and prefers persisted duration on worked turns", () => {
  const step = pasoDe("schedule", "10s", { id: "s1", ok: true });
  const observedWorked = {
    key: "ws:s:activity:1",
    anchor: null,
    anchorIndex: 1,
    active: false,
    outcome: "done" as const,
    startedAt: 1_000,
    durationMs: 89,
    messages: [{ role: "system", text: "schedule", meta: "usó", paso: step }],
  };
  const observedTextOnly = {
    key: "ws:s:activity:2",
    anchor: null,
    anchorIndex: 3,
    active: false,
    outcome: "done" as const,
    startedAt: 18_000,
    durationMs: 89,
    messages: [{ role: "agent", turno: "a2", text: "WAKEUP_OK", duration_ms: 89 }],
  };
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", turno: "u1", text: "pon un timer" } },
    { tipo: "pasos", i: 1, pasos: [], activity: observedWorked, observedActivity: true },
    { tipo: "trabajo", i: 2, pasos: [step], msg: { role: "agent", turno: "a1", text: "Listo.", duration_ms: 17_865 } },
    { tipo: "pasos", i: 3, pasos: [], activity: observedTextOnly, observedActivity: true },
    { tipo: "trabajo", i: 4, pasos: [], msg: { role: "agent", turno: "a2", text: "WAKEUP_OK", duration_ms: 89 } },
    { tipo: "msg", i: 5, msg: { role: "user", turno: "u2", text: "hola" } },
    { tipo: "trabajo", i: 6, pasos: [], msg: { role: "agent", turno: "a3", text: "¡Hola!", duration_ms: 420 } },
  ];

  const consolidated = consolidateTurnActivities(blocks);
  const activities = consolidated.filter((b) => Boolean(b.activity));
  assert.equal(activities.length, 1, "only the turn with tools keeps an activity header; text-only turns omit it");
  assert.equal(activities[0].activity?.durationMs, 17_865, "persisted turn duration wins over stale observed duration");
  const answers = consolidated.filter((b) => b.tipo === "trabajo");
  assert.deepEqual(
    answers.map((b) => (b.tipo === "trabajo" ? b.msg.text : null)),
    ["Listo.", "WAKEUP_OK", "¡Hola!"],
    "all answers stay visible without empty activity headers",
  );
});

test("consolidateTurnActivities preserves pre-handover agent answer across provider_handover boundary", () => {
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "trabajo", i: 0, pasos: [], msg: { role: "agent", turno: "before", text: "Antes." } },
    { tipo: "msg", i: 1, msg: { role: "system", meta: "provider_handover", text: "La tarea pasó de Claude a Codex." } },
    { tipo: "trabajo", i: 2, pasos: [], msg: { role: "agent", turno: "after", text: "Después." } },
  ];
  const consolidated = consolidateTurnActivities(blocks);
  assert.deepEqual(
    consolidated.filter((b) => b.tipo === "trabajo").map((b) => (b.tipo === "trabajo" ? b.msg.text : null)),
    ["Antes.", "Después."],
    "both pre-handover and post-handover answers remain visible",
  );
  assert.equal(consolidated.filter((b) => Boolean(b.activity)).length, 0, "no synthetic work fold swallows the pre-handover answer");
});

test("consolidateTurnActivities keeps a persisted question turn separate from a subsequent live activity", () => {
  const step = pasoDe("Read", "a.ts", { ok: true });
  const liveRun = {
    key: "ws:s:activity:1",
    anchor: null,
    anchorIndex: 1,
    active: true,
    startedAt: 2_000,
    durationMs: null,
    messages: [],
  };
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "trabajo", i: 0, pasos: [step], msg: { role: "agent", turno: "t-tres", text: "Tres", preguntas: [{ id: "q1" }] } },
    { tipo: "pasos", i: 1, pasos: [], activity: liveRun, observedActivity: true },
  ];
  const consolidated = consolidateTurnActivities(blocks, { liveTail: true });
  const activities = consolidated.filter((b) => Boolean(b.activity));
  assert.equal(activities.length, 2, "persisted question turn keeps its own historical activity key separate from the new live turn");
  assert.equal(activities[0].activity?.key, "historical:t-tres");
  assert.equal(activities[1].activity?.key, "ws:s:activity:1");
});


