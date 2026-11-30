import { strict as assert } from "node:assert";
import { test } from "node:test";
import { EdgeError } from "../../../../packages/platform-client/src/edge.ts";
import { planOnboarding } from "../../../../packages/platform-client/src/plan-onboarding.ts";

/** El transporte de cookie de la web: lanza `EdgeError` con el status, como `edgeTransport`. */
function transport(replies: (number | Record<string, unknown>)[]) {
  const calls: { path: string; method?: string; key?: string }[] = [];
  const next = async (path: string, init?: RequestInit) => {
    calls.push({ path, method: init?.method, key: (init?.headers as Record<string, string> | undefined)?.["Idempotency-Key"] });
    const reply = replies.shift();
    if (typeof reply === "number") throw new EdgeError(reply, null, reply === 403 ? "carrier_not_allowed" : null);
    return Response.json(reply ?? {});
  };
  return { calls, call: next, mutation: next };
}

test("el rename devuelve la organización y manda la llave de idempotencia", async () => {
  const t = transport([{ organization: { id: "org_a", name: "Llantas Maya" } }]);
  assert.deepEqual(await planOnboarding(t).renameOrganization("org_a", "Llantas Maya", "k1"), { id: "org_a", name: "Llantas Maya" });
  assert.equal(t.calls[0].path, "identity/organizations/org_a/name");
  assert.equal(t.calls[0].key, "k1");
});

test("un 501 (ruta aún sin desplegar) es «aún no»: null, sin error", async () => {
  const t = transport([501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501, 501]);
  const api = planOnboarding(t);
  // Sin esperar el presupuesto entero: basta con que el rechazo final sea 501 → null.
  const result = await Promise.race([api.renameOrganization("org_a", "X", "k2"), new Promise(r => setTimeout(() => r("timeout"), 25_000))]);
  assert.equal(result, null);
});

test("un 503 se reintenta con la misma llave y luego responde", async () => {
  const t = transport([503, { organization: { id: "org_a", name: "B" } }]);
  assert.deepEqual(await planOnboarding(t).renameOrganization("org_a", "B", "k3"), { id: "org_a", name: "B" });
  assert.equal(t.calls.length, 2);
  assert.equal(t.calls[0].key, t.calls[1].key);
});

test("un 403 al crear el workspace llega como rechazo con su code", async () => {
  const t = transport([403]);
  await assert.rejects(planOnboarding(t).createWorkspace("W", "k4"), (error: { detail?: string; status?: number }) => error.detail === "carrier_not_allowed" && error.status === 403);
});

test("la lista de workspaces es null con 403 (organización recién comprada sin membresía)", async () => {
  assert.equal(await planOnboarding(transport([403])).workspaces(), null);
});
