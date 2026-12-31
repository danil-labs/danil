import assert from "node:assert/strict";
import test from "node:test";
import {
  createOrganizationSelection,
  isOrganizationSelectionRequired,
} from "../../../../packages/platform-client/src/organizations.ts";

const DANIL = { id: "org_01ARZ3NDEKTSV4RRFFQ69G5FA1", name: "Danil", plan: "enterprise", role: "owner" };
const OTRA = { id: "org_otra", name: "Otra", plan: "team", role: "member", extra: { ignorado: true } };

const CAPS = { contract: "mvp-v1", items: [{ name: "identity.organizations", version: 1, status: "available" }] };

/** Un reloj a mano: los reintentos se ven, no se esperan. */
function clock() {
  const timers: { at: number; run: () => void }[] = [];
  return {
    timers,
    schedule: (run: () => void, ms: number) => {
      timers.push({ at: ms, run });
      return () => {
        const i = timers.findIndex((x) => x.run === run);
        if (i >= 0) timers.splice(i, 1);
      };
    },
    fire: async () => {
      const next = timers.shift();
      next?.run();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

const _problem = (status: number, code: string) => Object.assign(new Error(code), { status, code });

test("`features` se lee tal cual y su ausencia queda como «no se sabe»", async () => {
  const sel = createOrganizationSelection({
    list: async () => ({ items: [{ ...DANIL, features: ["harness", 7] }, OTRA, { ...OTRA, id: "org_free", features: [] }], active_organization_id: DANIL.id }),
    select: async () => null,
  });
  await sel.load();
  const state = sel.state();
  assert.deepEqual(state.kind === "ready" && state.items.map((item) => item.features), [["harness"], undefined, []]);
});

test("elegir la única organización no pierde sus `features` aunque la respuesta no las traiga", async () => {
  const sel = createOrganizationSelection({
    list: async () => ({ items: [{ ...DANIL, features: ["harness"] }], active_organization_id: null }),
    select: async () => ({ organization: DANIL }),
  });
  await sel.load();
  const state = sel.state();
  assert.ok(state.kind === "ready" && state.active === DANIL.id);
  assert.deepEqual(state.kind === "ready" && state.items[0]?.features, ["harness"]);
});

test("capacidad ausente o de otra versión en /v1/capabilities: oculto, sin llamar a la ruta, y se relee después", async () => {
  const c = clock();
  let listed = 0;
  let caps: unknown = { contract: "mvp-v1", items: [{ name: "workspaces", version: 1, status: "available" }] };
  const sel = createOrganizationSelection(
    {
      capabilities: async () => caps,
      list: async () => { listed++; return { items: [DANIL, OTRA], next_cursor: null, active_organization_id: DANIL.id }; },
      select: async () => null,
    },
    { schedule: c.schedule },
  );
  await sel.load();
  assert.equal(sel.state().kind, "hidden");
  assert.equal(listed, 0);
  caps = { items: [{ name: "identity.organizations", version: 2, status: "available" }] };
  await c.fire();
  assert.equal(sel.state().kind, "hidden", "una versión mayor desconocida es no disponible");
  caps = { items: [{ name: "identity.organizations", version: 1, status: "degraded" }] };
  await c.fire();
  assert.equal(sel.state().kind, "hidden", "degraded es no disponible (edge.openapi Capability)");
  assert.equal(listed, 0);
  caps = { items: [{ name: "identity.organizations", version: 1, status: "available", otro: 1 }] };
  await c.fire();
  assert.equal(sel.state().kind, "ready");
  assert.equal(listed, 1);
});

test("200 con varias: lista, campos desconocidos ignorados y `select` cambia la organización y refresca workspaces y máquinas", async () => {
  const sent: { id: string; key: string }[] = [];
  const refreshed: string[] = [];
  let active = DANIL.id;
  const sel = createOrganizationSelection(
    {
      list: async () => ({ items: [DANIL, OTRA, { id: 7 }], next_cursor: null, active_organization_id: active }),
      select: async (id, key) => { sent.push({ id, key }); active = id; return { organization: OTRA, workspace: null }; },
    },
    {
      key: () => "clave-1",
      onSelected: async (org, workspace) => {
        refreshed.push(`workspaces:${org.id}:${workspace}`);
        refreshed.push(`machines:${org.id}`);
      },
    },
  );
  await sel.load();
  const s = sel.state();
  assert.equal(s.kind, "ready");
  assert.deepEqual(s.kind === "ready" && s.items.map((o) => o.name), ["Danil", "Otra"], "la fila inválida se descarta");
  await sel.choose(OTRA.id);
  assert.deepEqual(sent, [{ id: OTRA.id, key: "clave-1" }]);
  const after = sel.state();
  assert.equal(after.kind === "ready" && after.active, OTRA.id);
  assert.deepEqual(refreshed, [`workspaces:${OTRA.id}:null`, `machines:${OTRA.id}`]);
  await sel.choose(OTRA.id);
  assert.equal(sent.length, 1, "elegir la activa no vuelve a escribir");
});

test("Idempotency-Key: una clave por intento lógico de `select`, reutilizada en sus reintentos hasta llegar a danil_edge_fetch", async () => {
  const { edgeOrganizationSource } = await import("../../../../packages/shell/src/shell/organization-edge.ts");
  const calls: { method: string; path: string; body?: unknown; key?: string }[] = [];
  let lose = 2;
  const edgeFetch = async (method: "GET" | "POST", path: string, body?: unknown, key?: string) => {
    calls.push({ method, path, body, key });
    if (path === "/v1/capabilities") return { status: 200, body: CAPS };
    if (method === "GET") return { status: 200, body: { items: [DANIL, OTRA], next_cursor: null, active_organization_id: DANIL.id } };
    if (lose-- > 0) return lose === 1 ? { status: 503, body: { code: "unavailable" }, retry_after_ms: 10 } : Promise.reject({ detail: "unavailable" });
    return { status: 200, body: { organization: OTRA, workspace: null } };
  };
  let n = 0;
  const sel = createOrganizationSelection(edgeOrganizationSource(edgeFetch), { key: () => `clave-${++n}` });
  await sel.load();
  await sel.choose(OTRA.id); // 503
  await sel.choose(OTRA.id); // sin red: la respuesta pudo perderse
  await sel.choose(OTRA.id); // 200
  const posts = calls.filter((c) => c.method === "POST");
  assert.equal(posts.length, 3);
  assert.deepEqual(posts.map((c) => c.key), ["clave-1", "clave-1", "clave-1"]);
  assert.deepEqual(posts[0].body, { organization_id: OTRA.id });
  assert.equal(posts[0].path, "/v1/identity/organizations/select");
  const s = sel.state();
  assert.equal(s.kind === "ready" && s.active, OTRA.id);
  // Otra intención, otra clave.
  await sel.choose(DANIL.id);
  assert.equal(calls.filter((c) => c.method === "POST").at(-1)?.key, "clave-2");
});

test("adaptador del borde: 404/501 → oculto y reintento; 403 organization_selection_required se reconoce", async () => {
  const { edgeOrganizationSource } = await import("../../../../packages/shell/src/shell/organization-edge.ts");
  const c = clock();
  let status = 404;
  const source = edgeOrganizationSource(async (_m, path) =>
    path === "/v1/capabilities" ? { status: 200, body: CAPS }
    : status === 200
      ? { status, body: { items: [DANIL], next_cursor: null, active_organization_id: DANIL.id } }
      : { status, body: { type: "urn:danil:problem:not_found", status, code: "not_found" } },
  );
  const sel = createOrganizationSelection(source, { schedule: c.schedule });
  await sel.load();
  assert.equal(sel.state().kind, "hidden");
  status = 501;
  await c.fire();
  assert.equal(sel.state().kind, "hidden");
  status = 200;
  await c.fire();
  assert.equal(sel.visible(), true);
  assert.equal(isOrganizationSelectionRequired({ detail: "organization_selection_required", status: 403, body: {} }), true);
});

test("adaptador del borde: lee /v1/capabilities; sin `identity.organizations` no pide la ruta", async () => {
  const { edgeOrganizationSource } = await import("../../../../packages/shell/src/shell/organization-edge.ts");
  const c = clock();
  const paths: string[] = [];
  let caps: unknown = { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] };
  const sel = createOrganizationSelection(
    edgeOrganizationSource(async (_m, path) => {
      paths.push(path);
      if (path === "/v1/capabilities") return { status: 200, body: caps };
      return { status: 200, body: { items: [DANIL], next_cursor: null, active_organization_id: DANIL.id } };
    }),
    { schedule: c.schedule },
  );
  await sel.load();
  assert.deepEqual(paths, ["/v1/capabilities"]);
  assert.equal(sel.visible(), false);
  caps = { contract: "mvp-v1", items: [{ name: "identity.organizations", version: 1, status: "available" }] };
  await c.fire();
  assert.deepEqual(paths, ["/v1/capabilities", "/v1/capabilities", "/v1/identity/organizations"]);
  assert.equal(sel.visible(), true);
});

test("report: solo `organization_selection_required` abre el selector; otro 403 del borde (license_required, workspace_forbidden) se ignora", async () => {
  const sel = createOrganizationSelection({
    list: async () => ({ items: [DANIL, OTRA], next_cursor: null, active_organization_id: DANIL.id }),
    select: async () => null,
  });
  await sel.load();
  let changes = 0;
  sel.subscribe(() => changes++);
  for (const code of ["license_required", "workspace_forbidden", "csrf_failed"]) {
    assert.equal(sel.report({ detail: code, status: 403, body: { code } }), false, code);
  }
  assert.equal(sel.report({ detail: "organization_selection_required", status: 404, body: {} }), false, "solo con 403");
  assert.equal(sel.needed(), false);
  assert.equal(changes, 0, "ni siquiera avisa");
  assert.equal(sel.report({ detail: "organization_selection_required", status: 403, body: { code: "organization_selection_required" } }), true);
  assert.equal(sel.needed(), true);
});

test("`choose` agrega la organización que devuelve `select`: una Team recién pagada queda en la lista y activa sin releer", async () => {
  const PERSONAL = { id: "org_personal", name: "Personal", plan: "free", type: "personal" };
  const NUEVA = { id: "org_nueva", name: "Acme", plan: "team" };
  let listed = 0;
  const sel = createOrganizationSelection(
    {
      list: async () => { listed++; return { items: [PERSONAL, OTRA], next_cursor: null, active_organization_id: null }; },
      select: async (id) => ({ organization: id === NUEVA.id ? NUEVA : PERSONAL, workspace: null }),
    },
    { schedule: clock().schedule, key: () => "k" },
  );
  await sel.load();
  await sel.choose(NUEVA.id);
  const s = sel.state();
  assert.equal(s.kind, "ready");
  if (s.kind !== "ready") return;
  assert.equal(s.active, NUEVA.id);
  assert.deepEqual(s.items.find((o) => o.id === NUEVA.id), NUEVA, "la nueva aparece al instante");
  assert.deepEqual(s.items.map((o) => o.id), [PERSONAL.id, OTRA.id, NUEVA.id], "las demás se conservan");
  assert.equal(listed, 1, "no relee organizations");
  // Una que ya estaba se reemplaza en su sitio con lo que dice `select`.
  await sel.choose(PERSONAL.id);
  const after = sel.state();
  assert.deepEqual(after.kind === "ready" && after.items.map((o) => o.id), [PERSONAL.id, OTRA.id, NUEVA.id]);
});

test("`rename` cambia el nombre en la lista sin tocar la activa ni pedir red", async () => {
  let listed = 0;
  let emitted = 0;
  const sel = createOrganizationSelection(
    {
      list: async () => { listed++; return { items: [DANIL, OTRA], next_cursor: null, active_organization_id: OTRA.id }; },
      select: async () => { throw new Error("no debe elegir"); },
    },
    { schedule: clock().schedule },
  );
  await sel.load();
  sel.subscribe(() => emitted++);
  sel.rename(OTRA.id, "Equipo Acme");
  const s = sel.state();
  assert.equal(s.kind === "ready" && s.active, OTRA.id);
  assert.equal(s.kind === "ready" && s.items.find((o) => o.id === OTRA.id)?.name, "Equipo Acme");
  assert.equal(s.kind === "ready" && s.items.find((o) => o.id === DANIL.id)?.name, DANIL.name);
  assert.equal(emitted, 1);
  sel.rename("org_desconocida", "X");
  assert.equal(emitted, 1, "una organización que no está no cambia nada");
  assert.equal(listed, 1);
});

