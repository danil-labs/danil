import { strict as assert } from "node:assert";
import { test } from "node:test";
import { planStatus } from "../../../../packages/session/src/billing-v2-status.ts";
import { billingV2 } from "../../../../packages/platform-client/src/treasury.ts";

const base = { state: "active", current_period_end: "2027-01-11T06:00:00Z", cancel_at_period_end: false };

test("a plan kept by a promotion without a payment method ends at cancel_at unless one is added", () => {
  assert.deepEqual(planStatus({ ...base, cancel_at: "2027-01-11T06:00:00Z", payment_method_required: true }),
    { kind: "needs_payment_method", date: "2027-01-11T06:00:00Z" });
});

test("a plan that will not renew ends at cancel_at, or at the period end when it cancels at period end", () => {
  assert.deepEqual(planStatus({ ...base, cancel_at: "2027-02-01T00:00:00Z", payment_method_required: false }), { kind: "ends", date: "2027-02-01T00:00:00Z" });
  assert.deepEqual(planStatus({ ...base, cancel_at_period_end: true }), { kind: "ends", date: base.current_period_end });
  assert.deepEqual(planStatus({ ...base, state: "canceled_pending" }), { kind: "ends", date: base.current_period_end });
});

test("a plan that renews by itself shows the period end", () => {
  assert.deepEqual(planStatus(base), { kind: "renews", date: base.current_period_end });
  assert.deepEqual(planStatus({ ...base, cancel_at: null, payment_method_required: false }), { kind: "renews", date: base.current_period_end });
});

test("a suspended plan says why, so the page can say what to do", () => {
  assert.deepEqual(planStatus({ ...base, state: "suspended", suspension_reason: "nonpayment" }), { kind: "suspended", cause: "nonpayment" });
  assert.deepEqual(planStatus({ ...base, state: "suspended", suspension_reason: "dispute_lost" }), { kind: "suspended", cause: "dispute_lost" });
  assert.deepEqual(planStatus({ ...base, state: "suspended", suspension_reason: "cancellation" }), { kind: "suspended", cause: "cancellation" });
  // La respuesta de un miembro no trae el motivo: se dice que está en pausa, sin inventar un impago.
  assert.deepEqual(planStatus({ state: "suspended" }), { kind: "suspended", cause: "unknown" });
  // Sin motivo (o uno nuevo) se lee como impago: pagar la factura pendiente es lo que reactiva el plan.
  assert.deepEqual(planStatus({ state: "suspended", suspension_reason: null }), { kind: "suspended", cause: "nonpayment" });
});

test("without the new fields, or with unusable dates, the line falls back or disappears", () => {
  // payment_method_required sin cancel_at: cae a lo que ya existía.
  assert.deepEqual(planStatus({ ...base, payment_method_required: true }), { kind: "renews", date: base.current_period_end });
  assert.deepEqual(planStatus({ ...base, payment_method_required: true, cancel_at_period_end: true }), { kind: "ends", date: base.current_period_end });
  assert.equal(planStatus({ ...base, current_period_end: null }), null);
  assert.equal(planStatus({ ...base, current_period_end: "pronto" }), null);
  assert.deepEqual(planStatus({ ...base, cancel_at: "pronto" }), { kind: "renews", date: base.current_period_end });
  for (const state of ["none", "pending_checkout", "incomplete", "terminated"]) assert.equal(planStatus({ ...base, state }), null);
  assert.equal(planStatus(null), null);
});

test("the organization read keeps the status fields and drops malformed ones without failing", async () => {
  let value: Record<string, unknown> = { organization_id: "org_ABC123", plan_key: "team", payer: { is_you: true }, ...base, state: "active",
    cancel_at: "2027-01-11T06:00:00Z", payment_method_required: true, suspension_reason: null };
  const api = billingV2({ call: async () => Response.json(value), mutation: async () => { throw new Error("unexpected mutation"); } }, "org_ABC123");
  const read = await api.organization();
  assert.equal(read.cancel_at, "2027-01-11T06:00:00Z");
  assert.equal(read.payment_method_required, true);
  assert.equal(read.current_period_end, base.current_period_end);
  assert.deepEqual(planStatus(read), { kind: "needs_payment_method", date: "2027-01-11T06:00:00Z" });
  value = { organization_id: "org_ABC123", plan_key: "team", state: "active", payer: { is_you: true }, current_period_end: base.current_period_end, cancel_at_period_end: false };
  assert.deepEqual(planStatus(await api.organization()), { kind: "renews", date: base.current_period_end });
  value = { ...value, cancel_at: 42, payment_method_required: "yes", current_period_end: 7 };
  const odd = await api.organization();
  assert.equal(odd.cancel_at, null);
  assert.equal(odd.payment_method_required, undefined);
  assert.equal(planStatus(odd), null);
});
