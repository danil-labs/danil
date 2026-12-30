/**
 * Los pasos de un turno en el chat del teléfono (`src/lib/steps.ts`): los avances,
 * las herramientas y la respuesta en su orden, como la ventana.
 *
 *   node --test apps/mobile/scripts/steps.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Turn } from "@danil/protocol";
import { coalesced, liveReader } from "../src/lib/engine.ts";
import { type LivePiece, type WorkLine, applyLive, bareCommand, elapsed, hitOf, lineMatches, linesOfLive, linesOfTurn, liveAfterRead, runClock, runningStep, savedSegment, savesLive, stepOf, workFocus, workRuns } from "../src/lib/steps.ts";

test("con el orden registrado: avance, pasos y la respuesta al final", () => {
  const turn: Turn = {
    id: "t1",
    role: "agent",
    text: "Listo, ya pasa.",
    tools: [
      { name: "Read", target: "/repo/src/a.ts" },
      { name: "Read", target: "/repo/src/b.ts" },
      { name: "Bash", target: '/bin/zsh -lc "cd /repo && npm test"', ok: false },
      { name: "Write", target: "/repo/.preguntas.json" },
    ],
    pieces: [{ text: "Miro el código." }, { tool: 0 }, { tool: 1 }, { tool: 2 }, { tool: 3 }, { text: "Listo, ya pasa." }],
  };
  const lines = linesOfTurn(turn, "t1", []);
  assert.deepEqual(
    lines.map((l) => l.kind),
    ["progress", "steps", "message"],
  );
  const steps = lines[1];
  assert.ok(steps.kind === "steps");
  assert.deepEqual(steps.rows.map((r) => [r.kind, r.steps.length]), [["read", 2], ["run", 1]], "las lecturas seguidas son una fila y la pregunta no es paso");
  assert.equal(steps.rows[1].steps[0].ok, false);
  assert.ok(lines[2].kind === "message" && lines[2].text === "Listo, ya pasa.");
});

test("sin orden registrado, los pasos van delante del texto; un `!` trae su salida", () => {
  const lines = linesOfTurn({ role: "agent", text: "Hecho", tools: [{ name: "Edit", target: "a.ts" }] }, "k", []);
  assert.deepEqual(lines.map((l) => l.kind), ["steps", "message"]);
  const shell = linesOfTurn({ role: "user", text: "ls", shell: { cwd: "/", output: "a\nb", exit_code: 0, duration_ms: 3, truncated: false } }, "s", []);
  assert.deepEqual(shell, [{ key: "s", kind: "shell", command: "ls", output: "a\nb", exitCode: 0 }]);
  assert.equal(bareCommand('/bin/zsh -lc "cd \\"/a b\\" && git status"'), 'cd "/a b" && git status');
  assert.equal(bareCommand("cd /repo && git status"), "cd /repo && git status");
});

test("en vivo: los pasos corren y cierran, y el texto anterior queda como avance", () => {
  let live = applyLive([], { kind: "delta", text: "Voy " });
  live = applyLive(live, { kind: "delta", text: "a mirar." });
  live = applyLive(live, { kind: "tool", text: "Bash", target: "npm test" });
  assert.equal(linesOfLive(live).at(-1)?.kind, "steps");
  live = applyLive(live, { kind: "tool_done", text: "Bash", ok: true });
  live = applyLive(live, { kind: "delta", text: "Pasa.", starts_message: true });
  const lines = linesOfLive(live);
  assert.deepEqual(lines.map((l) => l.kind), ["progress", "steps", "message"]);
  assert.ok(lines[0].kind === "progress" && lines[0].text === "Voy a mirar.");
  assert.ok(lines[1].kind === "steps" && !lines[1].rows[0].steps[0].running && lines[1].rows[0].steps[0].ok === true);
  assert.equal(lines[2].key, "live");
});

test("el input de un encargado o de otra tarea lleva quién lo escribió; el de la persona, no", () => {
  const [mine] = linesOfTurn({ role: "user", text: "hola" }, "t0", []);
  assert.equal(mine.kind === "message" && mine.from, null);
  const [byAgent] = linesOfTurn({ role: "user", text: "revisa esto", agent: "Ada" }, "t1", []);
  assert.deepEqual(byAgent.kind === "message" && byAgent.from, { agent: "Ada", task: null, provider: null });
  const fromTask = { folder: "web", task: "t-9", title: "Arreglar el login", provider: "codex" };
  const [byTask] = linesOfTurn({ role: "user", text: "listo", from_task: fromTask }, "t2", []);
  assert.deepEqual(byTask.kind === "message" && byTask.from, { agent: null, task: "Arreglar el login", provider: "codex" });
});

test("releer con el turno corriendo no borra lo que se escribe en vivo; tras guardar un tramo queda solo lo nuevo", () => {
  const before = applyLive(applyLive([], { kind: "tool", text: "Read", target: "a.ts" }), { kind: "delta", text: "Ya lo" });
  // Durante la lectura siguió llegando texto y otra herramienta.
  const now = applyLive(applyLive(before, { kind: "delta", text: " vi." }), { kind: "tool", text: "Bash", target: "ls" });
  assert.equal(liveAfterRead(now, before, { running: true, resync: false }), now, "el foco o un aviso no tocan lo vivo");
  const rest = liveAfterRead(now, before, { running: true, resync: true });
  assert.deepEqual(rest.map((p) => ("text" in p ? p.text : p.step.name)), [" vi.", "Bash"], "lo guardado sale de lo vivo; lo que llegó después se queda");
  assert.deepEqual(liveAfterRead(before, before, { running: true, resync: true }), []);
  assert.deepEqual(liveAfterRead(now, before, { running: false, resync: false }), [], "el turno terminó: lo guardado lo trae todo");
  const empty: readonly LivePiece[] = [];
  assert.equal(liveAfterRead(empty, before, { running: false, resync: true }), empty);
});

test("las lecturas pedidas con una en marcha se juntan en una sola, que empieza después", async () => {
  const runs: boolean[] = [];
  let release: () => void = () => {};
  const read = coalesced(
    (resync: boolean) => {
      runs.push(resync);
      return new Promise<void>((resolve) => (release = resolve));
    },
    (a, b) => a || b,
  );
  const first = read(false);
  const second = read(false);
  const third = read(true);
  assert.deepEqual(runs, [false], "nunca dos a la vez");
  release();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(runs, [false, true], "las dos pedidas durante la primera, en una, con `resync` si alguna lo pidió");
  release();
  await Promise.all([first, second, third]);
  void read(false);
  assert.deepEqual(runs, [false, true, false], "terminada, la siguiente corre al momento");
  release();
});

/** La tarea abierta: cada lectura tarda y trae la respuesta solo si el motor ya la guardó. */
function openTask() {
  let live: readonly LivePiece[] = [];
  let disk: readonly Turn[] = [user("u")];
  const waiting: ((ok: boolean) => void)[] = [];
  const read = liveReader(async () => {
    const before = live;
    if (!(await new Promise<boolean>((resolve) => waiting.push(resolve)))) throw new Error("sin red");
    const turns = disk;
    return { task: "t", turns, put: (resync) => { live = liveAfterRead(live, before, { running: true, resync, saved: turns }); } };
  });
  return {
    read,
    say: (text: string) => { live = applyLive(live, { kind: "delta", text }); },
    /** El motor guarda un tramo: un turno nuevo del agente. */
    save: (id: string, text: string) => { disk = [...disk, agent(id, [], text)]; },
    seen: () => live.map((piece) => ("text" in piece ? piece.text : "")).join(""),
    /** Contesta las lecturas pendientes, también la que se juntó mientras tanto. */
    settle: async (ok = true) => { while (waiting.length) { waiting.shift()!(ok); await new Promise((r) => setTimeout(r, 0)); } },
  };
}

