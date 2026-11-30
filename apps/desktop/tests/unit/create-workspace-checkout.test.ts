import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { billingV2 } from "../../../../packages/platform-client/src/treasury.ts";
import { startWorkspaceCheckout, type WorkspacePlan } from "../../../../packages/session/src/create-workspace-checkout.ts";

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
  const run = (choice: WorkspacePlan, promotion?: string) => startWorkspaceCheckout(api, { choice, version: 3, promotion, context: "usr_1:org_01SYNTHETICPERSONAL", storage, signal: new AbortController().signal, preparing: () => {} });
  return { calls, run };
}

test("Pro va a checkout sobre la organización personal, con código", async () => {
  const { calls, run } = harness();
  const result = await run({ plan: "pro" }, "  DANILTEST  ");
  assert.equal(result.checkoutId, created.checkout_id);
  assert.match(result.url, /^https:\/\//);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "billing/checkout-sessions");
  assert.deepEqual(calls[0].body, { plan_key: "pro", promotion_code: "DANILTEST", catalog_version: 3, intent: "upgrade" });
  assert.ok(calls[0].key);
});

test("Team sin tipo va a createOrganization sin variant", async () => {
  const { calls, run } = harness();
  await run({ plan: "team", name: "  Mi Equipo " });
  assert.deepEqual(calls[0].body, { plan_key: "team", catalog_version: 3, intent: "new_organization", organization_name: "Mi Equipo" });
});

test("Team con Business manda variant: business, y con código", async () => {
  const { calls, run } = harness();
  await run({ plan: "team", name: "Mi Negocio", variant: "business" }, "DANILTEST");
  assert.deepEqual(calls[0].body, { plan_key: "team", variant: "business", promotion_code: "DANILTEST", catalog_version: 3, intent: "new_organization", organization_name: "Mi Negocio" });
});

test("reintentar la misma compra reutiliza la llave de idempotencia", async () => {
  const { calls, run } = harness();
  await run({ plan: "team", name: "Mi Equipo" });
  await run({ plan: "team", name: "Mi Equipo" });
  assert.equal(calls[0].key, calls[1].key);
  await run({ plan: "team", name: "Mi Equipo", variant: "business" });
  assert.notEqual(calls[2].key, calls[0].key);
});

test("un nombre vacío no llega al borde", async () => {
  const { calls, run } = harness();
  await assert.rejects(run({ plan: "team", name: "   " }), /invalid_organization_name/);
  assert.equal(calls.length, 0);
});
