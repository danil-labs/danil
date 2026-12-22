/**
 * Lo que ya fue la respuesta a la persona no se pliega como avance en el teléfono, ni en
 * vivo ni al recargar, como en la ventana (`answer-stays-visible.test.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent, Turn } from "@danil/protocol";
import { keepAnswered, rememberAnswered } from "../src/lib/answerEnds.ts";
import { type ChatLine, type LivePiece, applyLive, liveAfterRead, workRuns } from "../src/lib/steps.ts";

const NARRATION = "Reviso el servidor.";
const ANSWER = "## Primero\n\n¿Cuál prefieres?";
const NOTICE = "Novedades del procesamiento.";
const user: Turn = { id: "u1", role: "user", text: "hola" };
const tool = (name: string) => ({ name: "Bash", target: name, ok: true });

const shown = (lines: readonly ChatLine[]) => lines.flatMap((line) => (line.kind === "message" && line.role === "agent" ? [line.text] : []));
const folded = (lines: readonly ChatLine[]) =>
  lines.flatMap((line) => (line.kind === "work" ? line.activity.flatMap((a) => (a.kind === "reasoning" ? [a.text] : [])) : []));

function streamed() {
  let live: readonly LivePiece[] = [];
  const send = (event: Partial<ChatEvent> & Pick<ChatEvent, "kind">) => { live = applyLive(live, { text: "", ...event }); };
  return {
    now: () => live,
    say: (text: string, starts_message = true) => send({ kind: "delta", text, starts_message }),
    tool: (id: string) => { send({ kind: "tool", text: "Bash", id, target: id }); send({ kind: "tool_done", text: "Bash", id, ok: true }); },
    background: () => send({ kind: "background" }),
    done: () => send({ kind: "done" }),
    lines: () => workRuns([user], live, true).live,
  };
}

test("en vivo: la respuesta terminada sigue a la vista aunque el turno siga trabajando", () => {
  const f = streamed();
  f.say(NARRATION); f.tool("a"); f.say(ANSWER); f.background(); f.tool("b");
  assert.deepEqual([shown(f.lines()), folded(f.lines())], [[ANSWER], [NARRATION]]);
  f.say(NOTICE);
  assert.deepEqual([shown(f.lines()), folded(f.lines())], [[ANSWER, NOTICE], [NARRATION]]);
  const keys = f.lines().map((line) => line.key);
  assert.equal(new Set(keys).size, keys.length, "sin claves repetidas");
});

test("en vivo: lo que sigue a una respuesta no se pega a ella", () => {
  const f = streamed();
  f.say(ANSWER); f.background(); f.say(NOTICE, false);
  assert.deepEqual(shown(f.lines()), [ANSWER, NOTICE]);
});

test("en vivo: el aviso de un proceso abre otro turno antes de releer el que cerró", () => {
  const f = streamed();
  f.say(NARRATION); f.tool("a"); f.say(ANSWER); f.done(); f.tool("b"); f.say(NOTICE);
  assert.deepEqual([shown(f.lines()), folded(f.lines())], [[ANSWER, NOTICE], [NARRATION]]);
});

test("en vivo: sin señal del motor, lo dicho entre herramientas se pliega", () => {
  const f = streamed();
  f.say(NARRATION); f.tool("a"); f.say(ANSWER); f.tool("b"); f.say(NOTICE);
  assert.deepEqual([shown(f.lines()), folded(f.lines())], [[NOTICE], [NARRATION, ANSWER]]);
});

const pieces: Turn["pieces"] = [{ text: NARRATION }, { tool: 0 }, { text: ANSWER }, { tool: 1 }, { text: NOTICE }];
const saved = (extra: Partial<Turn> = {}): Turn[] => [user, { id: "a1", role: "agent", text: NARRATION + ANSWER + NOTICE, tools: [tool("a"), tool("b")], pieces, duration_ms: 900, ...extra }];
const reloaded = (turns: readonly Turn[]) => { const { lines } = workRuns(turns, [], false); return [shown(lines), folded(lines)]; };

test("al recargar: `answer_ends` deja a la vista cada respuesta terminada", () => {
  assert.deepEqual(reloaded(saved({ answer_ends: [3, 5] })), [[ANSWER, NOTICE], [NARRATION]]);
  assert.deepEqual(
    reloaded(saved({ pieces: [{ text: NARRATION }, { tool: 0 }, { text: ANSWER }, { text: NOTICE }], answer_ends: [3, 4] })),
    [[ANSWER, NOTICE], [NARRATION]],
    "dos respuestas seguidas no se juntan",
  );
});

test("al recargar: sin `answer_ends` solo el último texto es la respuesta", () => {
  for (const ends of [undefined, null, [], [0]]) assert.deepEqual(reloaded(saved({ answer_ends: ends })), [[NOTICE], [NARRATION, ANSWER]]);
});

test("al cerrar con un motor sin `answer_ends` se conserva lo visto en vivo, y sin marcas nada cambia de objeto", () => {
  const f = streamed();
  f.say(NARRATION); f.tool("a"); f.say(ANSWER); f.background(); f.tool("b"); f.say(NOTICE);
  const seen = rememberAnswered(new Set(), f.now());
  const turns = saved();
  assert.deepEqual(liveAfterRead(f.now(), f.now(), { running: false, resync: true, saved: turns }), []);
  assert.deepEqual(reloaded(keepAnswered(turns, seen)), [[ANSWER, NOTICE], [NARRATION]]);
  assert.equal(keepAnswered(turns, new Set()), turns);
  assert.equal(keepAnswered(turns, new Set(["otra cosa"])), turns);
});

test("un mensaje enviado con trabajo de fondo abre su propia fila debajo, y la anterior queda cerrada arriba", () => {
  const before: Turn = { id: "a1", role: "agent", text: ANSWER, tools: [tool("a")], duration_ms: 900 };
  const f = streamed();
  f.tool("b");
  const thread = workRuns([user, before, { id: "u2", role: "user", text: "otra" }], f.now(), true);
  assert.deepEqual(thread.lines.map((line) => line.kind), ["message", "work", "message", "message"]);
  assert.ok(thread.lines[1].kind === "work" && !thread.lines[1].live);
  assert.ok(thread.live[0].kind === "work" && thread.live[0].live && thread.live[0].run === "u2");
});