test("la respuesta que se escribe sigue a la vista cuando enviar, aprobar o volver a la pestaña releen", async () => {
  const task = openTask();
  // El motor contesta antes de que acabe la lectura de `started`, y la de después de enviar sale con el texto ya en vivo.
  void task.read(savesLive("chat", "started"));
  void task.read();
  task.say("Hola, Ana. ");
  await task.settle();
  assert.equal(task.seen(), "Hola, Ana. ");
  task.say("Ya revisé la tarea.");
  void task.read();
  await task.settle();
  assert.equal(task.seen(), "Hola, Ana. Ya revisé la tarea.");
});

test("al guardarse un tramo, lo vivo que ya está guardado sí sale", async () => {
  const task = openTask();
  task.say("Miro el código.");
  task.save("a", "Miro el código.");
  void task.read(savesLive("chat", "segment_saved"));
  task.say(" Listo.");
  await task.settle();
  assert.equal(task.seen(), " Listo.");
});

test("reconectar a media respuesta no la borra; si en el corte se guardó un tramo, no se ve dos veces", async () => {
  const task = openTask();
  task.say("Miro el código.");
  void task.read();
  await task.settle();
  assert.equal(task.seen(), "Miro el código.", "la reconexión sin nada guardado la deja a la vista");
  task.save("a", "Miro el código.");
  void task.read();
  await task.settle();
  assert.equal(task.seen(), "", "el tramo guardado ya se ve en la conversación");
  task.say("Ahora las pruebas.");
  void task.read();
  await task.settle();
  assert.equal(task.seen(), "Ahora las pruebas.", "un tramo ya leído no vuelve a contar como nuevo");
});

test("si falla la lectura que siguió a guardar un tramo, la siguiente lo retira", async () => {
  const task = openTask();
  void task.read();
  await task.settle();
  task.say("Miro el código.");
  task.save("a", "Miro el código.");
  const failed = assert.rejects(task.read(savesLive("chat", "segment_saved")));
  await task.settle(false);
  await failed;
  void task.read();
  await task.settle();
  assert.equal(task.seen(), "");
});

