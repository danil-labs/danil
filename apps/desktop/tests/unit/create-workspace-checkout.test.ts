import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { billingV2 } from "../../../../packages/platform-client/src/treasury.ts";
import { startWorkspaceCheckout, type WorkspacePlan } from "../../../../packages/session/src/create-workspace-checkout.ts";
import { organizationNamingPending, PROVISIONAL_ORGANIZATION_NAME, rememberOrganizationNaming, settleOrganizationNaming } from "../../../../packages/session/src/organization-naming.ts";

const created = JSON.parse(readFileSync(new URL("../fixtures/billing-v2/checkout.created.json", import.meta.url), "utf8")).value;

function harness() {
  const calls: { path: string; key: string; body: Record<string, unknown> }[] = [];
  const api = billingV2({
    call: async () => { throw new Error("unexpected read"); },
    mutation: async (path, init) => {
      calls.push({ path, key: (init?.headers as Record<string, string>)["Idempotency-Key"], body: JSON.parse(String(init?.body)) });
      return Response.json(created);
    },
  }, "org_01SYNTHETICPERSONAL");
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  const named: string[] = [];
  const run = (choice: WorkspacePlan, promotion?: string) => startWorkspaceCheckout(api, { choice, version: 3, promotion, context: "usr_1:org_01SYNTHETICPERSONAL", storage, signal: new AbortController().signal, preparing: () => {}, naming: id => named.push(id) });
  return { calls, run, named, storage };
}

test("Pro va a checkout sobre la organización personal, con código", async () => {
  const { calls, run, named } = harness();
  const result = await run({ plan: "pro" }, "  DANILTEST  ");
  assert.deepEqual(named, [], "Pro no pide nombre");
  assert.equal(result.checkoutId, created.checkout_id);
  assert.match(result.url, /^https:\/\//);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "billing/checkout-sessions");
  assert.deepEqual(calls[0].body, { plan_key: "pro", promotion_code: "DANILTEST", catalog_version: 3, intent: "upgrade" });
  assert.ok(calls[0].key);
});

test("Team sin tipo va a createOrganization sin variant, con el nombre provisional, y pide el nombre al volver", async () => {
  const { calls, run, named } = harness();
  await run({ plan: "team" });
  assert.deepEqual(calls[0].body, { plan_key: "team", catalog_version: 3, intent: "new_organization", organization_name: PROVISIONAL_ORGANIZATION_NAME });
  assert.deepEqual(named, [created.checkout_id]);
});

test("Team con Business manda variant: business, y con código", async () => {
  const { calls, run } = harness();
  await run({ plan: "team", variant: "business" }, "DANILTEST");
  assert.deepEqual(calls[0].body, { plan_key: "team", variant: "business", promotion_code: "DANILTEST", catalog_version: 3, intent: "new_organization", organization_name: PROVISIONAL_ORGANIZATION_NAME });
});

test("reintentar la misma compra reutiliza la llave de idempotencia", async () => {
  const { calls, run } = harness();
  await run({ plan: "team" });
  await run({ plan: "team" });
  assert.equal(calls[0].key, calls[1].key);
  await run({ plan: "team", variant: "business" });
  assert.notEqual(calls[2].key, calls[0].key);
});

test("el nombre pendiente se recuerda por checkout y se olvida al ponerlo", () => {
  const values = new Map<string, string>();
  const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  rememberOrganizationNaming("bchk_0123456789abcdefAB", store);
  assert.equal(organizationNamingPending("bchk_0123456789abcdefAB", store), true);
  assert.equal(organizationNamingPending("bchk_otro0123456789abcd", store), false);
  settleOrganizationNaming("bchk_0123456789abcdefAB", store);
  assert.equal(organizationNamingPending("bchk_0123456789abcdefAB", store), false);
  assert.equal(values.size, 0);
});
