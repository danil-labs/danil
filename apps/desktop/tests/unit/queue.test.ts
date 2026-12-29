import assert from "node:assert/strict";
import test from "node:test";

import { deOtraTarea as fromAnotherTask, contestaALaTerminal as answersTerminal, esDeLaTerminal as isTerminalMessage, inyectable as isInjectable, razonDeRetencion, sobreDeEnvio, type Encolado } from "../../../../packages/ui/src/lib/queue.ts";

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

const queued = (id: string, extra: Partial<Encolado> = {}): Encolado => ({ id, text: `texto ${id}`, provider: "codex", model: null, effort: null, permission_mode: null, attachments: [], ...extra });

test("por qué la cola no sale sola: pregunta, sin despacho, retenida, terminal", () => {
  const free = { pregunta: false, despacha: true, ocupada: false };
  assert.equal(razonDeRetencion([queued("a")], free), null);
  assert.equal(razonDeRetencion([queued("a", { held: true })], free), "motor");
  assert.equal(razonDeRetencion([queued("a", { held: true })], { ...free, pregunta: true }), "pregunta");
  assert.equal(razonDeRetencion([queued("a", { held: true })], { ...free, despacha: false }), "manual");
  assert.equal(razonDeRetencion([queued("a", { text: "!ls" })], free), "terminal");
  assert.equal(razonDeRetencion([queued("a", { text: "!ls" })], { ...free, ocupada: true }), null);
  // Lo que quizá salió no encabeza: se reenvía aparte.
  assert.equal(razonDeRetencion([queued("a", { text: "!ls", uncertain: true }), queued("b")], free), null);
});

test("el sobre de un mensaje de la cola llega entero a send_message", () => {
  assert.deepEqual(sobreDeEnvio(queued("a")), { taskMentions: [], recipients: [], fromAgent: null, fromChannel: null, replyTo: null, hops: null, fromTask: null });
  assert.equal(sobreDeEnvio(queued("a", { agent: "revisor", hops: 2 })).fromAgent, "revisor");
  assert.equal(sobreDeEnvio(queued("a", { hops: 2 })).hops, 2);
});

test("inyectable descarta agentes Steer::Cola, superficies con steer=queue y agentes negados en sinSteer", () => {
  assert.equal(isInjectable(queued("a", { provider: "claude" })), true);
  assert.equal(isInjectable(queued("a", { provider: "codex" })), true);
  assert.equal(isInjectable(queued("a", { provider: "grok" })), true);
  assert.equal(isInjectable(queued("a", { provider: "opencode" })), true);
  assert.equal(isInjectable(queued("a", { provider: "free-router-opencode" })), true);
  assert.equal(isInjectable(queued("a", { provider: "antigravity" })), false);
  assert.equal(isInjectable(queued("a", { provider: "zcode" })), false);
  // La capacidad declarada por el motor en list_surfaces manda sobre un agente desconocido.
  assert.equal(
    isInjectable(queued("a", { provider: "claude" }), {
      provider: "otro-acp",
      surfaces: [{ provider: "otro-acp", capabilities: { steer: "queue" } }],
    }),
    false,
  );
  // El respaldo dinámico (sinSteer) bloquea Steer::Extension cuando un servidor no anunció steering.
  assert.equal(
    isInjectable(queued("a", { provider: "opencode" }), {
      provider: "opencode",
      refused: ["opencode"],
    }),
    false,
  );
});
