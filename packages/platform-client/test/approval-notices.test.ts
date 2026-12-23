import assert from "node:assert/strict";
import { test } from "node:test";
import { createUntoldNotices, noticeScope } from "../src/approval-notices.ts";
import { approvalMessage, approvalNoticeId, noticeOf } from "../src/approval-text.ts";
import type { Approval, ApprovalStatus } from "../src/extension-approvals.ts";

const A = "a1000001-0000-4000-8000-000000000001";
const B = "b1000001-0000-4000-8000-000000000001";
const T0 = Date.parse("2026-12-22T12:00:00Z");
const scope = noticeScope("ctx_acme", "task1234");
const read = (id: string, status: ApprovalStatus, use_by: string | null = null) => ({ approval_id: id, status, can_approve: false, requires_admin: false, decide_by: null, use_by }) as Approval;

function setup(saved: string | null = null) {
  const disk = { value: saved };
  let clock = T0;
  const open = () => createUntoldNotices({ read: () => disk.value, write: (value) => { disk.value = value; } }, () => clock);
  return { disk, open, later: (ms: number) => { clock += ms; } };
}

test("un rechazo sin avisar sobrevive a recargar y se repite como rechazo, con su misma clave", () => {
  const { open } = setup();
  open().keep(scope, A, "reject");
  const after = open();
  assert.deepEqual(after.ids(scope), [A], "se pide al servidor aunque ya no salga en la lista de la tarea");
  assert.deepEqual([...after.pending(scope, [read(A, "rejected")])], [[A, "reject"]]);
  const notice = noticeOf(read(A, "rejected"), after.pending(scope, [read(A, "rejected")]).get(A), new Map());
  assert.deepEqual(notice, { id: approvalNoticeId(A, true), rejected: true });
  assert.equal(approvalMessage(A, notice.rejected, (key) => key), "chat.approval.message.reject");
});

test("entregado deja de faltar, venga la clave de un aviso o de otro mensaje", () => {
  const { open } = setup();
  const notices = open();
  notices.keep(scope, A, "reject");
  notices.keep(scope, B, "approve");
  notices.delivered("5f0fc0f8-6776-4e98-a6d0-39381be25b2e");
  assert.deepEqual(notices.ids(scope), [A, B]);
  notices.delivered(approvalNoticeId(A, true));
  assert.deepEqual(notices.ids(scope), [B]);
});

test("manda el servidor: si quedó en otra cosa, venció o se usó, no se ofrece avisar", () => {
  for (const [decision, item] of [["reject", read(A, "approved")], ["approve", read(A, "rejected")], ["approve", read(A, "consumed")], ["approve", read(A, "approved", "2026-12-22T11:59:00Z")]] as const) {
    const notices = setup().open();
    notices.keep(scope, A, decision);
    assert.equal(notices.pending(scope, [item]).size, 0);
    assert.deepEqual(notices.ids(scope), []);
  }
});

test("sin respuesta del servidor, o con una lectura atrasada, se conserva para la siguiente", () => {
  const notices = setup().open();
  notices.keep(scope, A, "reject");
  assert.equal(notices.pending(scope, []).size, 0);
  assert.equal(notices.pending(scope, [read(A, "pending")]).size, 0);
  assert.deepEqual(notices.ids(scope), [A]);
});

test("cada tarea ve lo suyo, caduca a la semana y un guardado ilegible no rompe nada", () => {
  const { open, later } = setup();
  const notices = open();
  notices.keep(scope, A, "reject");
  assert.deepEqual(notices.ids(noticeScope("ctx_otra", "task1234")), []);
  assert.equal(notices.pending(noticeScope("ctx_acme", "otra"), [read(A, "rejected")]).size, 0);
  assert.deepEqual(notices.ids(scope), [A]);
  later(8 * 24 * 3_600_000);
  assert.deepEqual(notices.ids(scope), []);
  for (const bad of ["{", "7", '[{"id":"../x","scope":"s","decision":"reject","at":1}]']) assert.deepEqual(setup(bad).open().ids(scope), []);
});
