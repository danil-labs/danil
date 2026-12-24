import { strict as assert } from "node:assert";
import { test } from "node:test";
import { billingV2 } from "../../../../packages/platform-client/src/treasury.ts";
import { isPaymentLinkId, linkCheckoutStatus, linkClosedByServer } from "../../../../packages/session/src/payment-link.ts";
import { followCheckout, hostedCheckoutUrl } from "../../../../packages/session/src/billing-v2-return.ts";

const ID = `plnk_${"0123456789abcdef".repeat(2)}`;
const LINK = { payment_link_id: ID, organization_id: "org_FICTICIA1", plan_key: "team", price: { currency: "MXN", amount_micro: "1999000000" }, state: "open", expires_at: "2027-01-08T18:00:00.000Z" };
const forbidden = async () => { throw new Error("unexpected request"); };

test("the link is read by its ID and an answer for another link is refused", async () => {
  const paths: string[] = [];
  let value = LINK;
  const api = billingV2({ call: async path => { paths.push(path); return Response.json(value); }, mutation: forbidden }, null);
  assert.equal((await api.paymentLink(ID)).price.amount_micro, "1999000000");
  assert.deepEqual(paths, [`billing/payment-links/${ID}`]);
  value = { ...LINK, payment_link_id: `plnk_${"f".repeat(32)}` };
  await assert.rejects(api.paymentLink(ID));
});

test("the link carries VAT and total when treasury reports them", async () => {
  const mxn = (amount_micro: string) => ({ currency: "MXN", amount_micro });
  const read = (value: unknown) => billingV2({ call: async () => Response.json(value), mutation: forbidden }, null).paymentLink(ID);
  const taxed = await read({ ...LINK, tax: mxn("319840000"), total: mxn("2318840000") });
  assert.equal(taxed.tax?.amount_micro, "319840000");
  assert.equal(taxed.total?.amount_micro, "2318840000");
  assert.equal((await read(LINK)).total, undefined);
});

test("opening the link sends an idempotency key and nothing about plan or price", async () => {
  let sent: RequestInit | undefined;
  const api = billingV2({ call: forbidden, mutation: async (path, init) => {
    assert.equal(path, `billing/payment-links/${ID}/checkout`);
    sent = init;
    return Response.json({ checkout_id: "bchk_01SYNTHETICCHK0001", kind: "plan", state: "open", url: "https://checkout.stripe.com/c/pay/synthetic", expires_at: null }, { status: 201 });
  } }, null);
  const page = await api.openPaymentLink(ID, "payment-link-attempt-1");
  assert.equal(sent?.body, undefined);
  assert.equal(new Headers(sent?.headers).get("Idempotency-Key"), "payment-link-attempt-1");
  assert.equal(hostedCheckoutUrl(page.url), "https://checkout.stripe.com/c/pay/synthetic");
});

test("only a well formed ID reaches the server", () => {
  assert.equal(isPaymentLinkId(ID), true);
  for (const bad of ["", "plnk_", `${ID}0`, ID.toUpperCase(), "../organization", ` ${ID}`]) assert.equal(isPaymentLinkId(bad), false);
});

test("after paying, only the server's paid state ends the wait", async () => {
  // El link puede vencer entre el cobro y el aviso de Stripe: `expired` no corta la espera.
  const states = ["open", "expired", "processing", "paid"] as const;
  let reads = 0;
  const outcome = await followCheckout({ cancelled: false, wait: async () => {}, read: async () => linkCheckoutStatus(states[reads++]) });
  assert.equal(outcome.kind, "active");
  assert.equal(reads, 4);
});

test("a link closed meanwhile shows its state; other conflicts are errors", () => {
  for (const code of ["payment_link_paid", "payment_link_expired", "payment_link_revoked"]) assert.equal(linkClosedByServer(code), true);
  for (const code of ["subscription_exists", "payment_link_price_changed", null, undefined]) assert.equal(linkClosedByServer(code), false);
});
