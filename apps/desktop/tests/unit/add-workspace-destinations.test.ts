import assert from "node:assert/strict";
import test from "node:test";
import { pickerDestination, webWorkspacePicker } from "../../src/web/workspace-picker.ts";

// P1 de Alejandro (2026-12-01): el «+» de la web no lista organizaciones deshabilitadas.
const base = { admission_required: false, catalog_state: "empty" as const, plan: null, role: null, status: null };

test("Free sin máquina (personal sin workspaces): no aparece; el «+» ofrece «Crear workspace»", () => {
  assert.equal(pickerDestination({ ...base, plan: "free", role: "owner" }, 0), "hidden");
  // Sin contexto todavía tampoco se ofrece habilitarla: después no habría nada que hacer ahí.
  assert.equal(pickerDestination({ ...base, admission_required: true, plan: "free", role: "owner" }, 0), "hidden");
});

test("organización de pago sin workspace: owner o admin ven «Crear tu primer workspace»; un miembro no la ve", () => {
  for (const plan of ["pro", "team", "business", "enterprise"]) {
    assert.equal(pickerDestination({ ...base, plan, role: "owner" }, 0), "create_first", plan);
    assert.equal(pickerDestination({ ...base, plan, role: "admin" }, 0), "create_first", plan);
    assert.equal(pickerDestination({ ...base, plan, role: "member" }, 0), "hidden", plan);
  }
  // Sin contexto: primero se habilita el acceso y después se crea.
  assert.equal(pickerDestination({ ...base, admission_required: true, plan: "team", role: "owner" }, 0), "admit");
});

test("organización cancelada o bloqueada: no aparece, aunque tenga workspaces", () => {
  for (const status of ["canceled", "cancelled", "blocked", "suspended"]) {
    assert.equal(pickerDestination({ ...base, plan: "team", role: "owner", status }, 0), "hidden", status);
    assert.equal(pickerDestination({ ...base, catalog_state: "listed", plan: "team", role: "owner", status }, 3), "hidden", status);
  }
});

test("con workspaces se listan; un catálogo que no respondió no deja filas muertas", () => {
  assert.equal(pickerDestination({ ...base, catalog_state: "listed" }, 2), "workspaces");
  assert.equal(pickerDestination({ ...base, catalog_state: "unavailable", plan: "team", role: "owner" }, 0), "hidden");
});

test("el catálogo toma plan, rol y estado de identity/sessions y «Crear tu primer workspace» usa el contexto de esa organización", async () => {
  let created = false;
  const posts: { path: string; context: string | null; body: unknown }[] = [];
  const picker = webWorkspacePicker({
    async call(path) {
      if (path === "identity/sessions") return Response.json({ items: [{ session_id: "s1", contexts: [
        { context_id: "ctx_free", org: "org_free", plan: "free", role: "owner", personal: true },
        { context_id: "ctx_team", org: "org_team", plan: "team", role: "owner" },
        { context_id: "ctx_old", org: "org_old", plan: "team", role: "owner", status: "canceled" },
      ] }] });
      assert.equal(path, "identity/sessions/catalog");
      return Response.json({ version: 1, items: [{ session_id: "s1", sub: "user_a", email: "a@example.test", contexts: [
        { context_id: "ctx_free", org: "org_free", org_name: "Cuenta de Ana", workspaces: [], catalog_state: "empty" },
        { context_id: "ctx_team", org: "org_team", org_name: "Equipo", workspaces: created ? [{ account_id: "77", name: "Mi workspace", engine_workspace_id: "ws_77" }] : [], catalog_state: created ? "listed" : "empty" },
        { context_id: "ctx_old", org: "org_old", org_name: "Los de siempre", workspaces: [], catalog_state: "empty" },
      ] }] });
    },
    async mutation(path, init) {
      posts.push({ path, context: new Headers(init?.headers).get("X-Danil-Session"), body: JSON.parse(String(init?.body)) });
      created = true;
      return Response.json({ id: "77", org: "org_team", name: "Mi workspace" }, { status: 201 });
    },
  }, { store: { getItem: () => null, setItem() {}, removeItem() {} } as unknown as Storage });
  const { organizations, rows } = await picker.catalog();
  const destinations = Object.fromEntries(organizations.map(org => [org.org, pickerDestination(org, rows.filter(r => r.org === org.org).length)]));
  assert.deepEqual(destinations, { org_free: "hidden", org_team: "create_first", org_old: "hidden" });
  const row = await picker.createFirst(organizations.find(org => org.org === "org_team")!, "Mi workspace", "k1");
  assert.deepEqual(posts, [{ path: "workspaces", context: "ctx_team", body: { name: "Mi workspace", placement: { kind: "organization_machine" } } }]);
  assert.equal(row?.account_id, "77");
  assert.equal(row?.context, "ctx_team");
});

test("regla 11: una cuenta solo Free, sin máquina local, no muestra su organización ni «Crear workspace» en el «+»", async () => {
  const { isPaidPlan } = await import("../../src/web/workspace-picker.ts");
  const picker = webWorkspacePicker({
    async call(path) {
      if (path === "identity/sessions") return Response.json({ items: [{ session_id: "s1", contexts: [{ context_id: "ctx_free", org: "org_free", plan: "free", role: "owner", personal: true }] }] });
      return Response.json({ version: 1, items: [{ session_id: "s1", sub: "user_a", email: "a@example.test", contexts: [
        { context_id: "ctx_free", org: "org_free", org_name: "Cuenta de Alejandro", workspaces: [], catalog_state: "empty" },
      ] }] });
    },
    async mutation() { throw new Error("no writes"); },
  }, { store: { getItem: () => null, setItem() {}, removeItem() {} } as unknown as Storage });
  const { organizations, rows } = await picker.catalog();
  // Su cuenta personal no es destino (ni fila deshabilitada) …
  assert.deepEqual(organizations.map(org => pickerDestination(org, rows.length)), ["hidden"]);
  // … y sin ninguna organización de pago el «+» dice «Contratar un plan», no «Crear workspace».
  assert.equal(organizations.some(org => isPaidPlan(org.plan)), false);
  assert.equal(isPaidPlan("pro"), true);
  assert.equal(isPaidPlan("Team"), true);
  assert.equal(isPaidPlan(null), false);
});
