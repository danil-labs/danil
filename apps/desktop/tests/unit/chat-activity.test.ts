import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { coalesceLiveActivity, consolidateTurnActivities, visibleActivityMessages, placeActivities, isActivityOnlyMessage, type ActivityBlock, type PresentedActivityBlock } from "../../../../packages/features/chat/src/model/activityBlocks.ts";
import { pasoDe } from "../../../../packages/ui/src/lib/steps.ts";
type Message = { nativeMessageId?: string; turno?: string; duration_ms?: number; text: string; preguntas?: unknown[] };
const work = (i: number, msg: Message): ActivityBlock<Message> => ({ tipo: "trabajo", i, msg, pasos: [] });

test("live progress shares one activity without copying its messages or losing the first row key", () => {
  const first = { nativeMessageId: "stream-1", text: "Checking" }, last = { nativeMessageId: "stream-2", text: "Answer" };
  const input = [work(0, first), work(2, last)]; const output = coalesceLiveActivity(input, true);
  assert.equal(output.length, 1); const grouped = output[0]; assert.equal(grouped.i, 0);
  assert.ok(grouped.tipo === "trabajo"); assert.equal(grouped.msg, last); assert.equal(grouped.avance?.[0].msg, first);
  assert.equal(input.length, 2); assert.equal(input[0].tipo, "trabajo");
});
test("a live tool tail carries the same progress into its eventual answer without duplicate chunks", () => {
  const first = { nativeMessageId: "stream-1", text: "Checking" };
  const tail = coalesceLiveActivity([work(0, first), { tipo: "pasos", i: 1, pasos: [] }], true)[0];
  assert.ok(tail.tipo === "pasos"); assert.equal(tail.avance?.length, 1);
  const answer = coalesceLiveActivity([work(0, first), work(2, { nativeMessageId: "stream-2", text: "Done" })], true)[0];
  assert.ok(answer.tipo === "trabajo"); assert.equal(answer.avance?.length, 1);
});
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

test("stream questions retain their identity alongside one activity when later output arrives", () => {
  const question = { nativeMessageId: "stream-1", turno: "question-id", text: "", preguntas: [{}] };
  const output = coalesceLiveActivity([work(0, question), work(2, { nativeMessageId: "stream-2", text: "answer" })], true);
  assert.equal(output.length, 1); assert.ok(output[0].tipo === "trabajo"); assert.equal(output[0].avance?.[0].msg, question);
});

