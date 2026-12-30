/**
 * «Mandar ahora» negado y la cola de cada tarea (`src/lib/steer.ts`), como la
 * ventana (`apps/desktop/tests/unit/chat-steer-refused.test.mjs`).
 *
 *   node --test apps/mobile/scripts/steer.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HostError } from "../src/lib/hosts.ts";
import { ACCEPTANCE_UNKNOWN, QueueMemory, SteerMemory, canSteer, nextQueued, promote, steerNotice, steerRefusal, taskBusy } from "../src/lib/steer.ts";

const failure = (what: unknown, detail?: string) => new HostError("command_failed", { what, detail });

test("el rechazo de OpenCode no se dice crudo: la clave del ejecutor da la frase del catálogo", () => {
  // OpenCode 2.x rechaza el segundo prompt: el ejecutor no sabe si entró.
  assert.equal(steerRefusal(new HostError("command_failed", ACCEPTANCE_UNKNOWN)), "unconfirmed");
  assert.equal(steerRefusal(failure("chat.steer.failed", ACCEPTANCE_UNKNOWN)), "unconfirmed");
  assert.equal(steerRefusal(failure({ clave: "chat.steer.unsupported" })), "unsupported");
  assert.equal(steerNotice("unconfirmed"), "chat.steer.unconfirmed");
  assert.equal(steerNotice("unsupported"), "chat.steer.unsupported");
  // Las dos frases existen en el catálogo compartido: `w()` no deja la clave en pantalla.
  const words = ["words.ts", "words-en.ts"].map((f) => readFileSync(new URL(`../../../packages/ui/src/${f}`, import.meta.url), "utf8")).join("\n");
  for (const key of ["chat.steer.unsupported", "chat.steer.unconfirmed", "chat.queue.stop_and_send", "chat.mode.next_turn_hint", "chat.failure.retry"]) {
    assert.equal(words.split(`"${key}":`).length - 1, 2, `${key} en es y en`);
  }
});

test("el turno que cierra deja el mensaje en la cola; el ya entregado sale de ella; lo demás es un fallo", () => {
  assert.equal(steerRefusal(failure({ clave: "chat.steer.not_running" })), "later");
  assert.equal(steerRefusal(failure("chat.steer.stopping")), "later");
  assert.equal(steerRefusal(failure({ clave: "chat.steer.delivered" })), "delivered");
  assert.equal(steerRefusal(new HostError("machine_timeout", "VM")), null);
  assert.equal(steerRefusal(new Error("boom")), null);
});

test("negado una vez, no se vuelve a ofrecer «Mandar ahora» con ese agente en esa máquina ni se repite el aviso", () => {
  const memory = new SteerMemory();
  assert.equal(memory.refuses("mac", "opencode-zen"), false);
  assert.equal(memory.refuse("mac", "opencode-zen"), true);
  assert.equal(memory.refuse("mac", "opencode-zen"), false);
  assert.equal(memory.refuses("mac", "opencode-zen"), true);
  // Otra máquina puede tener otro CLI; otro agente sí recibe a medias.
  assert.equal(memory.refuses("vm", "opencode-zen"), false);
  assert.equal(memory.refuses("mac", "claude"), false);
  assert.equal(memory.refuses(null, "opencode-zen"), false);
});

test("canSteer desactiva «Mandar ahora» de raíz en Steer::Cola y mantiene respaldo dinámico para Steer::Extension", () => {
  const memory = new SteerMemory();
  assert.equal(canSteer("mac", "antigravity", memory), false);
  assert.equal(canSteer("mac", "zcode", memory), false);
  assert.equal(
    canSteer("mac", "custom-acp", memory, [{ provider: "custom-acp", capabilities: { steer: "queue" } }]),
    false,
  );
  assert.equal(canSteer("mac", "claude", memory), true);
  assert.equal(canSteer("mac", "codex", memory), true);
  assert.equal(canSteer("mac", "grok", memory), true);
  assert.equal(canSteer("mac", "opencode", memory), true);
  assert.equal(canSteer("mac", "free-router-opencode", memory), true);
  memory.refuse("mac", "opencode");
  assert.equal(canSteer("mac", "opencode", memory), false);
  assert.equal(canSteer("vm", "opencode", memory), true);
});

test("la cola de una tarea sobrevive a salir de la pantalla mientras la app corre", () => {
  const memory = new QueueMemory();
  const key = QueueMemory.key("mac", "w1", "t1");
  assert.equal(key, "mac/w1/t1");
  assert.equal(QueueMemory.key("mac", "w1", null), null);
  const items = [{ id: "a", text: "uno", attachments: [] }, { id: "b", text: "dos", attachments: ["/x.png"] }];
  memory.set(key, items);
  assert.deepEqual(memory.get(key), items);
  assert.deepEqual(memory.get(QueueMemory.key("mac", "w1", "t2")), []);
  memory.set(key, []);
  assert.deepEqual(memory.get(key), []);
  // Sin tarea (la tarea nueva) no se guarda nada.
  memory.set(null, items);
  assert.deepEqual(memory.get(null), []);
});

test("un envío de la cola que no se puede repetir a ciegas: fuera si quedó escrito, a la vista y quieto si no se sabe", () => {
  const memory = new QueueMemory();
  const key = QueueMemory.key("mac", "w1", "t1");
  const seen: (readonly { id: string; held?: boolean }[])[] = [];
  memory.watch(key, (items) => seen.push(items));
  memory.set(key, [{ id: "a", text: "uno", attachments: [] }, { id: "b", text: "dos", attachments: [] }]);
  assert.equal(memory.settle(key, "zz", true), false, "lo mandado desde el cuadro no está en la cola");
  assert.equal(memory.settle(key, "a", false), true);
  assert.equal(memory.get(key)[0].text, "uno", "no se pierde");
  assert.equal(nextQueued(memory.get(key))?.id, "b", "el siguiente no espera por él, y él no sale solo");
  assert.equal(memory.settle(key, "b", true), true);
  assert.deepEqual(memory.get(key).map((item) => item.id), ["a"]);
  assert.equal(nextQueued(memory.get(key)), undefined, "tampoco al volver a la pantalla");
  assert.equal(seen.length, 2);
});

test("«Detener y enviar» pone el elegido primero y el resto conserva su orden", () => {
  const items = [{ id: "a", text: "1", attachments: [] }, { id: "b", text: "2", attachments: [] }, { id: "c", text: "3", attachments: [] }];
  assert.deepEqual(promote(items, "c").map((q) => q.id), ["c", "a", "b"]);
  assert.deepEqual(promote(items, "zz").map((q) => q.id), ["a", "b", "c"]);
});

test("la tarea ocupada no es un fallo: el mensaje espera en la cola", () => {
  const busy = "executor_session_admission_busy";
  assert.equal(taskBusy(new HostError("command_failed", busy)), true);
  assert.equal(taskBusy(failure(busy)), true);
  assert.equal(taskBusy(failure({ clave: "history.error.busy" })), true);
  assert.equal(taskBusy({ code: "command_failed", detail: "history.error.busy", message_key: "history.error.busy", status_class: "error" }), true, "tal como lo manda la máquina");
  assert.equal(taskBusy(failure({ clave: "chat.error.client_message_in_progress" })), true);
  assert.equal(taskBusy(new HostError("machine_timeout", "VM")), false);
  assert.equal(taskBusy(new Error("boom")), false);
});

test("un aviso entra desde fuera al cuadro montado, detrás de lo que había, y una sola vez", () => {
  const memory = new QueueMemory();
  const key = QueueMemory.key("mac", "w1", "t1");
  const seen: string[][] = [];
  memory.set(key, [{ id: "a", text: "uno", attachments: [] }]);
  const stop = memory.watch(key, (items) => seen.push(items.map((item) => item.id)));
  const notice = { id: "approval-1-approve", text: "aprobé", attachments: [] };
  assert.equal(memory.push(key, notice), true);
  assert.equal(memory.push(key, notice), true);
  assert.deepEqual(seen, [["a", "approval-1-approve"]]);
  stop();
  memory.push(key, { ...notice, id: "otra" });
  assert.equal(seen.length, 1);
  assert.deepEqual(memory.get(key).map((item) => item.id), ["a", "approval-1-approve", "otra"], "sin cuadro, queda guardado para cuando vuelva");
  assert.equal(memory.push(null, notice), false);
});