test("un mensaje de la persona o un aviso del sistema guardados no cuentan como tramo", () => {
  const known = [user("u")];
  assert.equal(savedSegment(known, [...known, user("v"), { id: "s", role: "system", text: "Ahora responde a otra tarea." }]), false);
  assert.equal(savedSegment(known, [...known, agent("a", [], "Miro.")]), true);
  assert.equal(savedSegment(undefined, [agent("a", [], "Miro.")]), false, "la primera lectura no tiene con qué comparar");
});

const user = (id: string, at?: number): Turn => ({ id, role: "user", text: `pide ${id}`, at });
const agent = (id: string, tools: string[], text = "", extra: Partial<Turn> = {}): Turn => ({ id, role: "agent", text, tools: tools.map((target) => ({ name: "Bash", target })), pieces: [...tools.map((_, tool) => ({ tool })), ...(text ? [{ text }] : [])], ...extra });
const decision = (id: string, target: string, allow = true): Turn => ({ id, role: "user", text: "", permission: { tool: "Bash", target, allow } });
const works = (lines: readonly { kind: string }[]) => lines.filter((l): l is WorkLine => l.kind === "work");
const targets = (line: WorkLine) => line.steps.map((s) => s.target);
const rowIds = (turns: Turn[], live: LivePiece[] = [], running = false) => workRuns(turns, live, running).runs.at(-1)!.items.flatMap((i) => (i.kind === "row" ? [i.id] : []));

test("una ejecución cerrada es un grupo con sus avances adentro y la respuesta afuera", () => {
  const turn: Turn = { id: "a", role: "agent", text: "Listo", duration_ms: 3000, tools: [{ name: "Read", target: "a.ts" }, { name: "Bash", target: "ls" }], pieces: [{ tool: 0 }, { text: "Miro." }, { tool: 1 }, { text: "Listo" }] };
  const { lines, runs } = workRuns([user("u"), turn], [], false);
  assert.deepEqual(lines.map((l) => l.kind), ["message", "work", "message"]);
  const [group] = works(lines);
  assert.equal(group.run, "u");
  assert.equal(group.durationMs, 3000);
  assert.deepEqual(runs[0].items.map((i) => i.kind), ["row", "note", "row"]);
  assert.equal(runs[0].durationMs, 3000);
});

test("decisión a mitad de turno: no parte el grupo y la ejecución sigue siendo una", () => {
  const turns = [user("u"), agent("a", ["uno"]), decision("d", "rm -rf build"), agent("b", ["dos"], "Listo")];
  const { lines, runs } = workRuns(turns, [], false);
  assert.equal(runs.length, 1);
  assert.deepEqual(works(lines).flatMap(targets), ["uno", "rm -rf build", "dos"]);
  assert.equal(works(lines).length, 1, "un tramo sin respuesta sigue en el mismo grupo");
  assert.ok(lines.every((l) => l.kind !== "message" || l.text), "la decisión no deja un globo vacío");
  assert.deepEqual(runs[0].steps[1], { kind: "permission", name: "Bash", target: "rm -rf build", ok: null, running: false, allowed: true, by: null });
});

test("una decisión ya guardada entra al grupo de lo que sigue vivo", () => {
  const { lines, live } = workRuns([user("u"), decision("d", "rm")], [{ step: stepOf("Bash", "dos", null, true) }], true);
  assert.equal(works(lines).length, 0);
  const [group] = works(live);
  assert.deepEqual(targets(group), ["rm", "dos"]);
  assert.equal(group.live, true);
});

test("la respuesta a una pregunta y un `!` no abren ejecución", () => {
  const answer: Turn = { id: "r", role: "user", text: "Primera", answers: [{ turn: "q", question: "c" } as never] };
  const shell: Turn = { id: "s", role: "user", text: "ls", shell: { cwd: "/", output: "", exit_code: 0, duration_ms: 1, truncated: false } };
  const { runs } = workRuns([user("u"), agent("q", ["uno"], "¿Cuál?"), answer, shell, agent("b", ["dos"], "Listo")], [], false);
  assert.deepEqual(runs.map((r) => r.key), ["u"]);
  assert.deepEqual(runs[0].steps.map((s) => s.target), ["uno", "dos"]);
});

test("tramo de pregunta: lo guardado no se ve dos veces porque `question` relee con `resync`", () => {
  assert.equal(savesLive("question"), true);
  assert.equal(savesLive("session"), false);
  assert.equal(savesLive("chat", "segment_saved"), true);
  assert.equal(savesLive("chat", "permission"), false);
  const live: LivePiece[] = [{ step: stepOf("Bash", "uno") }];
  const saved = [user("u"), agent("q", ["uno"], "¿Cuál?", { questions: [{ id: "c", question: "¿Cuál?", options: [], multiple: false, free_text: true }] })];
  const stale = workRuns(saved, liveAfterRead(live, live, { running: true, resync: false }), true);
  assert.equal(stale.runs[0].steps.length, 2, "el defecto: lo guardado sigue además en vivo");
  const fixed = workRuns(saved, liveAfterRead(live, live, { running: true, resync: savesLive("question") }), true);
  assert.deepEqual(fixed.runs[0].steps.map((s) => s.target), ["uno"]);
  assert.deepEqual(fixed.lines.map((l) => l.kind), ["message", "work", "message"]);
});

