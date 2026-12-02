/**
 * Los pasos de un turno en el chat del teléfono (`src/lib/steps.ts`): los avances,
 * las herramientas y la respuesta en su orden, como la ventana.
 *
 *   node --test apps/mobile/scripts/steps.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Turn } from "@terminus/protocol";
import { coalesced } from "../src/lib/engine.ts";
import { type LivePiece, type WorkLine, applyLive, bareCommand, elapsed, hitOf, lineMatches, linesOfLive, linesOfTurn, liveAfterRead, runClock, runningStep, savesLive, stepOf, workFocus, workRuns } from "../src/lib/steps.ts";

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

test("sin `duration_ms` en ningún tramo no hay duración que enseñar", () => {
  const { lines, runs } = workRuns([user("u"), agent("a", ["ls"], "Listo")], [], false);
  assert.equal(works(lines)[0].durationMs, null);
  assert.equal(runs[0].durationMs, null);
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

test("inyección: el mensaje abre otra ejecución y la anterior queda como pasado", () => {
  const before = workRuns([user("u"), agent("a", ["uno"])], [{ step: stepOf("Bash", "dos", null, true) }], true);
  assert.equal(before.runs.at(-1)?.live, true);
  const after = workRuns([user("u"), agent("a", ["uno", "dos"]), user("i")], [], true);
  assert.deepEqual(after.runs.map((r) => [r.key, r.live]), [["u", false], ["i", true]]);
  assert.deepEqual(after.runs[0].steps.map((s) => s.target), ["uno", "dos"]);
});

test("lanzamiento insertado: los tramos entran antes del marcador y la clave no se mueve", () => {
  const launch: Turn = { id: "l", role: "system", text: "Lanzó una tarea", meta: "task_launched" };
  const first = workRuns([user("u"), launch], [{ step: stepOf("Bash", "uno", null, true) }], true);
  const saved = workRuns([user("u"), agent("a", ["uno"]), launch, agent("b", ["dos"])], [], false);
  assert.deepEqual([first.runs.length, saved.runs.length], [1, 1]);
  assert.equal(first.runs[0].key, saved.runs[0].key);
  assert.deepEqual(saved.runs[0].steps.map((s) => s.target), ["uno", "dos"]);
  assert.deepEqual(saved.lines.map((l) => l.kind), ["message", "work", "message", "work"]);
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

test("de viva a guardada: la clave, los pasos y lo expandido se conservan", () => {
  const anchor = user("u");
  const running = workRuns([anchor], [{ step: stepOf("Bash", "uno") }, { text: "Sigo" }, { step: stepOf("Bash", "dos", null, true) }], true);
  const segment = workRuns([anchor, agent("a", ["uno"]), decision("d", "rm")], [{ step: stepOf("Bash", "dos", null, true) }], true);
  const saved = workRuns([anchor, agent("a", ["uno"]), decision("d", "rm"), agent("b", ["dos"], "Listo")], [], false);
  assert.deepEqual([running, segment, saved].map((t) => t.runs[0].key), ["u", "u", "u"]);
  const idOf = (thread: typeof saved, target: string) => thread.runs[0].items.find((i) => i.kind === "row" && i.row.steps[0].target === target)?.id;
  assert.equal(idOf(running, "dos"), idOf(saved, "dos"), "la decisión se movió y la fila sigue siendo la misma");
  assert.equal(idOf(segment, "uno"), idOf(saved, "uno"));
  assert.equal(saved.runs[0].live, false);
});

test("lo expandido distingue el mismo comando por su aparición", () => {
  const ids = rowIds([user("u"), agent("a", ["ls", "ls"], "Listo")]);
  assert.equal(new Set(ids).size, 2);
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

test("una respuesta intermedia queda en el chat y en la hoja; la última, solo en el chat", () => {
  const { lines, runs } = workRuns([user("u"), agent("a", ["uno"], "Primera"), agent("b", ["dos"], "Segunda")], [], false);
  assert.deepEqual(lines.map((l) => l.kind), ["message", "work", "message", "work", "message"]);
  assert.deepEqual(runs[0].items.map((i) => (i.kind === "note" ? i.text : "fila")), ["fila", "Primera", "fila"]);
});

test("la derivación no recalcula las ejecuciones pasadas con cada pedazo vivo", () => {
  const turns = [user("u"), agent("a", ["uno"], "Listo"), user("v")];
  const one = workRuns(turns, [{ text: "ho" }], true);
  const two = workRuns(turns, [{ text: "hola" }], true);
  assert.equal(one.runs[0], two.runs[0]);
  assert.equal(one.lines[1], two.lines[1]);
});

test("sesión vieja sin ids: la clave es el índice del turno que abrió", () => {
  const { runs } = workRuns([{ role: "user", text: "uno" }, { role: "agent", text: "dos" }, { role: "user", text: "tres" }], [], false);
  assert.deepEqual(runs.map((r) => r.key), ["0", "2"]);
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


test("Buscar conserva la fila agrupada y sus claves al apuntar a un paso interior", () => {
  const turn: Turn = { id: "a", role: "agent", text: "Listo", tools: [
    { name: "Read", target: "uno.ts" }, { name: "Read", target: "dos.ts" }, { name: "Read", target: "tres.ts" },
  ] };
  const { runs } = workRuns([user("u"), turn], [], false);
  const items = runs[0].items;
  assert.equal(items.length, 1);
  const first = workFocus(items, 0, "uno.ts");
  const inner = workFocus(items, 2, "TRES.TS");
  assert.equal(inner?.kind, "row");
  assert.equal(inner?.id, first?.id);
  assert.ok(inner?.kind === "row" && inner.row.steps.length === 3);
});


test("Buscar elige la nota coincidente entre varias que comparten at", () => {
  const turn: Turn = {
    id: "a", role: "agent", text: "Listo",
    tools: [{ name: "Read", target: "antes.ts" }, { name: "Bash", target: "echo compartido" }],
    pieces: [{ tool: 0 }, { text: "Primera nota." }, { text: "Segunda compartido." }, { tool: 1 }, { text: "Listo" }],
  };
  const { runs, lines } = workRuns([user("u"), turn], [], false);
  const notes = runs[0].items.filter(item => item.kind === "note");
  assert.equal(notes.length, 2);
  assert.equal(notes[0].at, notes[1].at);
  const hit = hitOf(works(lines)[0], "compartido")!;
  assert.equal(hit.text, "Segunda compartido.", "la nota precede al paso que también coincide");
  assert.equal(workFocus(runs[0].items, hit.at, "compartido")?.id, notes[1].id);
  assert.equal(workFocus(runs[0].items, hit.at, "echo")?.kind, "row", "si solo coincide el paso, conserva su fila");
});


test("el razonamiento del turno es una fila plegada encima de la respuesta", () => {
  const turn: Turn = {
    id: "a", role: "agent", text: "Listo",
    tools: [{ name: "Read", target: "a.ts" }],
    pieces: [{ tool: 0 }, { text: "Listo" }],
    reasoning: [{ text: "Miro el archivo.", duration_ms: 1200 }, { text: "Ya sé qué cambiar.", duration_ms: 800 }],
  };
  const lines = linesOfTurn(turn, "a", []);
  assert.deepEqual(lines.map((l) => l.kind), ["steps", "reasoning", "message"], "una sola fila por turno, encima del texto");
  const row = lines[1];
  assert.ok(row.kind === "reasoning");
  assert.equal(row.key, "a:reasoning");
  assert.equal(row.text, "Miro el archivo.\n\nYa sé qué cambiar.");
  assert.equal(row.durationMs, 2000, "la duración es la suma de los bloques");
  assert.equal(row.live, false);
});

test("sin razonamiento no hay fila; un turno viejo o en blanco se pinta igual", () => {
  const plain = linesOfTurn({ id: "a", role: "agent", text: "Listo" }, "a", []);
  assert.deepEqual(plain.map((l) => l.kind), ["message"]);
  const empty = linesOfTurn({ id: "b", role: "agent", text: "Listo", reasoning: [] }, "b", []);
  assert.deepEqual(empty.map((l) => l.kind), ["message"]);
  const blank = linesOfTurn({ id: "c", role: "agent", text: "Listo", reasoning: [{ text: "  \n " }] }, "c", []);
  assert.deepEqual(blank.map((l) => l.kind), ["message"], "un bloque en blanco no deja fila");
});

test("sin `duration_ms` el razonamiento no inventa duración", () => {
  const [row] = linesOfTurn({ id: "a", role: "agent", text: "", reasoning: [{ text: "Pienso." }] }, "a", []);
  assert.ok(row.kind === "reasoning");
  assert.equal(row.durationMs, null);
});

test("mientras el turno corre el razonamiento vive dentro del grupo de trabajo y se marca en vivo; al cerrar, no", () => {
  const turn: Turn = { id: "a", role: "agent", text: "Listo", reasoning: [{ text: "Pienso." }] };
  const openGroup = works(workRuns([user("u"), turn], [], true).lines)[0];
  assert.ok(openGroup);
  const openReasoning = openGroup.activity.find((item) => item.kind === "reasoning");
  assert.ok(openReasoning?.kind === "reasoning" && openReasoning.live, "el turno sigue y el razonamiento está vivo dentro del grupo");
  const closedGroup = works(workRuns([user("u"), turn], [], false).lines)[0];
  assert.ok(closedGroup);
  const closedReasoning = closedGroup.activity.find((item) => item.kind === "reasoning");
  assert.ok(closedReasoning?.kind === "reasoning" && !closedReasoning.live);
});

test("dos lecturas con el mismo razonamiento dejan el mismo grupo; si cambia, se actualiza", () => {
  const turns: Turn[] = [user("u"), { id: "a", role: "agent", text: "Listo", reasoning: [{ text: "Pienso.", duration_ms: 500 }] }, user("v")];
  const one = works(workRuns(turns, [], false).lines)[0];
  const two = works(workRuns(turns, [], false).lines)[0];
  assert.ok(one && two);
  assert.equal(JSON.stringify(one), JSON.stringify(two), "la misma lectura reutiliza el grupo (`sameLine`)");
  const changed: Turn[] = [user("u"), { ...turns[1], reasoning: [{ text: "Pienso otra cosa.", duration_ms: 500 }] }, user("v")];
  const three = works(workRuns(changed, [], false).lines)[0];
  assert.notEqual(JSON.stringify(one), JSON.stringify(three), "si el razonamiento cambia, el grupo se actualiza al releer");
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

test("la línea de estado no repite un comando cuya fila ya se ve", async () => {
  const { statusNamesStep } = await import("../src/lib/steps.ts");
  const run = { kind: "run" as const, name: "Bash", target: "git fetch --all --prune", ok: null, running: true };
  assert.equal(statusNamesStep(run, true), false, "en la hoja de trabajo: «Ejecutando · 12s»");
  assert.equal(statusNamesStep(run, false), true, "en el chat el grupo va plegado: la línea nombra el comando");
  const read = { kind: "read" as const, name: "Read", target: "/a.ts", ok: null, running: true };
  assert.equal(statusNamesStep(read, true), true, "la regla es solo de comandos");
});

test("la línea de estado pone la marca del servicio delante del comando que nombra", async () => {
  const { statusCommandMark } = await import("../src/lib/steps.ts");
  const { commandSummary } = await import("@terminus/chat");
  const step = (target: string) => ({ kind: "run" as const, name: "Bash", target, ok: null, running: true });
  assert.equal(statusCommandMark(step("git fetch --all --prune"), false)?.mark, "git", "pie del chat: «Ejecutando [Git] git fetch …»");
  const cli = step('"$DANIL_CLI" task show --task x --json');
  assert.equal(statusCommandMark(cli, false)?.mark, "danil");
  assert.equal(commandSummary(cli.target), "danil task show --task x --json", "el texto es el resumen, no `$DANIL_CLI`");
  assert.equal(statusCommandMark(step("./build-local.sh --fast"), false), null, "un programa desconocido no lleva marca");
  assert.equal(statusCommandMark(step("git fetch --all --prune"), true), null, "si la línea no nombra el comando, no hay marca");
  assert.equal(statusCommandMark({ kind: "read" as const, name: "Read", target: "/a.ts", ok: null, running: true }, false), null);
});

test("cada llamada MCP va en su propia fila con su marca; las lecturas siguen juntas", async () => {
  const { groupSteps } = await import("../src/lib/steps.ts");
  const { toolSource } = await import("@terminus/chat");
  const { toolMonogram } = await import("@terminus/design");
  const step = (name: string, kind: "read" | "other" = "other", target: string | null = null) => ({ kind, name, target, ok: true, running: false });
  const mcp = ["mcp__github__create_issue", "mcp__claude_ai_Slack__send_message", "mcp__figma__get_file", "mcp__supabase__execute_sql", "mcp__claude_ai_Google_Drive__search", "mcp__linear__list_issues"].map((n) => step(n));
  const rows = groupSteps(mcp);
  assert.equal(rows.length, 6, "seis MCP seguidas no se pliegan en «Usó 6 herramientas»");
  assert.deepEqual(rows.map((r) => toolSource(r.steps[0].name)?.mark), ["github", "slack", "figma", "supabase", "drive", "linear"]);

  const reads = groupSteps([step("Read", "read", "/a.ts"), step("Read", "read", "/b.ts"), step("Read", "read", "/c.ts")]);
  assert.deepEqual(reads.map((r) => r.steps.length), [3], "«Leyó 3 archivos» sigue en una fila");
  const twelve = groupSteps(Array.from({ length: 12 }, (_, i) => step("Read", "read", `/r/${i}.ts`)));
  assert.deepEqual(twelve.map((r) => r.steps.length), [12], "«Leyó 12 archivos»");
  // Una herramienta que no es MCP se agrupa como siempre, pero no se pega a una MCP.
  assert.deepEqual(groupSteps([step("Agent"), step("Agent")]).map((r) => r.steps.length), [2]);
  assert.equal(groupSteps([step("mcp__github__get_me"), step("Agent"), step("Agent")]).length, 2);

  const unknown = groupSteps([step("mcp__acme_analytics__query"), step("mcp__acme_analytics__query")]);
  assert.equal(unknown.length, 2);
  const source = toolSource(unknown[0].steps[0].name);
  assert.equal(source?.mark, null, "un servidor desconocido no lleva marca");
  assert.equal(toolMonogram(source!.server), "A", "conserva su baldosa con la inicial");
});
