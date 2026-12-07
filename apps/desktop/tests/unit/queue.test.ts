import assert from "node:assert/strict";
import test from "node:test";

import { deOtraTarea as fromAnotherTask, contestaALaTerminal as answersTerminal, esDeLaTerminal as isTerminalMessage, inyectable as isInjectable, } from "../../../../packages/ui/src/lib/queue.ts";

const delivery = {
  id: "d1",
  text: "Revisa el acceso",
  provider: "codex",
  model: null,
  effort: null,
  permission_mode: null,
  attachments: [],
  agent: "arquitecto",
  reply_to: { folder: "p", task: "t9" },
  hops: 2,
};

const written = { provider: "claude", model: null, effort: null, permission_mode: null, attachments: [] };

// Lo que mandó otra tarea no entra en el turno vivo desde la ventana:
// `inject_message` no lleva sobre y saldría firmado por la persona. Se ve con
// su remitente y no se edita ni se quita como si fuera suyo.
test("una entrega de otra tarea no se inyecta ni se toma por de la persona", () => {
  const reply = {
    ...written,
    id: "r1",
    text: "Ya subí el arreglo",
    from_task: { folder: "p", task: "2jcp4typ", title: "Arreglo", provider: "claude" },
    hops: 0,
  };
  assert.equal(isInjectable(reply), false);
  assert.equal(fromAnotherTask(reply), true);
  assert.equal(isInjectable(delivery), false);
  assert.equal(fromAnotherTask(delivery), true);
  const telegram = { ...written, id: "c1", text: "hola", channel: "telegram", hops: 1 };
  assert.equal(isInjectable(telegram), false);
  assert.equal(fromAnotherTask(telegram), false, "lo de un canal lo escribió la persona");
  assert.equal(fromAnotherTask({ ...written, id: "a", text: "y revisa esto" }), false);
});

// Un `!` que llegó de otra tarea, de un encargado o de un canal no es de la
// persona: sale como texto para el agente y no se ejecuta.
test("solo se ejecuta el `!` que escribió la persona en su caja", () => {
  assert.equal(isTerminalMessage({ ...written, id: "a", text: "!ls" }), true);
  assert.equal(isTerminalMessage({ ...written, id: "a", text: "ls" }), false);
  assert.equal(isTerminalMessage({ ...delivery, text: "!rm -rf build" }), false);
  assert.equal(isTerminalMessage({ ...written, id: "a", text: "!ls", channel: "Telegram" }), false);
  assert.equal(isTerminalMessage({ ...written, id: "a", text: "!ls", hops: 0 }), false);
});

test("la respuesta automática espera al último comando y a que no venga un mensaje", () => {
  const command = { ...written, id: "s1", text: "!pnpm test" };
  const message = { ...written, id: "m1", text: "¿qué falla?" };
  assert.equal(answersTerminal([], false, true), true);
  assert.equal(answersTerminal([command], false, true), false);
  assert.equal(answersTerminal([message], false, true), false);
  assert.equal(answersTerminal([{ ...written, id: "b1", text: "/compact" }], false, true), false);
  assert.equal(answersTerminal([], true, true), false);
});

// Sin cuenta conectada nadie puede contestar: pedir el turno pintaría un fallo
// bajo un comando que corrió bien. La salida espera al primer mensaje.

// Un `!` no llama a ningún modelo: exigirle superficie lo deja sin correr en
// una app recién instalada, que es donde se escribe primero.