test("en curso el avance entra al grupo como razonamiento: no queda a la vista como respuesta", () => {
  const live: LivePiece[] = [{ step: stepOf("Bash", "uno") }, { text: "Sigo" }, { step: stepOf("Bash", "dos", null, true) }];
  const thread = workRuns([user("u")], live, true);
  assert.deepEqual(thread.live.map((l) => l.kind), ["work"]);
  assert.deepEqual(works(thread.live).map((l) => l.live), [true]);
  assert.deepEqual(thread.runs[0].items.map((i) => (i.kind === "note" ? i.text : "fila")), ["fila", "Sigo", "fila"]);
  assert.equal(runningStep(thread.runs[0])?.target, "dos");
});

test("un fallo sin texto sigue en el hilo; la línea del cupo retira el que ya resolvió", () => {
  const fallo = { clase: "sin_cupo", detail: "429" };
  const stopped = workRuns([user("u"), { id: "f", role: "system", text: "", meta: "fallo", fallo }], [], false);
  const last = stopped.lines.at(-1);
  assert.ok(last?.kind === "message" && last.fallo?.clase === "sin_cupo" && last.meta === "fallo");
  const continued = workRuns(
    [user("u"), { id: "f", role: "system", text: "", meta: "fallo", fallo }, { id: "q", role: "system", text: "", meta: "cupo", quota: { from: "a", to: "b" } }],
    [],
    false,
  );
  const messages = continued.lines.filter((line) => line.kind === "message");
  assert.deepEqual(messages.map((line) => (line.kind === "message" ? line.meta : null)), [undefined, "cupo"]);
});

test("buscar encuentra comandos y avances dentro del grupo", () => {
  const turn: Turn = { id: "a", role: "agent", text: "Listo", tools: [{ name: "Bash", target: "pnpm verify\nsegunda" }], pieces: [{ text: "Miro el catálogo." }, { tool: 0 }, { text: "Listo" }] };
  const [group] = works(workRuns([user("u"), turn], [], false).lines);
  assert.equal(lineMatches(group, "verify"), true);
  assert.equal(lineMatches(group, "catálogo"), true);
  assert.equal(lineMatches(group, "nada"), false);
  assert.equal(hitOf(group, "verify")?.at, 0);
});

test("el reloj es `started_at` acotado por el mensaje que abrió, y sin dato no hay tiempo", () => {
  assert.equal(runClock(1000, 400), 1000);
  assert.equal(runClock(1000, 2000), 2000, "un mensaje inyectado reinicia");
  assert.equal(runClock(null, 2000), null);
  assert.equal(runClock(1000, null), 1000);
  assert.equal(elapsed(5000, 1000), 0, "el reloj del teléfono puede ir atrás del de la máquina");
});

test("Buscar distingue un avance del paso siguiente aunque comparten at", () => {
  const turn: Turn = {
    id: "a", role: "agent", text: "Listo",
    tools: [{ name: "Read", target: "antes.ts" }, { name: "Bash", target: "echo paso-profundo" }],
    pieces: [{ tool: 0 }, { text: "Nota avanceprofundo para hallar." }, { tool: 1 }, { text: "Listo" }],
  };
  const { lines, runs } = workRuns([user("u"), turn], [], false);
  const items = runs[0].items;
  const group = works(lines)[0];
  const noteHit = hitOf(group, "avanceprofundo")!;
  const stepHit = hitOf(group, "paso-profundo")!;
  assert.equal(noteHit.at, 1);
  assert.equal(stepHit.at, noteHit.at);
  const note = workFocus(items, noteHit.at, "avanceprofundo");
  assert.equal(note?.kind, "note");
  assert.equal(note?.id, "note\n0");
  const step = workFocus(items, stepHit.at, "paso-profundo");
  assert.equal(step?.kind, "row");
  assert.notEqual(step?.id, note?.id);
  assert.equal(workFocus(items, 1, "")?.id, step?.id, "abrir sin Buscar conserva el ancla del paso");
  assert.equal(workFocus(items, 1, "ya no existe")?.id, step?.id, "una coincidencia retirada conserva el respaldo por paso");
});

