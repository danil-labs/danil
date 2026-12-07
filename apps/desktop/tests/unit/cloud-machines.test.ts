import assert from "node:assert/strict";
import { test } from "node:test";
import { createCloudMachines, edgeFetch } from "../../../../packages/features/machines/src/queries/cloud-machines.ts";

const machine = { machine_id: "cmp_1", name: "Danil", state: "running", connection: "connected" };

test("el status del borde llega tal cual: 404 de la colección es «no disponible»; sin sesión, 401", async () => {
  assert.equal((await edgeFetch((async () => ({ status: 501, body: null })) as never)("https://x/v1/machines")).status, 501);
  assert.equal((await edgeFetch((async () => Promise.reject({ detail: "no_session" })) as never)("https://x/v1/machines")).status, 401);
  assert.equal((await edgeFetch((async () => Promise.reject({ detail: "unavailable" })) as never)("https://x/v1/machines")).status, 503);
});

test("start sigue el Location que da Rust", async () => {
  const seen: string[] = [];
  const cloud = createCloudMachines((async (_c: string, args: Record<string, unknown>) => {
    seen.push(`${args.method} ${args.path}`);
    if (args.method === "POST") return { status: 202, location: "/v1/operations/op_1", body: { operation: { operation_id: "op_1", status: "pending" }, machine } };
    if (args.path === "/v1/operations/op_1") return { status: 200, body: { operation: { operation_id: "op_1", status: "succeeded" } } };
    return { status: 200, body: machine };
  }) as never);
  assert.equal((await cloud.client.start("cmp_1")).kind, "ok");
  assert.deepEqual(seen.slice(0, 2), ["POST /v1/machines/cmp_1/start", "GET /v1/operations/op_1"]);
});

test("la renovación en el canal solo vale anunciada en v1 y available; sin /v1/capabilities no se supone", async () => {
  const caps = (renew: object | null) => async (_c: string, args?: Record<string, unknown>) =>
    args?.path === "/v1/capabilities" ? (renew ? { status: 200, body: { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }, renew] } } : { status: 404, body: null }) : { status: 200, body: { items: [machine], next_cursor: null } };
  const renew = async (item: object | null) => { const rows = await createCloudMachines(caps(item)).rows(); assert.equal(rows.state, "ready"); return rows.state === "ready" && rows.renewInChannel; };
  assert.equal(await renew({ name: "machines.session.renew", version: 1, status: "available" }), true);
  assert.equal(await renew({ name: "machines.session.renew", version: 2, status: "available" }), false);
  assert.equal(await renew(null), false, "sin descubrimiento se prueba la ruta y no se supone la renovación");
});

test("Desk sigue next_cursor por danil_edge_fetch: dos páginas llegan completas, con el cursor codificado en la query", async () => {
  const paths: unknown[] = [];
  const cloud = createCloudMachines(async (_c, args) => {
    paths.push(args?.path);
    if (args?.path === "/v1/capabilities") return { status: 404, body: null };
    if (args?.path === "/v1/machines") return { status: 200, body: { items: [machine], next_cursor: "p2 /?'!" } };
    if (args?.path === "/v1/machines?cursor=p2%20%2F%3F%27%21") return { status: 200, body: { items: [{ ...machine, machine_id: "cmp_2" }], next_cursor: null } };
    return { status: 400, body: { code: "invalid_request" } };
  });
  const rows = await cloud.rows();
  assert.equal(rows.state, "ready");
  assert.deepEqual(rows.state === "ready" && rows.computers.map((c) => c.computer_id), ["cmp_1", "cmp_2"]);
  assert.deepEqual(paths, ["/v1/capabilities", "/v1/machines", "/v1/machines?cursor=p2%20%2F%3F%27%21"]);
});

for (const status of [503, 504]) test(`un HTTP ${status} de machines conserva el estado transitorio`, async () => {
  const cloud = createCloudMachines(async (_command, args) => ({ status: args?.path === "/v1/capabilities" ? 200 : status,
    body: args?.path === "/v1/capabilities" ? { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } : null }));
  assert.equal((await cloud.rows()).state, "retrying");
});
for (const detail of ["unavailable", "timeout"]) test(`un fallo nativo ${detail} conserva el estado transitorio`, async () => {
  const cloud = createCloudMachines(async (_command, args) => {
    if (args?.path === "/v1/capabilities") return { status: 200, body: { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } };
    throw { detail };
  });
  assert.equal((await cloud.rows()).state, "retrying");
});

for (const status of [404, 501]) test(`HTTP ${status} de la colección es ausencia definitiva`, async () => {
  const cloud = createCloudMachines(async (_command, args) => ({ status: args?.path === "/v1/capabilities" ? 200 : status,
    body: args?.path === "/v1/capabilities" ? { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } : null }));
  assert.deepEqual(await cloud.rows(), { state: "unavailable" });
});

for (const status of [401, 403]) test(`capacidades HTTP ${status} deniega la nube sin consultar máquinas`, async () => {
  const paths: unknown[] = [];
  const cloud = createCloudMachines(async (_command, args) => { paths.push(args?.path); return { status, body: null }; });
  assert.deepEqual(await cloud.rows(), { state: "denied" });
  assert.deepEqual(paths, ["/v1/capabilities"]);
});

test("one machine write retries the same intent after a lost native response", async () => {
  const calls: Record<string, unknown>[] = [];
  const fetch = edgeFetch(async (_command, args) => {
    calls.push(args ?? {});
    if (calls.length === 1) throw { detail: "unavailable" };
    return { status: 202, body: { accepted: true } };
  }, undefined, { minDelayMs: 1 });
  const reply = await fetch("https://edge.danil.ai/v1/machines/cmp_1/start", {
    method: "POST", headers: { "Idempotency-Key": "same-intent" }, body: "{}",
  });
  assert.equal(reply.status, 202);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(c => c.idempotencyKey), ["same-intent", "same-intent"]);
});

test("the organization selector cancels the previous machine intent before selecting", async () => {
  const { cancelEdgeWrites } = await import("../../../../packages/platform-client/src/client.ts");
  const { edgeOrganizationSource } = await import("../../../../packages/shell/src/shell/organization-edge.ts");
  let entered!: () => void;
  const firstAttempt = new Promise<void>(resolve => { entered = resolve; });
  let writes = 0;
  const cloud = createCloudMachines(async () => { writes++; entered(); throw { detail: "unavailable" }; });
  const pending = cloud.client.start("cmp_1");
  await firstAttempt;
  const selector = edgeOrganizationSource(async () => ({ status: 200, body: { organization: { id: "org_other" }, workspace: null } }), cancelEdgeWrites);
  await selector.select("org_other", "select-intent");
  assert.equal((await pending).kind, "error");
  assert.equal(writes, 1);
});
