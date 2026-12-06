/**
 * El traspaso de proveedor en una tarea normal: cuándo se ofrece (el motor es
 * la autoridad) y el orden del envío. Sin pantallas, como la capa de datos.
 *
 *   node --test apps/mobile/scripts/handover.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PROVIDER_HANDOFF_FEATURE } from "@terminus/protocol";
import { failureKey } from "../src/lib/failureNotice.ts";
import { handoverGate, livePending, sendWithHandover } from "../src/lib/handover.ts";

const features = [PROVIDER_HANDOFF_FEATURE];

test("un motor anterior no lo ofrece: sin feature o sin `can_hand_over`", () => {
  assert.equal(handoverGate({ session: { can_hand_over: true }, running: false, features: [], remote: false }).reason, "chat.handover.unsupported");
  assert.equal(handoverGate({ session: {}, running: false, features, remote: false }).reason, "chat.handover.unsupported");
  assert.equal(handoverGate({ session: null, running: false, features, remote: false }).reason, "chat.handover.unsupported");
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

