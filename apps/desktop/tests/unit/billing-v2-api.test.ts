import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { billingV2 } from "../../../../packages/platform-client/src/treasury.ts";
import { followCheckout } from "../../src/web/billing-v2-return.ts";
import { settingsLink } from "../../src/web/settings-link.ts";
import { bindCreationCheckout, clearCreationCheckout, creationKey } from "../../src/web/billing-v2-idempotency.ts";

{
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/billing-v2/${name}.json`, import.meta.url), "utf8")).value;

test("organization creation uses the person checkout and normalizes the name", async () => {
  let body = "";
  const api = billingV2({ call: async () => { throw new Error("unexpected read"); }, mutation: async (_path, init) => { body = String(init?.body); return Response.json(fixture("checkout.created")); } }, null);
  await api.createOrganization("pro", 3, "  Cafe\u0301 Danil  ", "attempt-2");
  assert.deepEqual(JSON.parse(body), fixture("checkout.create.new-organization.request"));
  await assert.rejects(api.createOrganization("pro", 3, "test\n", "attempt-3"));
  await assert.rejects(api.createOrganization("pro", 3, "   ", "attempt-4"));
  await assert.rejects(api.createOrganization("pro", 3, "<bad>", "attempt-5"));
});

test("only an active plan exposes a valid organization, and active requires one", async () => {
  let value: Record<string, unknown> = { ...fixture("checkout.status.paid"), state: "active", terminal: true };
  const api = billingV2({ call: async () => Response.json(value), mutation: async () => { throw new Error("unexpected mutation"); } }, null);
  await assert.rejects(api.checkoutStatus("bchk_01SYNTHETICCHK0001"));
  value = { ...value, organization_id: "org_ABC123" };
  const active = await api.checkoutStatus("bchk_01SYNTHETICCHK0001");
  assert.equal(active.state === "active" ? active.organization_id : null, "org_ABC123");
  value = { ...value, state: "pending", terminal: false };
  await assert.rejects(api.checkoutStatus("bchk_01SYNTHETICCHK0001"));
  value = { ...value, state: "paid", terminal: true };
  await assert.rejects(api.checkoutStatus("bchk_01SYNTHETICCHK0001"));
  value = { ...value, kind: "credits", state: "active", terminal: true };
  await assert.rejects(api.checkoutStatus("bchk_01SYNTHETICCHK0001"));
  value = { ...value, kind: "plan", state: "active", terminal: false };
  await assert.rejects(api.checkoutStatus("bchk_01SYNTHETICCHK0001"));
});

test("credit transaction history preserves the server cursor", async () => {
  const paths: string[] = [];
  const api = billingV2({ call: async path => { paths.push(path); return Response.json({ items: [], next_cursor: null }); }, mutation: async () => { throw new Error("unexpected mutation"); } }, "org_A");
  await api.transactions("next_page");
  assert.deepEqual(paths, ["credits/transactions?cursor=next_page"]);
});

test("Plan cards omit advertised editions and Team requests an upgrade", async () => {
  const { checkoutPlans } = await import("../../src/web/billing-v2-plans.ts");
  const value = fixture("catalog.synthetic");
  const requests: unknown[] = [];
  const api = billingV2({
    call: async () => Response.json(value),
    mutation: async (_path, init) => { requests.push(JSON.parse(String(init?.body))); return Response.json(fixture("checkout.created")); },
  }, null);
  const legacy = checkoutPlans(await api.catalog());
  assert.ok(legacy.find(plan => plan.id === "pro")?.price?.amount_micro);
  assert.equal(legacy.find(plan => plan.id === "team")?.price, null);
  assert.equal(legacy.find(plan => plan.id === "enterprise")?.choice, null);
  assert.equal(legacy.some(plan => plan.id === "business"), false);
  assert.equal(legacy.find(plan => plan.id === "team")?.choice, null);
  value.plans = value.plans.map((plan: { plan_key: string }) => plan.plan_key === "team"
    ? { ...plan, sellable: true, price: { currency: "MXN", amount_micro: "1999000000" }, display_variants: [{ variant: "business", plan_key: "team", edition: "business", display_name: "Business" }] }
    : plan);
  const cards = checkoutPlans(await api.catalog());
  assert.deepEqual(cards.map(plan => plan.id), ["free", "pro", "team", "enterprise"]);
  assert.equal(cards.find(plan => plan.id === "free")?.choice, null);
  const team = cards.find(plan => plan.id === "team")?.choice;
  assert.deepEqual(team, { plan_key: "team" });
  await api.checkout(team!.plan_key, 3, "upgrade", team!.variant);
  assert.deepEqual(requests, [{ plan_key: "team", catalog_version: 3, intent: "upgrade" }]);
});

test("credits and customer portal carry idempotency keys on their edge routes", async () => {
  const calls: unknown[] = [];
  const api = billingV2({
    call: async () => { throw new Error("unexpected read"); },
    mutation: async (path, init) => {
      calls.push([path, new Headers(init?.headers).get("Idempotency-Key"), init?.body]);
      return Response.json({ purchase_id: "purchase", state: "open", url: "https://billing.stripe.com/" });
    },
  }, "org_A");
  const request = fixture("purchase.create.request");
  await api.purchase(request.pack_id, request.catalog_version, "credits-key");
  await api.portal("portal-key");
  assert.deepEqual(calls, [
    ["credits/purchases", "credits-key", JSON.stringify(request)],
    ["billing/portal-sessions", "portal-key", undefined],
  ]);
});

test("both checkout intents reject malformed promotion codes before contacting treasury", async () => {
  let writes = 0;
  const api = billingV2({
    call: async () => { throw new Error("unexpected read"); },
    mutation: async () => { writes++; return Response.json(fixture("checkout.created")); },
  }, null);
  for (const code of ["", "contains a space", "A".repeat(65), "DÁNIL", "DANIL\n"]) {
    await assert.rejects(api.checkout("pro", 3, "upgrade", undefined, code), /promotion_code_invalid/);
    await assert.rejects(api.createOrganization("team", 3, "Org", "new", undefined, code), /promotion_code_invalid/);
  }
  assert.equal(writes, 0);
  const valid = "Aa0_-".padEnd(64, "A");
  await api.checkout("pro", 3, "upgrade", undefined, valid);
  await api.createOrganization("team", 3, "Org", "new", undefined, valid);
  assert.equal(writes, 2);
});

test("/billing shows each advertised variant as its own card bought as its plan with the variant", async () => {
  const { displayPlans } = await import("../../src/web/billing-v2-plans.ts");
  const value = fixture("catalog.synthetic");
  value.plans = value.plans.map((plan: { plan_key: string }) => plan.plan_key === "team"
    ? { ...plan, sellable: true, price: { currency: "MXN", amount_micro: "1999000000" }, display_variants: [{ variant: "business", plan_key: "team", edition: "business", display_name: "Business" }] }
    : plan);
  const requests: unknown[] = [];
  const api = billingV2({
    call: async () => Response.json(value),
    mutation: async (_path, init) => { requests.push(JSON.parse(String(init?.body))); return Response.json(fixture("checkout.created")); },
  }, null);
  const cards = displayPlans(await api.catalog());
  // Business se muestra como variante dentro de Team, no como tarjeta separada.
  assert.deepEqual(cards.map(plan => plan.id), ["free", "pro", "team", "enterprise"]);
  const team = cards.find(plan => plan.id === "team");
  assert.deepEqual(team?.types, [{ variant: "business", label: "Business" }]);
  assert.deepEqual(team?.choice, { plan_key: "team" });
  assert.deepEqual(cards.find(plan => plan.id === "pro")?.types, [], "a plan without display variants has no types");
  // Team sin tipo no manda `variant`; Team con el tipo Business sí. Con un código personal sintético.
  await api.checkout("team", 3, "upgrade-team", undefined, "DANIL-TEST-0001");
  await api.checkout("team", 3, "upgrade-business", "business", "DANIL-TEST-0001");
  assert.deepEqual(requests, [
    { plan_key: "team", promotion_code: "DANIL-TEST-0001", catalog_version: 3, intent: "upgrade" },
    { plan_key: "team", variant: "business", promotion_code: "DANIL-TEST-0001", catalog_version: 3, intent: "upgrade" },
  ]);
  const unpriced = displayPlans({ ...value, plans: value.plans.map((plan: { plan_key: string }) => plan.plan_key === "team" ? { ...plan, price: null } : plan) });
  assert.deepEqual(unpriced.find(plan => plan.id === "team")?.types, [], "a type is not offered when its plan is not sellable");
  assert.equal(cards.find(plan => plan.id === "pro")?.facts.includedCredits?.amount_micro, "100000000", "included credits come from the catalog");
});

test("credit history amounts are the effect Treasury reports on the balance", async () => {
  const { transactionAmount } = await import("../../../../packages/session/src/billing-v2-transactions.ts");
  const page = fixture("transactions.page");
  assert.deepEqual(page.items.map((item: Record<string, unknown>) => transactionAmount(item)?.amount_micro), ["-100000000", "100000000", "0"]);
  assert.equal(transactionAmount({ kind: "gift", changes: { gift: { currency: "MXN", amount_micro: "5" } } }), null, "no reported effect, no amount");
  assert.equal(transactionAmount({ available_change: { currency: "MXN", amount_micro: "1e9" } }), null, "a malformed effect does not count");
});

// Los mismos movimientos y saldos que produce la prueba de treasury con esta secuencia (`wallet.test.ts`).
test("the history adds up to the shown balance: open, charged, returned and expired holds", async () => {
  const { transactionAmount, transactionLabel } = await import("../../../../packages/session/src/billing-v2-transactions.ts");
  const { availableDanilCredits } = await import("../../../../packages/platform-client/src/treasury.ts");
  const money = (amount_micro: string) => ({ currency: "MXN", amount_micro });
  const held = (gift: string, hold: string) => ({ gift: money(gift), inference_hold: money(hold) });
  const steps = [
    { item: { kind: "gift", changes: { gift: money("200") }, available_change: money("200"), hold_outcome: null }, shown: 200, label: "gift" },
    { item: { kind: "reservation_created", changes: held("-40", "40"), available_change: money("-40"), hold_outcome: null }, shown: 160, label: "reservation_created" },
    { item: { kind: "reservation_settled", changes: held("20", "-40"), available_change: money("20"), hold_outcome: null }, shown: 180, label: "reservation_leftover" },
    { item: { kind: "reservation_created", changes: held("-40", "40"), available_change: money("-40"), hold_outcome: null }, shown: 140, label: "reservation_created" },
    { item: { kind: "reservation_released", changes: held("40", "-40"), available_change: money("40"), hold_outcome: "returned" }, shown: 180, label: "reservation_returned" },
    { item: { kind: "reservation_created", changes: held("-40", "40"), available_change: money("-40"), hold_outcome: null }, shown: 140, label: "reservation_created" },
    { item: { kind: "expire", changes: { gift: money("-140") }, available_change: money("-140"), hold_outcome: null }, shown: 0, label: "expire" },
    { item: { kind: "reservation_released", changes: { inference_hold: money("-40") }, available_change: money("0"), hold_outcome: "expired" }, shown: 0, label: "reservation_expired" },
  ];
  let sum = 0n;
  for (const { item, shown, label } of steps) {
    sum += BigInt(transactionAmount(item)?.amount_micro ?? "NaN");
    const balance = availableDanilCredits({ organization_id: "org_A", balance: money(String(shown)) }, "org_A");
    assert.equal(Number(sum) / 1_000_000, balance, label);
    assert.equal(transactionLabel(item), `web.billing_v2.tx_${label}`);
  }
  assert.equal(transactionLabel({ kind: "reservation_released" }), "web.billing_v2.tx_other", "without the outcome the screen does not guess");
  for (const [amount, label] of [["12", "leftover"], ["0", "settled"], ["-12", "settled"]] as const)
    assert.equal(transactionLabel({ kind: "reservation_settled", available_change: money(amount) }), `web.billing_v2.tx_reservation_${label}`, `settled hold with ${amount}`);
  assert.equal(transactionLabel({ kind: "reservation_settled" }), "web.billing_v2.tx_reservation_settled", "without the amount it is only a charge");
  assert.equal(transactionLabel({ kind: "novel" }), "web.billing_v2.tx_other");
});

// Merged from billing-v2-return.test.ts
{
const _id = "bchk_01SYNTHETICCHK0001";
test("transient unavailability is retried within the budget", async () => {
  let reads = 0;
  const result = await followCheckout({ read: async () => { if (++reads === 1) throw Object.assign(new Error("unavailable"), { status: 503 }); return { state: "active", terminal: true }; }, wait: async () => {}, cancelled: false });
  assert.deepEqual(result, { kind: "active" });
  assert.equal(reads, 2);
});
test("pinned checkout status vectors stop polling exactly when the server says terminal", async () => {
  const { readFileSync } = await import("node:fs");
  const vectors = JSON.parse(readFileSync(new URL("../../../../contracts/billing-v2/vectors/checkout-return-v3.json", import.meta.url), "utf8"));
  for (const vector of vectors.statuses.filter((vector: { expected: { status: number } }) => vector.expected.status === 200)) {
    const body = vector.expected.body;
    let reads = 0;
    await followCheckout({ read: async () => { reads++; return body; }, wait: async () => {}, cancelled: vector.return_result === "cancel" });
    assert.equal(reads === 1, body.terminal, vector.name);
  }
});

test("Stripe checkout and the customer portal accept only their exact HTTPS origins", async () => {
  const { hostedCheckoutUrl } = await import("../../src/web/billing-v2-return.ts");
  const checkout = "https://checkout.stripe.com/c/pay/example";
  const portal = "https://billing.stripe.com/p/session/example";
  assert.equal(hostedCheckoutUrl(checkout), checkout);
  assert.equal(hostedCheckoutUrl(portal, "portal"), portal);
  for (const invalid of [
    "https://example.test/pay",
    "https://checkout.stripe.com.example.test/pay",
    "https://billing.stripe.com.example.test/pay",
    "https://checkout.stripe.com:444/pay",
    "http://checkout.stripe.com/pay",
    "blob:https://checkout.stripe.com/pay",
    "https://someone@checkout.stripe.com/pay",
    portal,
  ]) assert.throws(() => hostedCheckoutUrl(invalid), /invalid_checkout_url/);
  assert.throws(() => hostedCheckoutUrl(checkout, "portal"), /invalid_checkout_url/);
});

test("a timed-out read retries while the payment deadline is open", async () => {
  const { waitForPaymentUrl } = await import("../../src/web/billing-v2-return.ts");
  const signal = AbortSignal.timeout(5000);
  const url = "https://checkout.stripe.com/c/pay/example";
  let reads = 0;
  const result = await waitForPaymentUrl({ state: "creating", url: null }, async () => {
    if (++reads === 1) throw new DOMException("Edge read timed out", "TimeoutError");
    return { terminal: false, url };
  }, signal, () => {});
  assert.equal(result, url);
  assert.equal(reads, 2);
});
}
}

// Merged from billing-v2-settings-link.test.ts
{
test("existing settings links and URLs without settings keep their behavior", () => {
  assert.deepEqual(settingsLink("https://example.invalid/?settings=emails"), { target: "emails", clean: "/" });
  assert.deepEqual(settingsLink("https://example.invalid/?other=1"), { target: undefined, clean: null });
});
}

// Merged from billing-v2-idempotency.test.ts
{

test("only the terminal result of the matching checkout clears the pending creation", async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  const key = await creationKey(storage, "team", 3, "Danil");
  bindCreationCheckout(storage, key, "bchk_01SYNTHETICCHK0001");
  clearCreationCheckout(storage, "bchk_01SYNTHETICCHK0002");
  assert.equal(await creationKey(storage, "team", 3, "Danil"), key);
  clearCreationCheckout(storage, "bchk_01SYNTHETICCHK0001");
  assert.notEqual(await creationKey(storage, "team", 3, "Danil"), key);
});
}
