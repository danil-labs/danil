/** Por qué no terminó una herramienta: lo que dice la fila y que no se confunda con un fallo ni con un rechazo. */
import assert from "node:assert/strict";
import test from "node:test";
import "../helpers/catalog.ts";
import { transcriptEvent } from "../../../../packages/features/chat/src/model/transcript-events.ts";
import { cancelKey, knownCancel, toolCancel } from "../../../../packages/ui/src/lib/chat/cancel.ts";
import { t } from "../../../../packages/ui/src/lib/i18n.ts";
import { agrupar, pasoDe } from "../../../../packages/ui/src/lib/steps.ts";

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
