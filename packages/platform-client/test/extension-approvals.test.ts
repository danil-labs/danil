import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { approvalOf, approvalView, decideApproval, findApproval, getApproval, listApprovals, taskApprovals } from "../src/extension-approvals.ts";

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

test("reconoce kind=change y un kind desconocido se conserva como genérico y can_approve nunca se supone", () => {
  const change = approvalOf({ ...base, kind: "change" })!;
  assert.equal(change.kind, "change");
  const approval = approvalOf({ ...base, kind: "rotate_key", can_approve: "yes", summary: null })!;
  assert.equal(approval.kind, "other");
  assert.equal(approval.can_approve, false);
  assert.equal(approval.summary.title, null);
});

test("un nombre no puede traer saltos, caracteres de dirección ni largo sin tope", () => {
  const object = { ...base.facts.object, name: `Ventas\n\u202eodarbob\u061c\u{e0041} ${"x".repeat(900)}` };
  const name = approvalOf({ ...base, facts: { ...base.facts, object } })!.facts.object!.name!;
  assert.doesNotMatch(name, /[\n\u202e\u061c\u{e0041}]/u);
  assert.equal(name.length, 280);
});

test("qué ofrece la tarjeta según estado, permiso y plazos", () => {
  const view = (patch: object) => approvalView(approvalOf({ ...base, ...patch })!, NOW);
  assert.equal(view({}), "decide");
  assert.equal(view({ decide_by: "2026-12-22T11:59:59Z" }), "expired");
  assert.equal(view({ can_approve: false }), "waiting_other");
  assert.equal(view({ can_approve: false, requires_admin: true }), "waiting_admin");
  assert.equal(view({ status: "approved", can_approve: false, use_by: "2026-12-22T12:05:00Z" }), "continue");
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

test("lista por tarea, pagina y descarta lo ilegible", async () => {
  const { calls, deps } = desk(200, { items: [base, { approval_id: "x" }], next_cursor: "c2" });
  const { items, nextCursor } = await listApprovals({ taskId: "task1234" }, {}, deps);
  assert.equal(calls[0].path, "/v1/extensions/approvals?task_id=task1234&limit=50");
  assert.equal(nextCursor, "c2");
  await listApprovals({ status: "pending", cursor: nextCursor }, {}, deps);
  assert.equal(calls[1].path, "/v1/extensions/approvals?status=pending&limit=50&cursor=c2");
  assert.deepEqual(items.map((item) => item.approval_id), [ID]);
});

test("lee el importe con su moneda; sin moneda válida no hay importe", () => {
  const amount = (value: object) => approvalOf({ ...base, summary: { ...base.summary, amount: value } })!.summary.amount;
  assert.deepEqual(amount({ value: 15000, currency: "MXN", display: "$150.00 MXN" }), { value: 15000, currency: "MXN", display: "$150.00 MXN" });
  assert.deepEqual(amount({ value: 15000, currency: "MXN" }), { value: 15000, currency: "MXN", display: null });
  assert.equal(amount({ value: 15000, currency: "pesos" }), null);
});

/** Un servidor por contexto: `answers` da la respuesta de cada `X-Danil-Session` o ruta. */
function edge(answer: (path: string, session: string | null) => [number, unknown]) {
  const calls: string[] = [];
  const fetcher = async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const session = new Headers(init.headers).get("X-Danil-Session");
    calls.push(`${session ?? "-"} ${url.pathname}${url.search}`);
    const [status, body] = answer(url.pathname, session);
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  return { calls, deps: { origin: "https://edge.example", fetcher } as never };
}

test("el enlace de otra organización se busca en las demás: ni 403 ni 404 cortan la búsqueda", async () => {
  const { calls, deps } = edge((_, session) => session === "ctx_uno" ? [403, { code: "organization_access_denied" }] : session === "ctx_dos" ? [404, { code: "approval_not_found" }] : [200, base]);
  const found = await findApproval(ID, [{ context: "ctx_uno" }, { context: "ctx_dos" }, { context: "ctx_tres" }], deps);
  assert.equal(found?.scope.context, "ctx_tres");
  assert.equal(calls.length, 3);
  assert.equal(await findApproval(ID, [{ context: "ctx_uno" }], deps), null);
  await assert.rejects(findApproval(ID, [{ context: "ctx_x" }], edge(() => [503, { code: "unavailable" }]).deps));
});

test("una decidida ya no sale en la lista: se lee aparte para decir en qué quedó", async () => {
  const { calls, deps } = edge((path) => path.endsWith("/approvals") ? [200, { items: [] }] : [200, { ...base, status: "rejected", can_approve: false }]);
  assert.deepEqual((await taskApprovals("task1234", [ID], {}, deps)).map((item) => item.status), ["rejected"]);
  assert.equal(calls.length, 2);
  assert.deepEqual(await taskApprovals("task1234", [], {}, deps), []);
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

test("si la respuesta se pierde, la decisión guardada vale y la contraria no", async () => {
  const lost = (status: string) => ({ origin: "", deskFetch: async (method: string) => (method === "POST" ? { status: 502, body: {} } : { status: 200, body: { approval: { ...base, status } } }) }) as never;
  await decideApproval(ID, "approve", {}, lost("approved"));
  await assert.rejects(decideApproval(ID, "approve", {}, lost("pending")));
  await assert.rejects(decideApproval(ID, "reject", {}, lost("approved")));
});

test("lee una sola, suelta o envuelta", async () => {
  assert.equal((await getApproval(ID, {}, desk(200, base).deps)).approval_id, ID);
  assert.equal((await getApproval(ID, {}, desk(200, { approval: base }).deps)).approval_id, ID);
});

// Ejemplos normativos de `danil-contracts` (contract/connectors-v1/PIN).
test("cada ejemplo del contrato se lee y ofrece lo que le toca", () => {
  const dir = new URL("../contract/connectors-v1/approvals/", import.meta.url);
  const views = Object.fromEntries(readdirSync(dir).map((file) => {
    const raw = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    const approval = approvalOf(raw);
    assert.ok(approval, file);
    assert.equal(approval.facts.arguments_preview.length, raw.facts.arguments_preview.length, file);
    return [file.replace(".json", ""), approvalView(approval, Date.parse(raw.decided_at ?? raw.created_at) + 1000)];
  }));
  assert.deepEqual(views, {
    "decided-by-other": "continue",
    "generic-unverified": "decide",
    "kind-delete": "decide",
    "kind-money": "decide",
    "kind-send": "decide",
    "requires-admin": "waiting_admin",
    "status-approved-unused": "continue",
    "status-expired": "expired",
  });
});

test("lee facts.detail_fields (tope 12, sin caracteres de control) y facts.plugin.policy_reviewed", () => {
  const many = Array.from({ length: 15 }, (_, i) => ({
    label: `Campo\u202e ${i}`,
    value: `Valor\n${i}`,
    code: i === 0,
  }));
  const parsed = approvalOf({
    ...base,
    kind: "change",
    facts: {
      ...base.facts,
      plugin: { ...base.facts.plugin, policy_reviewed: false },
      detail_fields: [...many, { label: "", value: "omitido" }],
    },
  });
  assert.ok(parsed);
  assert.equal(parsed.kind, "change");
  assert.equal(parsed.facts.plugin.policy_reviewed, false);
  assert.equal(parsed.facts.detail_fields?.length, 12);
  assert.deepEqual(parsed.facts.detail_fields?.[0], { label: "Campo 0", value: "Valor 0", code: true });
  assert.deepEqual(parsed.facts.detail_fields?.[1], { label: "Campo 1", value: "Valor 1" });
});
