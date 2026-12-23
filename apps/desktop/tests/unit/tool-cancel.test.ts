/** Por qué no terminó una herramienta: lo que dice la fila y que no se confunda con un fallo ni con un rechazo. */
import assert from "node:assert/strict";
import test from "node:test";
import "../helpers/catalog.ts";
import { consolidateTurnActivities, type PresentedActivityBlock } from "../../../../packages/features/chat/src/model/activityBlocks.ts";
import type { Msg } from "../../../../packages/features/chat/src/model/messageTypes.ts";
import { transcriptEvent } from "../../../../packages/features/chat/src/model/transcript-events.ts";
import { cancelKey, knownCancel, toolCancel } from "../../../../packages/ui/src/lib/chat/cancel.ts";
import { t } from "../../../../packages/ui/src/lib/i18n.ts";
import { agrupar, cuentaDelTramo, type Paso, pasoDe, rotuloDeFila } from "../../../../packages/ui/src/lib/steps.ts";

const says = (cancel_cause?: string, cancel_phase?: string) => {
  const cancel = toolCancel({ cancel_cause, cancel_phase });
  return cancel && t(cancelKey(cancel));
};

test("cada causa dice lo suyo, y solo la de la persona dice «rechazada»", () => {
  assert.equal(says("rechazada_por_persona", "nunca_corrio"), "rechazada");
  assert.equal(says("bloqueada_por_politica", "nunca_corrio"), "bloqueada por política");
  for (const cause of ["interrumpida_por_persona", "cortada_por_mensaje", "cortada_por_motor"]) {
    assert.equal(says(cause, "en_ejecucion"), "interrumpida");
    assert.equal(says(cause, "desconocida"), "interrumpida");
    assert.equal(says(cause, "nunca_corrio"), "interrumpida antes de correr");
  }
  assert.equal(says("desconocida", "nunca_corrio"), "cancelada, causa desconocida");
  assert.equal(says("una_causa_de_un_motor_futuro"), "cancelada, causa desconocida");
  assert.equal(says(undefined, "en_ejecucion"), "cancelada", "en vivo la fase llega antes que la causa");
  assert.equal(says(), undefined, "sin los campos es un fallo normal, como antes");
});

test("una cancelada no se junta con las de al lado; un fallo normal sí, como antes", () => {
  const read = (path: string, extra = {}) => pasoDe("Read", path, { ok: true, ...extra });
  const cancel = toolCancel({ cancel_cause: "rechazada_por_persona" });
  const rows = agrupar([read("a"), read("b"), read("c", { ok: false, cancel }), read("d"), read("e", { ok: false })]);
  assert.deepEqual(rows.map((row) => row.pasos.map((step) => step.objetivo)), [["a", "b"], ["c"], ["d", "e"]]);
});

test("en vivo, `tool_done` deja la causa en su paso", () => {
  const event = { session: "s", meta: null, request_id: null, id: "c1", text: "Bash", target: "ls" };
  const open = transcriptEvent([], { ...event, kind: "tool", ok: null }, { author: null });
  const [closed] = transcriptEvent(open, { ...event, kind: "tool_done", ok: false, cancel_phase: "en_ejecucion" }, { author: null });
  assert.deepEqual(closed.paso?.cancel, { cause: null, phase: "en_ejecucion" });
  const [failed] = transcriptEvent(open, { ...event, kind: "tool_done", ok: false }, { author: null });
  assert.equal(failed.paso?.cancel, undefined);
});

test("la causa guardada al cerrar reemplaza a la fase que llegó en vivo, y no al revés", () => {
  const live = toolCancel({ cancel_phase: "en_ejecucion" });
  const saved = toolCancel({ cancel_cause: "cortada_por_mensaje", cancel_phase: "en_ejecucion" });
  assert.equal(knownCancel(live, saved), saved);
  assert.equal(knownCancel(saved, live), saved);
  assert.equal(knownCancel(undefined, live), live);
});

