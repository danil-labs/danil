import assert from "node:assert/strict";
import test from "node:test";
import { approvalOf, approvalView, decideApproval, getApproval, listApprovals } from "../src/extension-approvals.ts";

const ID = "0b9f3c1e-6a52-4c0e-9d1b-3f6f0a7f2c11";
const base = {
  approval_id: ID,
  kind: "delete",
  status: "pending",
  summary: { title: { es: "Borrar el canal Ventas", en: "Delete channel Ventas" }, where: { es: "Mensajería de Acme" }, loses: { es: "Todo el historial" } },
  facts: {
    tool: "messaging_channel_delete",
    plugin: { id: "ai.danil.messaging", name: "Mensajería", tier: "first_party" },
    object: { type: "channel", id: "ch_1", name: "Ventas", name_verified: true },
    arguments_preview: [{ name: "channel_id", value: "ch_1" }],
  },
  agent_note: "Ya no se usa",
  origin: { machine_id: "m_1", task_id: "task1234", workspace_id: "101" },
  can_approve: true,
  requires_admin: false,
  decide_by: "2026-12-23T00:00:00Z",
  use_by: null,
};
const NOW = Date.parse("2026-12-22T12:00:00Z");

test("lee la aprobación con sus hechos", () => {
  const approval = approvalOf(base)!;
  assert.equal(approval.facts.tool, "messaging_channel_delete");
  assert.deepEqual(approval.summary.title, { es: "Borrar el canal Ventas", en: "Delete channel Ventas" });
  assert.equal(approval.facts.object?.name_verified, true);
});

test("sin herramienta, plugin, id o estado válido no hay nada que aprobar", () => {
  assert.equal(approvalOf({ ...base, facts: { ...base.facts, tool: "" } }), null);
  assert.equal(approvalOf({ ...base, facts: { ...base.facts, plugin: {} } }), null);
  assert.equal(approvalOf({ ...base, approval_id: "../x" }), null);
  assert.equal(approvalOf({ ...base, status: "maybe" }), null);
});

test("un kind desconocido se conserva como genérico y can_approve nunca se supone", () => {
  const approval = approvalOf({ ...base, kind: "rotate_key", can_approve: "yes", summary: null })!;
  assert.equal(approval.kind, "other");
  assert.equal(approval.can_approve, false);
  assert.equal(approval.summary.title, null);
});

test("un nombre no puede traer saltos, caracteres de dirección ni largo sin tope", () => {
  const object = { ...base.facts.object, name: `Ventas\n\u202eodarbob ${"x".repeat(900)}` };
  const name = approvalOf({ ...base, facts: { ...base.facts, object } })!.facts.object!.name!;
  assert.doesNotMatch(name, /[\n\u202e]/);
  assert.equal(name.length, 280);
});

test("qué ofrece la tarjeta según estado, permiso y plazos", () => {
  const view = (patch: object) => approvalView(approvalOf({ ...base, ...patch })!, NOW);
  assert.equal(view({}), "decide");
  assert.equal(view({ decide_by: "2026-12-22T11:59:59Z" }), "expired");
  assert.equal(view({ can_approve: false }), "waiting_other");
  assert.equal(view({ can_approve: false, requires_admin: true }), "waiting_admin");
  assert.equal(view({ status: "approved", use_by: "2026-12-22T12:05:00Z" }), "continue");
  assert.equal(view({ status: "approved", use_by: "2026-12-22T11:00:00Z" }), "expired");
  assert.equal(view({ status: "consumed" }), "consumed");
  assert.equal(view({ status: "rejected" }), "rejected");
});

type Call = { method: string; path: string; body: unknown; key: string | undefined };
function desk(status: number, body: unknown) {
  const calls: Call[] = [];
  const deskFetch = async (method: string, path: string, sent?: unknown, key?: string) => {
    calls.push({ method, path, body: sent, key });
    return { status, body };
  };
  return { calls, deps: { origin: "", deskFetch } as never };
}

test("lista por tarea y descarta lo ilegible", async () => {
  const { calls, deps } = desk(200, { items: [base, { approval_id: "x" }] });
  const items = await listApprovals({ taskId: "task1234" }, {}, deps);
  assert.equal(calls[0].path, "/v1/extensions/approvals?task_id=task1234");
  assert.deepEqual(items.map((item) => item.approval_id), [ID]);
});

test("el importe es el que escribió el servidor: los centavos no se muestran como pesos", () => {
  const amount = (value: object) => approvalOf({ ...base, summary: { ...base.summary, amount: value } })!.summary.amount;
  assert.equal(amount({ value: 15000, currency: "MXN", display: "$150.00 MXN" }), "$150.00 MXN");
  assert.equal(amount({ value: 15000, currency: "MXN" }), null);
});

test("decidir manda :approve o :reject con Idempotency-Key, y un id ajeno a la forma no sale a la red", async () => {
  const { calls, deps } = desk(200, {});
  await decideApproval(ID, "approve", {}, deps);
  await decideApproval(ID, "reject", {}, deps);
  assert.deepEqual(calls.map((c) => [c.method, c.path]), [["POST", `/v1/extensions/approvals/${ID}:approve`], ["POST", `/v1/extensions/approvals/${ID}:reject`]]);
  assert.ok(calls.every((c) => c.key));
  assert.notEqual(calls[0].key, calls[1].key);
  await assert.rejects(decideApproval("../../identity/logout", "approve", {}, deps));
  assert.equal(calls.length, 2);
});

test("el 409 de otra persona llega con su código", async () => {
  const { deps } = desk(409, { code: "approval_already_decided" });
  await assert.rejects(decideApproval(ID, "approve", {}, deps), (error: { code?: string; status?: number }) => error.code === "approval_already_decided" && error.status === 409);
});

test("lee una sola, suelta o envuelta", async () => {
  assert.equal((await getApproval(ID, {}, desk(200, base).deps)).approval_id, ID);
  assert.equal((await getApproval(ID, {}, desk(200, { approval: base }).deps)).approval_id, ID);
});