test("el razonamiento agrupado no entra en Buscar ni en los conteos ni en la hoja del turno", () => {
  const turn: Turn = { id: "a", role: "agent", text: "Listo", tools: [{ name: "Read", target: "a.ts" }], reasoning: [{ text: "Una pista secreta.", duration_ms: 10 }] };
  const { lines, runs } = workRuns([user("u"), turn], [], false);
  const [group] = works(lines);
  assert.ok(group);
  assert.equal(group.activity.map((item) => item.kind).join(","), "steps,reasoning");
  assert.equal(lineMatches(group, "secreta"), false);
  assert.equal(runs[0].steps.length, 1, "no suma pasos");
  assert.deepEqual(runs[0].items.map((i) => i.kind), ["row"], "no entra en la hoja del turno");
  assert.equal(works(lines).length, 1);
});

test("el razonamiento en vivo se conserva separado del texto y mantiene fronteras de ráfaga sin message_id", () => {
  let live = applyLive([], { kind: "reasoning", text: "Antes", segment_id: "s1" });
  live = applyLive(live, { kind: "tool", id: "t1", text: "Read", target: "a.ts", segment_id: "s1" });
  live = applyLive(live, { kind: "tool_done", id: "t1", text: "Read", ok: true, segment_id: "s1" });
  live = applyLive(live, { kind: "reasoning", text: "Después", segment_id: "s1" });
  const lines = linesOfLive(live);
  assert.deepEqual(lines.map((l) => l.kind), ["reasoning", "steps", "reasoning"], "sin message_id no junta bloques a través de una herramienta");
  assert.equal(lines[0].kind === "reasoning" ? lines[0].text : null, "Antes");
  assert.equal(lines[2].kind === "reasoning" ? lines[2].text : null, "Después");

  // Con message_id explícito, un delta tardío sí vuelve a su mensaje original.
  let identified = applyLive([], { kind: "reasoning", text: "Parte 1", segment_id: "s1", message_id: "m1" });
  identified = applyLive(identified, { kind: "tool", id: "t2", text: "Read", target: "b.ts", segment_id: "s1" });
  identified = applyLive(identified, { kind: "reasoning", text: " y 2", segment_id: "s1", message_id: "m1" });
  const idLines = linesOfLive(identified);
  assert.deepEqual(idLines.map((l) => l.kind), ["reasoning", "steps"]);
  assert.equal(idLines[0].kind === "reasoning" ? idLines[0].text : null, "Parte 1 y 2");
});

test("dos herramientas con mismo nombre se cierran por id y se reconcilian 1 a 1 en relecturas sucesivas", () => {
  let live = applyLive([], { kind: "tool", id: "c1", text: "Read", target: "same.ts", segment_id: "s1" });
  live = applyLive(live, { kind: "tool", id: "c2", text: "Read", target: "same.ts", segment_id: "s1" });
  live = applyLive(live, { kind: "tool_done", id: "c1", text: "Read", ok: true, segment_id: "s1" });
  const steps = live.flatMap((p) => ("step" in p ? [p.step] : []));
  assert.equal(steps[0].running, false, "c1 cerró");
  assert.equal(steps[1].running, true, "c2 sigue corriendo");

  const savedOne: Turn[] = [{ id: "s1", role: "agent", text: "", tools: [{ name: "Read", target: "same.ts", ok: true }] }];
  const afterFirst = liveAfterRead(live, live, { running: true, resync: true, saved: savedOne });
  assert.equal(afterFirst.length, 1, "una herramienta guardada solo retira una viva");
  assert.equal("step" in afterFirst[0] ? afterFirst[0].step.id : null, "c2");

  // Repetir la relectura con el mismo historial NO debe consumir c2 (ni corriendo ni recién cerrada sin persistir).
  const afterSecond = liveAfterRead(afterFirst, afterFirst, { running: true, resync: true, saved: savedOne });
  assert.equal(afterSecond.length, 1, "la segunda relectura conserva c2 corriendo");
  assert.equal("step" in afterSecond[0] ? afterSecond[0].step.id : null, "c2");

  const c2Done = applyLive(afterSecond, { kind: "tool_done", id: "c2", text: "Read", ok: true, segment_id: "s1" });
  const afterThird = liveAfterRead(c2Done, c2Done, { running: true, resync: true, saved: savedOne });
  assert.equal(afterThird.length, 1, "c2 cerrada pero aún no persistida sigue viva tras releer");

  const savedBoth: Turn[] = [
    {
      id: "s1",
      role: "agent",
      text: "",
      tools: [
        { name: "Read", target: "same.ts", ok: true },
        { name: "Read", target: "same.ts", ok: true },
      ],
    },
  ];
  assert.deepEqual(liveAfterRead(afterThird, afterThird, { running: true, resync: true, saved: savedBoth }), [], "cuando se guardan las dos, c2 sale de lo vivo");
});