/** Los pasos de un turno tras unir lo guardado (`saved`, un tramo por lista) con lo visto en vivo. */
const merged = (saved: Paso[][], live: Paso[] = []) => {
  const step = (paso: Paso): Msg => ({ role: "system", text: paso.nombre, meta: "usó", paso });
  const blocks: PresentedActivityBlock<Msg>[] = saved.map((pasos, i) => ({ tipo: "pasos", pasos, i }));
  if (live.length) {
    const messages = live.map(step);
    blocks.push({
      tipo: "pasos", pasos: [], i: blocks.length,
      activity: { key: "live", anchor: messages[0], anchorIndex: 0, active: false, startedAt: 1, durationMs: 1, messages },
    });
  }
  return consolidateTurnActivities(blocks).flatMap((block) => (block.activity?.messages ?? []).flatMap((message) => (message.paso ? [message.paso] : [])));
};
const outcome = (steps: Paso[]) => steps.map((step) => [step.objetivo, step.ok, step.cancel?.cause ?? null]);
const rejected = toolCancel({ cancel_cause: "rechazada_por_persona", cancel_phase: "nunca_corrio" });

test("un reintento que salió bien no hereda el rechazo del primero", () => {
  const first = { ok: false, cancel: rejected };
  const push = (extra: Partial<Paso>) => pasoDe("Bash", "git push", extra);
  assert.deepEqual(outcome(merged([[push({ id: "a", ...first })], [push({ id: "b", ok: true })]])), [
    ["git push", false, "rechazada_por_persona"],
    ["git push", true, null],
  ]);
  assert.deepEqual(outcome(merged([[push(first)], [push({ ok: true })]])), [["git push", true, null]], "sin id, como antes");
});

test("un comando de Codex es una fila: la guardada fija la causa de la que se vio en vivo", () => {
  const long = `echo ${"x".repeat(300)} fin`;
  const cut = `${long.slice(0, 100)}…${long.slice(-50)}`;
  const steps = merged(
    [[pasoDe("Comando", cut, { id: "item_1", ok: false, cancel: rejected })]],
    [pasoDe("command_execution", long, { id: "item_1", ok: false, cancel: toolCancel({ cancel_phase: "nunca_corrio" }) })],
  );
  assert.deepEqual(steps.map((step) => step.cancel?.cause), ["rechazada_por_persona"]);
});

test("un parche de Codex de varios archivos no sale otra vez con otra causa", () => {
  const live = ["a.ts", "b.ts"].map((path, i) => pasoDe("file_change", path, { id: `item_2#${i}`, ok: false, cancel: toolCancel({ cancel_phase: "nunca_corrio" }) }));
  const steps = merged([[pasoDe("Archivo", "a.ts, b.ts", { id: "item_2", ok: false, cancel: rejected })]], live);
  assert.deepEqual(steps.map((step) => step.objetivo), ["a.ts, b.ts"]);
  assert.ok(steps.every((step) => step.cancel?.cause === "rechazada_por_persona"), JSON.stringify(steps));
});

test("el mismo id con otro objetivo es otra llamada: Codex numera desde cero en cada proceso", () => {
  const steps = merged([
    [pasoDe("Comando", "npm test", { id: "item_1", ok: false, cancel: rejected })],
    [pasoDe("Comando", "git status", { id: "item_1", ok: true })],
  ]);
  assert.deepEqual(outcome(steps), [["npm test", false, "rechazada_por_persona"], ["git status", true, null]]);
});

test("un id repetido no oculta el comando que está corriendo ni un paso sin objetivo", () => {
  const push = pasoDe("Comando", "git push", { id: "item_1", ok: false, cancel: rejected });
  const running = pasoDe("command_execution", "npm test", { id: "item_1", corriendo: true });
  assert.deepEqual(merged([[push]], [running]).map((step) => [step.objetivo, step.corriendo]).sort(), [["git push", false], ["npm test", true]]);
  const plan = pasoDe("Plan", null, { id: "item_1" });
  assert.equal(merged([[plan], [push]]).length, 2);
});

test("una cancelada se nombra en infinitivo y no se cuenta como hecha", () => {
  const edit = pasoDe("Edit", "/repo/pago.ts", { ok: false, cancel: rejected });
  assert.equal(rotuloDeFila(agrupar([edit])[0]).verbo, "Editar");
  assert.equal(rotuloDeFila(agrupar([pasoDe("Bash", "git push", { cancel: rejected })])[0]).verbo, "Ejecutar");
  assert.equal(cuentaDelTramo([edit, pasoDe("Read", "a", { ok: true })]), "Leyó 1 archivo, 1 acción cancelada");
});
