import assert from "node:assert/strict";
import { test } from "node:test";
import { approvalMessage, approvalNoticeKey, approvalText } from "../src/approval-text.ts";
import { approvalOf } from "../src/extension-approvals.ts";

const ID = "0b0f7c1e-3f59-4a53-9c1f-2f7a4d1f0a11";
const say = (key: string, vars: Record<string, string> = {}) => [key.replace("chat.approval.", ""), ...Object.values(vars)].join("|");
const approval = (over: { summary?: object; facts?: object; kind?: string; agent_note?: string } = {}) => approvalOf({
  approval_id: ID, kind: over.kind ?? "delete", status: "pending", can_approve: true, agent_note: over.agent_note,
  summary: { title: { es: "Borrar el canal", en: "Delete the channel" }, loses: { es: "sus conversaciones", en: "its conversations" }, ...over.summary },
  facts: {
    tool: "messaging_channel_delete", plugin: { id: "ai.danil.messaging", name: "Mensajería", tier: "first_party" },
    object: { type: "channel", id: "42", name: "Ventas", name_verified: true },
    arguments_preview: [{ name: "channel_id", value: "42" }], ...over.facts,
  },
})!;

test("los hechos se muestran siempre, aunque el plugin no traiga resumen", () => {
  const text = approvalText(approval({ summary: { title: null, loses: null } }), say, "es");
  assert.equal(text.title, "generic_title|messaging_channel_delete");
  assert.equal(text.effect, null);
  assert.deepEqual(text.rows, [
    { label: "fact.object", value: "Ventas (42)" },
    { label: "fact.plugin", value: "Mensajería · tier.first_party" },
    { label: "fact.tool", value: "messaging_channel_delete", code: true },
    { label: "fact.argument|channel_id", value: "42", code: true },
  ]);
});

test("un nombre sin comprobar no se muestra: van el identificador y los argumentos", () => {
  const rows = approvalText(approval({ facts: { object: { type: "channel", id: "42", name: "Canal de pruebas", name_verified: false } } }), say, "es").rows;
  assert.ok(!JSON.stringify(rows).includes("Canal de pruebas"));
  assert.deepEqual(rows[0], { label: "fact.object", value: "object_unverified|42" });
  assert.deepEqual(rows.at(-1), { label: "fact.argument|channel_id", value: "42", code: true });
});

test("los argumentos se ven aunque el objeto esté comprobado, y ninguno imita un hecho del servidor", () => {
  const args = [{ name: "channel_id", value: "42" }, { name: "purge", value: "true" }, { name: "Plugin", value: "de Danil" }];
  const labels = approvalText(approval({ facts: { arguments_preview: args } }), say, "es").rows.map((row) => row.label);
  assert.deepEqual(labels, ["fact.object", "fact.plugin", "fact.tool", "fact.argument|channel_id", "fact.argument|purge", "fact.argument|Plugin"]);
});

test("el importe nunca desaparece ni confunde centavos con pesos; el modo se dice", () => {
  const row = (amount: object, label: string, environment = "live") => approvalText(approval({ kind: "money", summary: { amount, environment } }), say, "es-MX").rows.find((r) => r.label === label)?.value;
  assert.equal(row({ value: 15000, currency: "MXN", display: "$150.00 MXN" }, "fact.amount"), "$150.00 MXN");
  assert.match(row({ value: 15000, currency: "MXN" }, "fact.amount")!, /150\.00/);
  assert.match(row({ value: 15000, currency: "JPY" }, "fact.amount")!, /15,000/);
  assert.equal(row({ value: 1, currency: "MXN" }, "fact.mode"), "mode_live");
  assert.equal(row({ value: 1, currency: "MXN" }, "fact.mode", "otro"), undefined);
  assert.equal(row({ value: 1, currency: "MXN" }, "fact.mode", "test"), "mode_test");
});

test("lo que dice el agente va aparte y marcado como suyo; la lengua elige el texto del autor", () => {
  const text = approvalText(approval({ agent_note: "ya no se usa" }), say, "en");
  assert.equal(text.title, "Delete the channel");
  assert.equal(text.effect, "loses|its conversations");
  assert.deepEqual(text.rows.at(-1), { label: "fact.agent_says", value: "ya no se usa" });
  assert.equal(approvalText(approval({ kind: "send" }), say, "es").effect, "effect|sus conversaciones");
});

test("un rechazo conocido es aviso; lo demás, fallo", () => {
  assert.equal(approvalNoticeKey({ code: "approval_already_decided" }), "chat.approval.error.approval_already_decided");
  for (const other of [{ code: "internal" }, new Error("x"), null, undefined, "approval_expired"]) assert.equal(approvalNoticeKey(other), null);
});

test("el aviso a la tarea lleva el id y distingue aprobar de rechazar", () => {
  assert.equal(approvalMessage(ID, false, say), `message.approve|${ID}`);
  assert.equal(approvalMessage(ID, true, say), `message.reject|${ID}`);
});