test("herramienta nueva tras vaciarse live no se consume contra una ocurrencia anterior guardada", () => {
  const savedOne: Turn[] = [{ id: "s1", role: "agent", text: "", tools: [{ name: "Read", target: "same.ts", ok: true }] }];
  let live = applyLive([], { kind: "tool", id: "t1", text: "Read", target: "same.ts", segment_id: "s1" });
  live = applyLive(live, { kind: "tool_done", id: "t1", text: "Read", ok: true, segment_id: "s1" });
  live = liveAfterRead(live, live, { running: true, resync: true, saved: savedOne });
  assert.deepEqual(live, [], "t1 se acreditó y salió de live");

  // Llega t2 con el mismo nombre/destino y falla antes de la siguiente relectura.
  live = applyLive(live, { kind: "tool", id: "t2", text: "Read", target: "same.ts", segment_id: "s1" });
  live = applyLive(live, { kind: "tool_done", id: "t2", text: "Read", ok: false, segment_id: "s1" });
  live = liveAfterRead(live, live, { running: true, resync: true, saved: savedOne });
  assert.equal(live.length, 1, "t2 no se consume contra la ocurrencia antigua de t1");
  assert.ok("step" in live[0] && live[0].step.id === "t2" && live[0].step.ok === false, "conserva identidad y resultado fallido de t2");

  // Cuando el historial incorpora t2, sale limpiamente de live.
  const savedTwo: Turn[] = [
    {
      id: "s1",
      role: "agent",
      text: "",
      tools: [
        { name: "Read", target: "same.ts", ok: true },
        { name: "Read", target: "same.ts", ok: false },
      ],
    },
  ];
  assert.deepEqual(liveAfterRead(live, live, { running: true, resync: true, saved: savedTwo }), []);
});

test("razonamiento guardado y nuevo bloque vivo del mismo segmento no colisionan en clave y sobreviven a la persistencia", () => {
  // 1. Llega el primer bloque vivo antes de guardarse.
  let live = applyLive([], { kind: "reasoning", text: "Primero", segment_id: "s2" });
  const beforeSave = works(workRuns([user("u")], live, true).live)[0].activity.filter((a) => a.kind === "reasoning");
  assert.deepEqual(beforeSave.map((r) => r.key), ["s2:reasoning:0"]);

  // 2. El primer bloque se persiste y sale de live; llega un segundo bloque vivo en el mismo segmento s2.
  const savedFirst: Turn[] = [
    user("u"),
    {
      id: "s2",
      role: "agent",
      text: "",
      tools: [{ name: "Read", target: "a.ts", ok: true }],
      pieces: [{ tool: 0 }],
      reasoning: [{ text: "Primero", before_piece: 0 }],
    },
  ];
  live = liveAfterRead(live, live, { running: true, resync: true, saved: savedFirst });
  assert.deepEqual(live, []);
  live = applyLive(live, { kind: "reasoning", text: "Segundo", segment_id: "s2" });

  const mixed = workRuns(savedFirst, live, true);
  const mixedReasoning = works([...mixed.lines, ...mixed.live]).flatMap((g) => g.activity.filter((a) => a.kind === "reasoning"));
  assert.deepEqual(
    mixedReasoning.map((r) => [r.key, r.text]),
    [
      ["s2:reasoning:0", "Primero"],
      ["s2:reasoning:1", "Segundo"],
    ],
    "el bloque nuevo recibe s2:reasoning:1 sin colisionar con s2:reasoning:0",
  );

  // 3. Al persistirse el segundo bloque, ambas claves se conservan idénticas.
  const savedBoth: Turn[] = [
    user("u"),
    {
      id: "s2",
      role: "agent",
      text: "Listo",
      tools: [{ name: "Read", target: "a.ts", ok: true }],
      pieces: [{ tool: 0 }, { text: "Listo" }],
      reasoning: [
        { text: "Primero", before_piece: 0 },
        { text: "Segundo", before_piece: 1 },
      ],
    },
  ];
  const final = works(workRuns(savedBoth, [], false).lines)[0].activity.filter((a) => a.kind === "reasoning");
  assert.deepEqual(
    final.map((r) => [r.key, r.text]),
    [
      ["s2:reasoning:0", "Primero"],
      ["s2:reasoning:1", "Segundo"],
    ],
  );
});

