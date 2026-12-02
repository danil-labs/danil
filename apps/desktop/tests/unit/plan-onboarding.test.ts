import { strict as assert } from "node:assert";
import { test } from "node:test";
import { welcomeFailure } from "../../../../packages/features/onboarding/src/model/plan-welcome.ts";
import { untilPropagated } from "../../../../packages/features/onboarding/src/queries/plan-welcome.ts";
import { EdgeError } from "../../../../packages/platform-client/src/edge.ts";
import { planOnboarding, workspaceCreationNotYet } from "../../../../packages/platform-client/src/plan-onboarding.ts";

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

test("un 501 (ruta aún sin desplegar) es «aún no»: null enseguida, sin reintentos", async () => {
  const t = transport([501]);
  const started = Date.now();
  assert.equal(await planOnboarding(t).renameOrganization("org_a", "X", "k2"), null);
  assert.equal(t.calls.length, 1);
  assert.ok(Date.now() - started < 1000);
});

test("un 404 en la lista de workspaces es null enseguida", async () => {
  const t = transport([404]);
  assert.equal(await planOnboarding(t).workspaces(), null);
  assert.equal(t.calls.length, 1);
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

test("F8: propagation (503, 409, the network) is transient; limits, admin and «not yet» are not retried", () => {
  const kind = (error: unknown) => welcomeFailure(error, workspaceCreationNotYet);
  assert.equal(kind({ detail: "organization_profile_unavailable", status: 503 }), "transient");
  assert.equal(kind({ detail: "idempotency_in_progress", status: 409 }), "transient");
  assert.equal(kind({ detail: "unavailable" }), "transient");
  assert.equal(kind({ detail: "workspace_limit", status: 409 }), "workspace_limit");
  assert.equal(kind({ detail: "admin_required", status: 403 }), "admin_required");
  assert.equal(kind({ detail: "http_404", status: 404 }), "not_yet");
  assert.equal(kind({ detail: "workspace_selection_required", status: 403 }), "not_yet");
  assert.equal(kind({ detail: "invalid_name", status: 422 }), "persistent");
  assert.equal(kind(new Error("workspace_create_invalid_response")), "persistent");
});

test("F8: a transient failure is retried silently and boundedly; a persistent one surfaces at once", async () => {
  let calls = 0;
  const signal = new AbortController().signal;
  assert.equal(await untilPropagated(async () => { if (++calls < 2) throw { detail: "x", status: 503 }; return "ok"; }, signal), "ok");
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(untilPropagated(async () => { calls++; throw { detail: "invalid_name", status: 422 }; }, signal));
  assert.equal(calls, 1, "a persistent failure is not retried");
});