test("startsMessage pieces with the same native ID remain outside the activity fold", () => {
  const first = { nativeMessageId: "one-stream", text: "Primera respuesta" };
  const last = { nativeMessageId: "one-stream", text: "Segunda respuesta" };
  const grouped = coalesceLiveActivity([work(0, first), work(2, last)], true)[0];
  assert.ok(grouped.tipo === "trabajo");
  assert.equal(grouped.avance?.[0].outside, true);
  assert.equal(grouped.avance?.[0].msg, first);
  assert.equal(grouped.msg, last);
  const tail = coalesceLiveActivity([work(0, first), { tipo: "pasos", pasos: [], i: 1 }], true)[0];
  assert.ok(tail.tipo === "pasos");
  assert.equal(tail.avance?.[0].outside, true);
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

test("empty active turns and settled rows keep the supplied activity identity without guessing from prose", () => {
  const active = { key: "stable", anchor: null, anchorIndex: 0, active: true, startedAt: null, durationMs: null, messages: [] as Message[] };
  const empty = placeActivities<Message>([], [active]);
  assert.equal(empty[0].activity?.key, "stable");
  const answer = { text: "Final response" };
  const settled = { ...active, active: false, anchor: answer, messages: [answer], durationMs: 12 };
  const rows = placeActivities([work(0, answer)], [settled]);
  assert.equal(rows[0].activity?.key, empty[0].activity?.key);
  assert.equal(rows[1].tipo === "trabajo" && rows[1].msg, answer);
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

test("consolidateTurnActivities merges settled TurnActivity with unowned final duration_ms answer into one header", () => {
  const step1 = pasoDe("read_file", "deploy.ts", { ok: true });
  const settledActivity = {
    key: "ws:s:activity:2",
    anchor: null,
    anchorIndex: 1,
    active: false,
    startedAt: 1_000,
    durationMs: null,
    messages: [{ role: "system", text: "deploy.ts", meta: "usó", paso: step1 }],
  };
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "ya se ve?" } },
    { tipo: "pasos", i: 1, pasos: [], activity: settledActivity },
    {
      tipo: "trabajo",
      i: 2,
      pasos: [step1],
      msg: { role: "agent", text: "Todavía no se ve porque el build sigue en curso", duration_ms: 43_000 },
    },
  ];
  const consolidated = consolidateTurnActivities(blocks);
  assert.equal(consolidated.length, 3, "user + one activity header + responseOnly answer");
  assert.equal(consolidated[1].activity?.durationMs, 43_000, "lifts 43s duration into the single activity header");
  assert.equal(consolidated[2].tipo, "trabajo");
  assert.equal(consolidated[2].responseOnly, true, "suppresses duplicate Trabajó durante 43s header on the answer block");
  assert.equal(consolidated[2].tipo === "trabajo" && consolidated[2].pasos.length, 0);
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

test("consolidateTurnActivities merges multiple TurnActivity records in the same turn span into ONE header (no double dropdown)", () => {
  const s1 = pasoDe("read_file", "doc1.md", { id: "t1", ok: true });
  const s2 = pasoDe("read_file", "doc2.md", { id: "t2", corriendo: true });
  const activeRun = {
    key: "ws:s:activity:2",
    anchor: null,
    anchorIndex: 1,
    active: true,
    startConfirmed: true,
    startedAt: 10_000,
    durationMs: null,
    messages: [
      { role: "agent", text: "", razonamiento: [{ text: "Metadata extraction is needed for the target documents to verify..." }] },
      { role: "system", text: "doc2.md", meta: "usó", paso: s2 },
    ],
  };
  const staleClosedRun = {
    key: "ws:s:activity:1",
    anchor: null,
    anchorIndex: 2,
    active: false,
    startedAt: 9_000,
    durationMs: null,
    messages: [{ role: "system", text: "doc1.md", meta: "usó", paso: s1 }],
  };
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "verifica los documentos" } },
    { tipo: "pasos", i: 1, pasos: [], activity: activeRun, observedActivity: true },
    { tipo: "pasos", i: 2, pasos: [], activity: staleClosedRun, observedActivity: true },
  ];
  const consolidated = consolidateTurnActivities(blocks);
  assert.equal(consolidated.length, 2, "only user + ONE merged active TurnActivity remain (never active + Trabajo >)");
  assert.equal(consolidated[1].activity?.key, "ws:s:activity:2");
  assert.equal(consolidated[1].activity?.active, true);
  assert.equal(consolidated[1].activity!.messages.filter((m) => Boolean(m.paso)).length, 2);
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

test("a closed turn shows only its last text; mid-turn narration goes into the fold in order", () => {
  const s1 = pasoDe("grep", "chart.tsx", { id: "s1", ok: true });
  const s2 = pasoDe("write_file", "heatmap.ts", { id: "s2", ok: true });
  const blocks: PresentedActivityBlock<Record<string, unknown>>[] = [
    { tipo: "msg", i: 0, msg: { role: "user", text: "haz el heatmap" } },
    {
      tipo: "trabajo",
      i: 1,
      pasos: [s2],
      msg: { role: "agent", text: "Listo: el heatmap está en Resumen.", turno: "t1", duration_ms: 9_000 },
      avance: [{ pasos: [s1], msg: { role: "agent", text: "Veamos cómo se usa el ToggleGroup." }, outside: true }],
    },
  ];
  const consolidated = consolidateTurnActivities(blocks);
  const answers = consolidated.filter((b) => b.tipo === "trabajo");
  assert.equal(answers.length, 1, "one visible answer");
  if (answers[0].tipo === "trabajo") {
    assert.equal(answers[0].msg.text, "Listo: el heatmap está en Resumen.");
    assert.equal(answers[0].avance, undefined, "no progress rendered outside the fold");
  }
  const activity = consolidated.find((b) => b.activity);
  assert.deepEqual(narrationTexts(activity), ["Veamos cómo se usa el ToggleGroup."]);
  const order = activity!.activity!.messages.map((m) => (m.paso ? `paso:${(m.paso as { objetivo: string }).objetivo}` : "narración"));
  assert.deepEqual(order, ["paso:chart.tsx", "narración", "paso:heatmap.ts"], "narration keeps its chronological place");
  assert.deepEqual(visibleActivityMessages(answers[0]).map((m) => m.text), ["Listo: el heatmap está en Resumen."], "copy and search use only the answer");
});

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

test("consolidateTurnActivities preserves distinct tool IDs targeting the same file when merging activities", () => {
  const firstRead = pasoDe("read_file", "same.ts", { id: "t1", ok: true });
  const runningRead = pasoDe("read_file", "same.ts", { id: "t2", corriendo: true });
  const closedRun = {
    key: "ws:s:activity:1",
    anchor: null,
    anchorIndex: 1,
    active: false,
    startedAt: 1_000,
    durationMs: null,
    messages: [{ role: "system", text: "same.ts", meta: "usó", paso: firstRead }],
  };
  const liveRun = {
    key: "ws:s:activity:2",
    anchor: null,
    anchorIndex: 2,
    active: true,
    startedAt: 2_000,
    durationMs: null,
    messages: [{ role: "system", text: "same.ts", meta: "usó", paso: runningRead }],
  };
  const consolidated = consolidateTurnActivities([
    { tipo: "msg", i: 0, msg: { role: "user", text: "relee same.ts" } },
    { tipo: "pasos", i: 1, pasos: [], activity: closedRun, observedActivity: true },
    { tipo: "pasos", i: 2, pasos: [], activity: liveRun, observedActivity: true },
  ]);
  assert.equal(consolidated.length, 2);
  const steps = consolidated[1].activity!.messages.map((m) => m.paso).filter(Boolean);
  assert.deepEqual(
    steps.map((s) => ({ id: s!.id, target: s!.objetivo, running: s!.corriendo })),
    [
      { id: "t1", target: "same.ts", running: false },
      { id: "t2", target: "same.ts", running: true },
    ],
    "distinct tool call IDs must never be dropped by semantic deduplication",
  );
});

test("consolidateTurnActivities preserves exact chronological order when absorbing work before an activity anchor", () => {
  const beforeStep = pasoDe("read_file", "before.ts", { id: "b1", ok: true });
  const afterStep = pasoDe("run_command", "pnpm test", { id: "a1", corriendo: true });
  const activeRun = {
    key: "ws:s:activity:1",
    anchor: null,
    anchorIndex: 2,
    active: true,
    startedAt: 1_000,
    durationMs: null,
    messages: [
      { role: "agent", text: "", razonamiento: [{ text: "Razonamiento intermedio" }] },
      { role: "system", text: "pnpm test", meta: "usó", paso: afterStep },
    ],
  };
  const consolidated = consolidateTurnActivities([
    { tipo: "msg", i: 0, msg: { role: "user", text: "ejecuta" } },
    { tipo: "pasos", i: 1, pasos: [beforeStep] },
    { tipo: "pasos", i: 2, pasos: [], activity: activeRun, observedActivity: true },
  ]);
  const summary = consolidated[1].activity!.messages.map((m) =>
    m.paso ? `step:${m.paso.objetivo}` : m.razonamiento?.length ? `reasoning:${m.razonamiento[0].text}` : "other",
  );
  assert.deepEqual(summary, [
    "step:before.ts",
    "reasoning:Razonamiento intermedio",
    "step:pnpm test",
  ]);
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
  const histBefore = consolidateTurnActivities([
    { tipo: "msg", i: 0, msg: { role: "user", text: "lee" } },
    { tipo: "pasos", i: 1, pasos: [historicalNoId] },
    { tipo: "pasos", i: 2, pasos: [], activity: observedRun, observedActivity: true },
  ]);
  assert.equal(histBefore[1].activity!.messages.filter((m) => Boolean(m.paso)).length, 1);
  assert.equal(histBefore[1].activity!.messages.find((m) => Boolean(m.paso))?.paso?.id, "tool-1");

  // Order B: observed (tool-1) BEFORE historical (no ID) -> 1 reconciled step.
  const obsBefore = consolidateTurnActivities([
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

test("single activity dropdown guard: RegistroDeTrabajo is rendered in exactly one place in packages/features/chat/src", () => {
  const root = join(import.meta.dirname, "../../../../packages/features/chat/src");
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith(".tsx") && !entry.name.endsWith(".ts")) continue;
      const lines = readFileSync(full, "utf8").split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (/^\s*<RegistroDeTrabajo\b/.test(line)) {
          hits.push(`${full.slice(root.length + 1)}:${idx + 1}`);
        }
      });
    }
  };
  walk(root);
  assert.equal(hits.length, 1, `expected exactly 1 <RegistroDeTrabajo> render site, found: ${hits.join(", ")}`);
  assert.ok(hits[0].startsWith("screens/chat-thread-row.tsx:"), `expected single render site in screens/chat-thread-row.tsx, got ${hits[0]}`);
});