test("múltiples relecturas con deltas intermedios no duplican texto ni razonamiento y preservan caché de runs previos", () => {
  let live = applyLive([], { kind: "reasoning", text: "First part. More text.", segment_id: "s1", message_id: "r1" });
  const read1: Turn[] = [user("u0"), agent("a0", ["ls"], "Previo"), user("u1"), { id: "s1", role: "agent", text: "", reasoning: [{ text: "First part." }] }];

  live = liveAfterRead(live, live, { running: true, resync: true, saved: read1 });
  const t1 = workRuns(read1, live, true);
  const r1 = works([...t1.lines, ...t1.live]).flatMap((g) => g.activity.filter((a) => a.kind === "reasoning"));
  assert.equal(r1.length, 1, "superpone sin crear segunda fila");
  assert.equal(r1[0].text, "First part. More text.");

  // Llega otro delta tras la lectura parcial: debe conservar `consumed` y `savedAt`.
  live = applyLive(live, { kind: "reasoning", text: " Final.", segment_id: "s1", message_id: "r1" });
  const t1b = workRuns(read1, live, true);
  assert.equal(t1.runs[0], t1b.runs[0], "el run sellado previo conserva su instancia cacheada en WeakMap");
  const r1b = works([...t1b.lines, ...t1b.live]).flatMap((g) => g.activity.filter((a) => a.kind === "reasoning"));
  assert.equal(r1b.length, 1);
  assert.equal(r1b[0].text, "First part. More text. Final.");

  // Segunda lectura guarda más texto; tercera lectura guarda todo.
  const read2: Turn[] = [read1[0], read1[1], read1[2], { id: "s1", role: "agent", text: "", reasoning: [{ text: "First part. More text." }] }];
  live = liveAfterRead(live, live, { running: true, resync: true, saved: read2 });
  const r2 = works([...workRuns(read2, live, true).lines, ...workRuns(read2, live, true).live]).flatMap((g) => g.activity.filter((a) => a.kind === "reasoning"));
  assert.equal(r2.length, 1);
  assert.equal(r2[0].text, "First part. More text. Final.");

  const read3: Turn[] = [read1[0], read1[1], read1[2], { id: "s1", role: "agent", text: "", reasoning: [{ text: "First part. More text. Final." }] }];
  live = liveAfterRead(live, live, { running: false, resync: true, saved: read3 });
  assert.deepEqual(live, [], "al acreditarse todo, lo vivo se vacía");
});

test("historial con before_piece mixto ordena sin colisión de claves ni agrupación a través del razonamiento", () => {
  const turn: Turn = {
    id: "a",
    role: "agent",
    text: "Hecho",
    tools: [
      { name: "Read", target: "uno.ts" },
      { name: "Read", target: "dos.ts" },
    ],
    pieces: [{ tool: 0 }, { tool: 1 }, { text: "Hecho" }],
    reasoning: [
      { text: "Antes de leer uno.", before_piece: 0 },
      { text: "Sin ancla.", duration_ms: 300 },
      { text: "Entre lecturas.", before_piece: 1 },
      { text: "Fuera de rango.", before_piece: 99 },
    ],
  };
  const lines = linesOfTurn(turn, "a", []);
  const reasoningKeys = lines.filter((l) => l.kind === "reasoning").map((l) => l.key);
  assert.equal(new Set(reasoningKeys).size, reasoningKeys.length, "sin colisión de claves");
  assert.deepEqual(reasoningKeys, ["a:reasoning:0", "a:reasoning:2", "a:reasoning:fallback", "a:reasoning:3"]);
  // Las dos lecturas NO se agrupan a través del razonamiento intermedio.
  const { lines: chat } = workRuns([user("u"), turn], [], false);
  const [group] = works(chat);
  assert.deepEqual(
    group.activity.map((a) => a.kind),
    ["reasoning", "steps", "reasoning", "steps", "reasoning"],
    "herramientas y razonamiento quedan en orden cronológico dentro de un solo grupo",
  );
});

test("una fila de comando: sin verbo visible, sin flecha y VoiceOver oye el comando real", async () => {
  const { opensBody, rowAccessibilityLabel, showsVerb } = await import("../src/lib/steps.ts");
  const run = { kind: "run" as const, steps: [{ kind: "run" as const, name: "Bash", target: "/bin/bash -lc 'cd /repo && git log --oneline -3 --decorate --graph'", ok: false, running: false }] };
  assert.equal(showsVerb(run), false, "el tramo ya dice «Ejecutó N comandos»");
  assert.equal(opensBody(run), false, "el teléfono no recibe la salida: desplegar solo repetía el comando");
  assert.equal(
    rowAccessibilityLabel(run, "Ejecutó", "Git", "falló"),
    "Git, Ejecutó cd /repo && git log --oneline -3 --decorate --graph, falló",
  );
  const read = { kind: "read" as const, steps: [{ kind: "read" as const, name: "Read", target: "/a.ts", ok: true, running: false }, { kind: "read" as const, name: "Read", target: "/b.ts", ok: true, running: false }] };
  assert.equal(showsVerb(read), true);
  assert.equal(opensBody(read), true, "las demás filas siguen abriéndose");
  assert.equal(rowAccessibilityLabel(read, "Leyó 2 archivos"), null);
});

test("la línea de estado pone la marca del servicio delante del comando que nombra", async () => {
  const { statusCommandMark } = await import("../src/lib/steps.ts");
  const { commandSummary } = await import("@danil/chat");
  const step = (target: string) => ({ kind: "run" as const, name: "Bash", target, ok: null, running: true });
  assert.equal(statusCommandMark(step("git fetch --all --prune"), false)?.mark, "git", "pie del chat: «Ejecutando [Git] git fetch …»");
  const cli = step('"$DANIL_CLI" task show --task x --json');
  assert.equal(statusCommandMark(cli, false)?.mark, "danil");
  assert.equal(commandSummary(cli.target), "danil task show --task x --json", "el texto es el resumen, no `$DANIL_CLI`");
  assert.equal(statusCommandMark(step("./build-local.sh --fast"), false), null, "un programa desconocido no lleva marca");
  assert.equal(statusCommandMark(step("git fetch --all --prune"), true), null, "si la línea no nombra el comando, no hay marca");
  assert.equal(statusCommandMark({ kind: "read" as const, name: "Read", target: "/a.ts", ok: null, running: true }, false), null);
});


