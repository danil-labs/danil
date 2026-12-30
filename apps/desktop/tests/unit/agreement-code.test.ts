import { strict as assert } from "node:assert";
import { test } from "node:test";
import { billingV2 } from "../../../../packages/platform-client/src/treasury.ts";
import { agreementAttempt, agreementClosed, agreementCode, agreementEnd, agreementIsFree, agreementKey, agreementPrices, rememberAgreement, rememberedAgreement } from "../../../../packages/session/src/agreement-code.ts";

const CODE = "DANIL-AB12-CD34";
const PRICE = { currency: "MXN" as const, amount_micro: "10000000000", period: "month" as const };
const TERMS = { plan_key: "enterprise", members: 10, monthly_credits_micro: "2000000000", machine: { count: 1, ram_mib: 8192, vcpu: 2, disk_gib: 120 }, duration_months: 6, price: PRICE, discount: { percent: 100, months: 6 }, due_today: { currency: "MXN", amount_micro: "0" }, at_end: "ends", payment_method: "external_contract" };
const ANSWER = { code: CODE, state: "open", code_expires_at: "2027-01-31T06:00:00Z", agreement: TERMS, organization_id: null };
const forbidden = async () => { throw new Error("unexpected request"); };
const reading = (value: unknown) => billingV2({ call: forbidden, mutation: async (path, init) => {
  assert.equal(path, "billing/agreement-codes/lookup");
  assert.equal(init?.body, JSON.stringify({ code: CODE }));
  assert.equal(new Headers(init?.headers).get("Idempotency-Key"), null);
  return Response.json(value);
} }, null).agreementCode(CODE);

test("a code is read as a person types it and nothing else reaches the server", () => {
  for (const good of ["  danil-ab12-cd34 ", "DANIL – AB12 – CD34"]) assert.equal(agreementCode(good), CODE);
  for (const bad of [null, "", "DANIL-AB12", `${CODE}-9`, "PROMO-AB12-CD34", "../organization"]) assert.equal(agreementCode(bad), null);
});

test("the price is told in order: the offer first, then what follows", () => {
  const prices = (discount: { percent: number; months: number } | null) => agreementPrices({ price: PRICE, discount, duration_months: 6 }).map(step => [step.months, step.amount?.amount_micro ?? "free"]);
  assert.deepEqual(prices({ percent: 100, months: 6 }), [[6, "free"]]);
  assert.deepEqual(prices({ percent: 100, months: 12 }), [[6, "free"]]);
  assert.deepEqual(prices({ percent: 100, months: 3 }), [[3, "free"], [3, "10000000000"]]);
  assert.deepEqual(prices({ percent: 25, months: 2 }), [[2, "7500000000"], [4, "10000000000"]]);
  assert.deepEqual(prices(null), [[6, "10000000000"]]);
  assert.equal(agreementIsFree({ price: PRICE, discount: { percent: 100, months: 5 }, duration_months: 6 }), false);
  assert.equal(agreementIsFree({ price: { ...PRICE, amount_micro: "0" }, discount: null, duration_months: 6 }), true);
});

test("the end date is the same day, or the last one that month has", () => {
  const day = (from: [number, number, number], months: number) => { const end = agreementEnd(new Date(...from, 12), months); return [end.getFullYear(), end.getMonth() + 1, end.getDate()]; };
  assert.deepEqual(day([2026, 11, 29], 6), [2027, 6, 29]);
  assert.deepEqual(day([2026, 7, 31], 6), [2027, 2, 28]);
  assert.deepEqual(day([2027, 0, 31], 13), [2028, 2, 29]);
});

test("terms the page cannot explain are refused", async () => {
  assert.equal((await reading(ANSWER)).agreement.members, 10);
  for (const change of [{ at_end: "renews" }, { payment_method: "card" }, { due_today: { amount_micro: "1" } }, { duration_months: 0 }, { discount: { percent: 101, months: 1 } }, { plan_key: "team" }]) {
    await assert.rejects(reading({ ...ANSWER, agreement: { ...TERMS, ...change } }), JSON.stringify(change));
  }
  await assert.rejects(reading({ ...ANSWER, code: "DANIL-ZZ99-ZZ99" }));
});

test("accepting again with the same name keeps its key; another name is another attempt", async () => {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  rememberAgreement(CODE, store);
  const key = agreementKey("Acme", store);
  assert.equal(agreementKey("Acme", store), key);
  rememberAgreement(CODE, store);
  assert.deepEqual(agreementAttempt(store), { name: "Acme", key });
  assert.notEqual(agreementKey("Acme Norte", store), key);
  rememberAgreement("DANIL-ZZ99-ZZ99", store);
  assert.equal(rememberedAgreement(store), "DANIL-ZZ99-ZZ99");
  assert.equal(agreementAttempt(store), null, "another code starts over");
  rememberAgreement(null, store);
  assert.equal(kept.size, 0);
  let sent: RequestInit | undefined;
  const api = billingV2({ call: forbidden, mutation: async (path, init) => { assert.equal(path, "billing/agreement-codes/redeem"); sent = init; return Response.json({ organization_id: "org_FICTICIA1", state: "active", ends_at: "2027-07-01T18:00:00Z" }, { status: 201 }); } }, null);
  assert.equal((await api.redeemAgreement(CODE, "Acme", key)).organization_id, "org_FICTICIA1");
  assert.equal(new Headers(sent?.headers).get("Idempotency-Key"), key);
  assert.deepEqual(JSON.parse(String(sent?.body)), { code: CODE, organization_name: "Acme", accepted: true });
});

test("a used code is closed for whoever did not use it", () => {
  assert.equal(agreementClosed({ state: "redeemed", organization_id: "org_FICTICIA1" }), false);
  assert.equal(agreementClosed({ state: "redeemed", organization_id: null }), true);
  assert.equal(agreementClosed({ state: "open", organization_id: null }), false);
});
