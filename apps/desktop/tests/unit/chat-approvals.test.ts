import assert from "node:assert/strict";
import { test } from "node:test";
import { isOpenApproval, requiredApprovalId, requiredApprovalIds } from "../../../../packages/features/chat/src/model/approvals.ts";
import { approvalOf } from "../../../../packages/platform-client/src/extension-approvals.ts";
import { approvalLink, keepApprovalLink, takeApprovalLink } from "../../../../packages/session/src/approval-link.ts";

const ID = "0b0f7c1e-3f59-4a53-9c1f-2f7a4d1f0a11";
const OTHER = "1b0f7c1e-3f59-4a53-9c1f-2f7a4d1f0a11";
const mcp = (body: unknown) => ({ isError: true, content: [{ type: "text", text: JSON.stringify(body) }] });

test("solo el código del servidor en el resultado de la herramienta pide aprobación", () => {
  assert.equal(requiredApprovalId(mcp({ code: "approval_required", approval_id: ID })), ID);
  assert.equal(requiredApprovalId({ structuredContent: { error: { code: "approval_required", approval_id: ID.toUpperCase() } } }), ID);
  assert.equal(requiredApprovalId(mcp({ code: "approval_required", approval_id: "../x" })), null);
  assert.equal(requiredApprovalId(mcp({ code: "forbidden", approval_id: ID })), null);
  assert.equal(requiredApprovalId(`approval_required ${ID}`), null);
  assert.equal(requiredApprovalId(undefined), null);
});

test("las del hilo salen sin repetir y en orden; lo que escribe el agente no cuenta", () => {
  const step = (id: string) => ({ paso: { mcpApp: { result: mcp({ code: "approval_required", approval_id: id }) } } });
  const msgs = [step(ID), { texto: `approval_required ${OTHER}` }, step(OTHER), step(ID)] as unknown as Parameters<typeof requiredApprovalIds>[0];
  assert.deepEqual(requiredApprovalIds(msgs), [ID, OTHER]);
});

test("se pinta lo que espera a alguien; lo decidido o vencido, no", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const open = (patch: object) => isOpenApproval(approvalOf({
    approval_id: ID, kind: "delete", status: "pending", can_approve: true, summary: {}, facts: { tool: "x", plugin: { id: "p" } }, ...patch,
  })!, now);
  assert.equal(open({}), true);
  assert.equal(open({ can_approve: false, requires_admin: true }), true);
  assert.equal(open({ status: "approved", use_by: "2026-12-22T12:05:00Z" }), true);
  assert.equal(open({ status: "approved", use_by: "2026-12-22T11:59:00Z" }), false);
  assert.equal(open({ decide_by: "2026-12-22T11:59:00Z" }), false);
  for (const status of ["rejected", "expired", "consumed"]) assert.equal(open({ status }), false);
});

test("el enlace abre su aprobación, o la lista si no trae un id válido", () => {
  const link = (search: string) => approvalLink(new URLSearchParams(search));
  assert.equal(link(`?approval=${ID.toUpperCase()}`), ID);
  assert.equal(link("?approval"), "");
  assert.equal(link("?approval=../../v1/me"), "");
  assert.equal(link("?settings=plan"), undefined);
});

test("el enlace sobrevive al inicio de sesión, que vuelve a la raíz sin query, y se abre una sola vez", () => {
  const store = new Map<string, string>();
  const page = (href: string) => ({
    location: { href },
    history: { state: null, replaceState(_: unknown, __: string, url: string) { this.at = url; }, at: "" },
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  });
  const opened = page(`https://app.danil.ai/?approval=${ID}&settings=plan`);
  keepApprovalLink(opened);
  assert.equal(opened.history.at, "/?settings=plan");
  const back = page("https://app.danil.ai/m/");
  keepApprovalLink(back);
  assert.equal(takeApprovalLink(back), ID);
  assert.equal(takeApprovalLink(back), undefined);
});