test("una herramienta cancelada lleva su causa, guardada y en vivo, y no se junta con las de al lado", () => {
  const turn: Turn = {
    id: "t1",
    role: "agent",
    text: "",
    tools: [
      { name: "Read", target: "a" },
      { name: "Read", target: "b", ok: false, cancel_cause: "cortada_por_mensaje", cancel_phase: "nunca_corrio" },
      { name: "Read", target: "c", ok: false },
    ],
    pieces: [{ tool: 0 }, { tool: 1 }, { tool: 2 }],
  };
  const steps = linesOfTurn(turn, "t1", []).find((line) => line.kind === "steps");
  assert.deepEqual(steps?.kind === "steps" && steps.rows.map((row) => row.steps.map((step) => step.cancel ?? null)), [
    [null],
    [{ cause: "cortada_por_mensaje", phase: "nunca_corrio" }],
    [null],
  ]);
  const open = applyLive([], { kind: "tool", id: "x", text: "Bash", target: "ls" });
  const [closed] = applyLive(open, { kind: "tool_done", id: "x", text: "Bash", ok: false, cancel_phase: "en_ejecucion" });
  assert.deepEqual("step" in closed && closed.step.cancel, { cause: null, phase: "en_ejecucion" });
});

test("un aviso MCP es un solo renglón con sus servidores; su lista cruda no sale", () => {
  const notice = "chat.notice.mcp_reserved_env";
  const row = (text: string): Turn => ({ role: "system", meta: "aviso", text }) as Turn;
  const { lines } = workRuns([user("u"), row(notice), row('["acme: DANIL_MCP_KEY"]'), row("otro aviso")], [], false);
  const system = lines.flatMap((line) => (line.kind === "message" && line.role === "system" ? [line] : []));
  assert.deepEqual(system.map((line) => line.mcpNotice ?? line.text), [{ notice, names: ["acme: DANIL_MCP_KEY"] }, "otro aviso"]);
});

test("herramientas sin id no quedan girando y un bloque nuevo o done cierra pasos anteriores sin tool_done", () => {
  // Sin `id`, no hay `tool_done` garantizado: nace cerrada (como `transcript-events.ts`), pero `tool_done` tardío aún graba `ok`.
  let live = applyLive([], { kind: "tool", text: "Read", target: "AGENTS.md" });
  assert.equal("step" in live[0] ? live[0].step.running : null, false);
  live = applyLive(live, { kind: "tool_done", text: "Read", ok: true });
  assert.equal("step" in live[0] ? live[0].step.ok : null, true);

  // Con `id`, herramientas paralelas corren juntas hasta `tool_done`, o se cierran al empezar un nuevo razonamiento / `done`.
  let batch = applyLive([], { kind: "tool", id: "t1", text: "Bash", target: "git log" });
  batch = applyLive(batch, { kind: "tool", id: "t2", text: "Read", target: "a.ts" });
  assert.deepEqual(batch.map((p) => ("step" in p ? p.step.running : null)), [true, true]);

  // `tool_done` con `segment_id` cierra `t1` aunque `tool` llegó sin `segment_id`.
  batch = applyLive(batch, { kind: "tool_done", id: "t1", text: "Bash", ok: true, segment_id: "s1" });
  assert.deepEqual(batch.map((p) => ("step" in p ? p.step.running : null)), [false, true]);

  // Si empieza un nuevo bloque de razonamiento después, `t2` sin `tool_done` deja de girar.
  batch = applyLive(batch, { kind: "reasoning", text: "Analizando resultado", segment_id: "s1" });
  assert.deepEqual(batch.flatMap((p) => ("step" in p ? [p.step.running] : [])), [false, false]);

  // También si `reasoning` reutiliza un `message_id` previo tras un `tool` sin `tool_done`.
  let reused = applyLive([], { kind: "reasoning", text: "Paso 1. ", segment_id: "s1", message_id: "m1" });
  reused = applyLive(reused, { kind: "tool", id: "t2b", text: "Read", target: "b.ts", segment_id: "s1" });
  reused = applyLive(reused, { kind: "reasoning", text: "Paso 2.", segment_id: "s1", message_id: "m1" });
  assert.deepEqual(reused.flatMap((p) => ("step" in p ? [p.step.running] : [])), [false]);

  // Y `done` también cierra cualquier paso pendiente.
  let ending = applyLive([], { kind: "tool", id: "t3", text: "Bash", target: "npm test" });
  ending = applyLive(ending, { kind: "done", text: "" });
  assert.deepEqual(ending.flatMap((p) => ("step" in p ? [p.step.running] : [])), [false]);
});
