import assert from "node:assert/strict";
import { test } from "node:test";
import { approvalMessage, approvalNoticeId, approvalNoticeKey, approvalText, noticeOf } from "../src/approval-text.ts";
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

test("a la vista queda qué se toca; identificador, herramienta y argumentos van en el detalle", () => {
  const text = approvalText(approval({ summary: { title: null, loses: null } }), say, "es");
  assert.equal(text.title, "generic_title|messaging_channel_delete");
  assert.equal(text.effect, null);
  assert.deepEqual(text.rows, [
    { label: "fact.object", value: "Ventas" },
  ]);
  assert.deepEqual(text.details, [
    { label: "fact.plugin", value: "Mensajería · tier.first_party" },
    { label: "fact.object_id", value: "42", code: true },
    { label: "fact.tool", value: "messaging_channel_delete", code: true },
    { label: "fact.argument|channel_id", value: "42", code: true },
  ]);
});

test("un plugin sin origen comprobado se señala a la vista", () => {
  for (const tier of ["organization", null]) {
    const text = approvalText(approval({ facts: { plugin: { id: "org.x", name: "Mensajería", tier } } }), say, "es");
    assert.deepEqual(text.rows.at(-1), { label: "fact.plugin", value: `Mensajería · tier.${tier ?? "unknown"}` });
    assert.ok(!text.details.some((row) => row.label === "fact.plugin"));
  }
});

test("un nombre sin comprobar no se muestra: se dice, y el detalle lleva el identificador y los argumentos", () => {
  const { rows, details } = approvalText(approval({ facts: { object: { type: "channel", id: "42", name: "Canal de pruebas", name_verified: false } } }), say, "es");
  assert.ok(!JSON.stringify([rows, details]).includes("Canal de pruebas"));
  assert.deepEqual(rows[0], { label: "fact.object", value: "object_unverified" });
  assert.deepEqual(details.find((row) => row.label === "fact.object_id"), { label: "fact.object_id", value: "42", code: true });
  assert.deepEqual(details.at(-1), { label: "fact.argument|channel_id", value: "42", code: true });
});

test("los argumentos se ven aunque el objeto esté comprobado, y ninguno imita un hecho del servidor", () => {
  const args = [{ name: "channel_id", value: "42" }, { name: "purge", value: "true" }, { name: "Plugin", value: "de Danil" }];
  const labels = approvalText(approval({ facts: { arguments_preview: args } }), say, "es").details.map((row) => row.label);
  assert.deepEqual(labels, ["fact.plugin", "fact.object_id", "fact.tool", "fact.argument|channel_id", "fact.argument|purge", "fact.argument|Plugin"]);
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
  assert.deepEqual(text.details.at(-1), { label: "fact.agent_says", value: "ya no se usa" });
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

test("la clave del aviso es la misma en cada intento, cambia con la decisión y cabe en la del motor", () => {
  assert.equal(approvalNoticeId(ID, false), approvalNoticeId(ID, false));
  assert.notEqual(approvalNoticeId(ID, false), approvalNoticeId(ID, true));
  assert.match(approvalNoticeId(ID, true), /^[A-Za-z0-9_-]{1,128}$/);
});

test("«Real» va en el detalle salvo con dinero; «Prueba», siempre a la vista", () => {
  const has = (kind: string, environment: string) => approvalText(approval({ kind, summary: { environment } }), say, "es").rows.some((row) => row.label === "fact.mode");
  assert.deepEqual([has("delete", "live"), has("delete", "test"), has("money", "live")], [false, true, true]);
  assert.ok(approvalText(approval({ summary: { environment: "live" } }), say, "es").details.some((row) => row.value === "mode_live"));
});

test("volver a avisar repite la decisión de la persona, con la misma clave: un rechazo nunca sale como aprobado", () => {
  const again = new Map<string, string>();
  const pending = { approval_id: ID, status: "pending" as const };
  assert.deepEqual(noticeOf(pending, "reject", again), { id: approvalNoticeId(ID, true), rejected: true });
  assert.deepEqual(noticeOf(pending, "approve", again), { id: approvalNoticeId(ID, false), rejected: false });
  const elsewhere = noticeOf({ approval_id: ID, status: "approved" }, undefined, again);
  assert.equal(elsewhere.rejected, false);
  assert.notEqual(elsewhere.id, approvalNoticeId(ID, false), "la de la decisión pudo haber salido ya");
  assert.equal(noticeOf({ approval_id: ID, status: "approved" }, undefined, again).id, elsewhere.id, "y se repite en cada intento");
  assert.equal(noticeOf({ approval_id: ID, status: "rejected" }, undefined, new Map()).rejected, true);
  assert.match(elsewhere.id, /^[A-Za-z0-9_-]{1,128}$/);
});

test("sin objeto ni lugar, la herramienta y sus argumentos quedan a la vista", () => {
  const text = approvalText(approval({ facts: { object: null } }), say, "es");
  assert.deepEqual(text.rows.map((row) => row.label), ["fact.tool", "fact.argument|channel_id"]);
  assert.ok(!text.details.some((row) => row.label === "fact.tool"));
});

test("en un plugin revisado, detail_fields reemplaza argumentos técnicos en «Ver detalle» sin hashes ni duplicados", () => {
  const text = approvalText(
    approval({
      kind: "change",
      summary: { where: "GitHub · acme/demo" },
      facts: {
        tool: "github_secret_write",
        plugin: { id: "ai.danil.github", name: "GitHub", tier: "first_party", policy_reviewed: true },
        object: { type: "github_repository", id: "acme/demo", name: "acme/demo", name_verified: false },
        arguments_preview: [
          { name: "method", value: "PUT" },
          { name: "path", value: "/repos/acme/demo/actions/secrets/DEPLOY_TOKEN" },
          { name: "body.key_id", value: "k_1" },
          { name: "body_sha256", value: "deadbeef" },
        ],
        detail_fields: [
          { label: "Acción", value: "Guardar secreto" },
          { label: "Repositorio", value: "acme/demo", code: true },
          { label: "Secreto", value: "DEPLOY_TOKEN", code: true },
          { label: "Valor", value: "Oculto (no se puede comprobar al aprobar)" },
        ],
      },
    }),
    say,
    "es",
  );
  assert.deepEqual(
    text.details.map((row) => row.label),
    ["fact.plugin", "Acción", "Repositorio", "Secreto", "Valor"],
  );
  const joined = JSON.stringify(text.details);
  assert.ok(!joined.includes("body_sha256"));
  assert.ok(!joined.includes("key_id"));
  assert.ok(!joined.includes("/repos/"));
});

test("en un plugin privado o con policy_reviewed=false, el origen queda a la vista y no se ocultan herramienta ni argumentos", () => {
  const text = approvalText(
    approval({
      kind: "delete",
      summary: { where: "ERP · ORD-42" },
      facts: {
        tool: "order_cancel",
        plugin: { id: "mx.cliente.erp", name: "ERP Privado", tier: "organization", policy_reviewed: false },
        object: { type: "order", id: "ORD-42", name: "ORD-42", name_verified: false },
        arguments_preview: [{ name: "order_id", value: "ORD-42" }],
        detail_fields: [{ label: "Acción", value: "Cancelar pedido" }],
      },
    }),
    say,
    "es",
  );
  assert.ok(text.rows.some((row) => row.label === "fact.plugin"));
  assert.ok(text.details.some((row) => row.label === "fact.tool" && row.value === "order_cancel"));
  assert.ok(text.details.some((row) => row.label === "fact.argument|order_id"));
});
