/**
 * El traspaso de proveedor en una tarea normal: cuándo se ofrece (el motor es
 * la autoridad) y el orden del envío. Sin pantallas, como la capa de datos.
 *
 *   node --test apps/mobile/scripts/handover.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PROVIDER_HANDOFF_FEATURE } from "@danil/protocol";
import { failureKey, mobileErrorStatus } from "../src/lib/failureNotice.ts";
import { HostError } from "../src/lib/hosts.ts";
import { handoverGate, livePending, sendWithHandover } from "../src/lib/handover.ts";

const features = [PROVIDER_HANDOFF_FEATURE];

test("un «no» que consta bloquea: la máquina no lo anuncia, o su motor contesta sin `can_hand_over`", () => {
  assert.equal(handoverGate({ session: { can_hand_over: true }, running: false, features: [], remote: false }).reason, "chat.handover.unsupported");
  assert.equal(handoverGate({ session: null, running: false, features: [], remote: false }).reason, "chat.handover.unsupported");
  assert.equal(handoverGate({ session: {}, running: false, features, remote: false }).reason, "chat.handover.unsupported");
});

test("no saberlo no bloquea: ni lo que anuncia la máquina, ni la tarea sin leer, ni una copia que no lo dice", () => {
  const open = { allowed: true, reason: null };
  assert.deepEqual(handoverGate({ session: { can_hand_over: true }, running: false, features: null, remote: false }), open);
  assert.deepEqual(handoverGate({ session: null, running: false, features, remote: false }), open);
  assert.deepEqual(handoverGate({ session: null, running: false, features: null, remote: false }), open);
  assert.deepEqual(handoverGate({ session: {}, copied: true, running: false, features, remote: false }), open);
});

test("sin saber lo demás, lo que sí consta sigue bloqueando con su motivo", () => {
  assert.equal(handoverGate({ session: { can_hand_over: false, hand_over_blocked: "chat.handover.adopted" }, copied: true, running: false, features: null, remote: false }).reason, "chat.handover.adopted");
  assert.equal(handoverGate({ session: null, running: false, features: null, remote: true }).reason, "chat.handover.unsupported");
  assert.equal(handoverGate({ session: null, running: true, features: null, remote: false }).reason, "chat.handover.busy");
});

test("el turno vivo es «busy» solo si lo demás permite; el motivo del motor manda antes", () => {
  assert.equal(handoverGate({ session: { can_hand_over: true }, running: true, features, remote: false }).reason, "chat.handover.busy");
  assert.equal(handoverGate({ session: { can_hand_over: true }, running: true, features, remote: true }).reason, "chat.handover.unsupported", "una remota no promete un cambio que nunca existirá");
  for (const key of ["chat.handover.handler", "chat.handover.adopted", "chat.handover.fork", "chat.handover.subagent", "chat.handover.child"]) {
    assert.equal(handoverGate({ session: { can_hand_over: false, hand_over_blocked: key }, running: false, features, remote: false }).reason, key);
    assert.equal(handoverGate({ session: { can_hand_over: false, hand_over_blocked: key }, running: true, features, remote: false }).reason, key, "el rechazo permanente gana al turno vivo");
  }
});

test("sin cambio de CLI, o con un `!`, no escribe la intención", async () => {
  const calls: string[] = [];
  const consent = async () => { calls.push("consent"); };
  const send = async () => { calls.push("send"); return true; };
  await sendWithHandover({ shell: false, pending: "claude", from: "claude", to: "claude", consent, send });
  await sendWithHandover({ shell: true, pending: "codex", from: "claude", to: "codex", consent, send });
  assert.deepEqual(calls, ["send", "send"]);
});

test("el pendiente vive solo en su tarea y mientras el CLI siga siendo el de origen", () => {
  const pending = { to: "codex", from: "claude", task: "vm/w/f/1" };
  assert.equal(livePending(pending, "vm/w/f/1", "claude"), pending, "quieto en su origen");
  assert.equal(livePending(pending, "vm/w/f/1", null), pending, "la lectura aún no llegó");
  assert.equal(livePending(pending, "vm/w/f/1", "codex"), null, "ya se aplicó");
  assert.equal(livePending(pending, "vm/w/f/1", "opencode"), null, "otro cliente cambió el CLI");
  assert.equal(livePending(pending, "vm/w/f/2", "claude"), null, "otra tarea, aunque el CLI coincida");
});


test("sin saber aún con qué CLI sigue la tarea, el cambio elegido pide su consentimiento antes del mensaje", async () => {
  const calls: string[] = [];
  await sendWithHandover({ shell: false, pending: "codex", from: null, to: "codex", consent: async (to) => { calls.push(`consent ${to}`); }, send: async () => { calls.push("send"); } });
  assert.deepEqual(calls, ["consent codex", "send"]);
});

test("un pendiente elegido sin conocer el CLI de origen lo toma de la primera lectura, o cae si ya es ese", () => {
  const pending = { to: "codex", from: null, task: "vm/w/f/1" };
  assert.equal(livePending(pending, "vm/w/f/1", null), pending);
  assert.deepEqual(livePending(pending, "vm/w/f/1", "antigravity"), { to: "codex", from: "antigravity", task: "vm/w/f/1" });
  assert.equal(livePending(pending, "vm/w/f/1", "codex"), null);
});

test("si el motor niega el cambio, el mensaje no sale con ningún agente", async () => {
  let sent = 0;
  await assert.rejects(sendWithHandover({ shell: false, pending: "codex", from: "antigravity", to: "codex", consent: async () => { throw new Error("chat.handover.adopted"); }, send: async () => { sent++; } }), /adopted/);
  assert.equal(sent, 0);
});

test("el rechazo del motor se dice con su motivo, no con la frase general", () => {
  const say = { hasKey: (key: string) => key.startsWith("chat.handover."), translate: (key: string) => key };
  for (const code of ["command_failed", "operation_failed"]) {
    const status = mobileErrorStatus(new HostError(code, { what: { clave: "chat.handover.fork" }, detail: "" }), { lang: "es" }, say);
    assert.deepEqual([status.what, status.action, status.clase], ["chat.handover.fork", undefined, "error"]);
  }
  const other = mobileErrorStatus(new HostError("command_failed", { what: { clave: "chat.otra" }, detail: "" }), { lang: "es" }, say);
  assert.deepEqual(other.what, { clave: "shell.service.failed" });
});
