/** Ningún error del chat enseña JSON, una pila ni un código: una frase, y lo crudo solo en el detalle. */
import assert from "node:assert/strict";
import test from "node:test";
import { asFailure, prosaDe, statusFromFailure } from "../../../../packages/ui/src/lib/failure.ts";
import { formatStatusPhrase, plainSentence, statusOf } from "../../../../packages/ui/src/lib/status/index.ts";
import { filaDeRechazo, statusDelHilo } from "../../../../packages/features/chat/src/model/failures.ts";

const STACK = "HostError: command_failed: algo\n    at call (https://app.example/_expo/entry.js:12:3456)\n    at async run (entry.js:1:2)";
const BUSY = "El proceso residente del agente sigue ocupado (executor_session_admission_busy). Vuelve a enviar tu mensaje cuando termine.";
const raw = [
  '{"code":"command_failed","detail":"executor_x"}', 'Algo falló: {"code":"x"}', '[{"a":1}]', "[object Object]", STACK,
  "command_failed", "executor_session_admission_busy", "command_failed: executor_other_thing", "Error: command_failed: executor_other", "chat.error.x", "",
];

test("lo crudo no es una frase; una frase se conserva, sin sus códigos", () => {
  for (const text of raw) assert.equal(plainSentence(text), null, text);
  assert.equal(plainSentence(BUSY), "El proceso residente del agente sigue ocupado. Vuelve a enviar tu mensaje cuando termine.");
  assert.equal(plainSentence("Está ocupada (executor_busy), espera."), "Está ocupada, espera.");
  assert.equal(plainSentence("executor_session_journal: database is locked"), "database is locked");
  assert.equal(plainSentence("command_failed: No hay espacio en el disco."), "No hay espacio en el disco.");
  for (const text of ["Claude no terminó este turno — salió con código 1: boom", "api.ejemplo.com: no responde", "Se retoma a las 10:30:05 de hoy.", "Interrumpido.", "Wi-Fi", "max_tokens: must be positive", "Falta la llave (OPENAI_API_KEY)"]) assert.equal(plainSentence(text), text);
});

test("cualquier rechazo crudo se pinta con la frase del catálogo y guarda lo crudo en el detalle", () => {
  const thrown = Object.assign(new Error("command_failed: executor_other_thing"), { code: "nuevo_codigo", detail: { trace: STACK } });
  for (const error of [thrown, STACK, '{"code":"x"}', { message: '{"a":1}' }]) {
    const status = statusFromFailure(asFailure(error));
    for (const text of [formatStatusPhrase(status, "es"), prosaDe(error), formatStatusPhrase(statusDelHilo(filaDeRechazo(error)), "es")]) {
      assert.doesNotMatch(text, /[{}]|\bat \S+|executor_|command_failed/, text);
      assert.ok(text.length > 10);
    }
    assert.ok(status.detail.length > 0, "el detalle se conserva para copiarlo");
  }
  assert.doesNotMatch(formatStatusPhrase({ code: "unknown", clase: "error", what: STACK, detail: "", reportable: true }, "es"), /at call/);
});

test("la tarea ocupada es pasajera, llegue como llegue", () => {
  const code = "executor_session_admission_busy";
  for (const error of [code, { code: "command_failed", detail: code }, { what: code, detail: "" }, { code: "command_failed", detail: { what: code } }]) {
    const status = statusOf(error);
    assert.equal(status.code, code);
    assert.equal(status.clase, "transient");
  }
});

test("un texto enorme no atora la pantalla", () => {
  const start = performance.now();
  for (const piece of ["\n", " ", "0_", "0.", "[ ", "{ ", "a_:", "(", '" ', ".a:1"]) plainSentence(`0.${piece.repeat(50_000)}!`);
  assert.ok(performance.now() - start < 1_000);
});
