import assert from "node:assert/strict";
import test from "node:test";
import { isPaidPlanKey } from "../../../../packages/host/src/platform.ts";
import { freeOnlyGroups, pendingPlanWelcome, sessionDestination } from "../../../../packages/shell/src/shell/session-rail-view.ts";
import { pickerDestination, webWorkspacePicker } from "../../src/web/workspace-picker.ts";

// P1 de Alejandro y regla 11 de AGENTS.md (2026-11-30): el «+» no lista organizaciones deshabilitadas, y Free sin
// máquina local no ve nada parecido a un workspace (solo el mensaje de Danil Desk y «Contratar un plan»).
const base = { admission_required: false, catalog_state: "empty" as const, plan: null, role: null, status: null };

test("Free sin máquina (personal sin workspaces): su organización no es destino", () => {
  assert.equal(pickerDestination({ ...base, plan: "free", role: "owner" }, 0), "hidden");
  assert.equal(pickerDestination({ ...base, admission_required: true, plan: "free", role: "owner" }, 0), "hidden");
});

test("organización de pago sin workspace: owner o admin ven «Crear tu primer workspace»; un miembro no la ve", () => {
  for (const plan of ["pro", "team", "business", "enterprise", "plan_nuevo_del_servidor"]) {
    assert.equal(pickerDestination({ ...base, plan, role: "owner" }, 0), "create_first", plan);
    assert.equal(pickerDestination({ ...base, plan, role: "admin" }, 0), "create_first", plan);
    assert.equal(pickerDestination({ ...base, plan, role: "member" }, 0), "hidden", plan);
  }
});

test("organización bloqueada (suspendida o terminada): no aparece, aunque tenga workspaces", () => {
  for (const status of ["blocked", "terminated", "suspended"]) {
    assert.equal(pickerDestination({ ...base, plan: "team", role: "owner", status }, 0), "hidden", status);
    assert.equal(pickerDestination({ ...base, catalog_state: "listed", plan: "team", role: "owner", status }, 3), "hidden", status);
    assert.equal(pickerDestination({ ...base, admission_required: true, plan: "team", role: "owner", status }, 0), "hidden", status);
  }
  assert.equal(pickerDestination({ ...base, plan: "team", role: "owner", status: "active" }, 0), "create_first");
});

test("con workspaces se listan; un catálogo que no respondió no deja filas muertas", () => {
  assert.equal(pickerDestination({ ...base, catalog_state: "listed" }, 2), "workspaces");
  assert.equal(pickerDestination({ ...base, catalog_state: "unavailable", plan: "team", role: "owner" }, 0), "hidden");
});

test("un solo criterio de pago: todo lo que no es Free (un plan nuevo cuenta sin recompilar)", () => {
  assert.equal(isPaidPlanKey("free"), false);
  assert.equal(isPaidPlanKey(" Free "), false);
  assert.equal(isPaidPlanKey(null), false);
  assert.equal(isPaidPlanKey("pro"), true);
  assert.equal(isPaidPlanKey("plan_nuevo"), true);
});

test("el «+» de Desk usa la misma regla con los grupos de sesión", () => {
  const group = (over: Record<string, unknown>) => ({ plan: "free", role: "owner", status: null, available: [], added: new Set<string>(), empty_reason: null, ...over }) as Parameters<typeof sessionDestination>[0];
  // Free sin máquina: nada. Free con motor local conectado: su workspace personal sí.
  assert.equal(sessionDestination(group({})), "hidden");
  assert.equal(sessionDestination(group({ available: [{ id: "ws_local", name: "Personal" }] })), "workspaces");
  // De pago sin workspace (owner): crear el primero. Bloqueada: nada. Miembro: nada.
  assert.equal(sessionDestination(group({ plan: "team" })), "create_first");
  assert.equal(sessionDestination(group({ plan: "team", status: "blocked" })), "hidden");
  assert.equal(sessionDestination(group({ plan: "team", role: "member", empty_reason: "no_workspace_access" })), "hidden");
  // Todos ya en el riel: no hay nada que agregar. Catálogo sin responder: su estado con reintento.
  assert.equal(sessionDestination(group({ plan: "team", available: [{ id: "a", name: "A" }], added: new Set(["a"]) })), "hidden");
  assert.equal(sessionDestination(group({ plan: "team", available: null })), "unavailable");
  assert.equal(freeOnlyGroups([{ plan: "free" }]), true);
  assert.equal(freeOnlyGroups([{ plan: "free" }, { plan: "team" }]), false);
  assert.equal(freeOnlyGroups([{ plan: null }]), false, "sin el plan no se asume Free");
});

test("el catálogo toma plan, rol y estado (del catálogo o de los grupos ya leídos, sin otra lectura) y crea en el contexto de esa organización", async () => {
  let created = false;
  const calls: string[] = [];
  const posts: { path: string; context: string | null; key: string | null; body: unknown }[] = [];
  const picker = webWorkspacePicker({
    async call(path) {
      calls.push(path);
      assert.equal(path, "identity/sessions/catalog", "una sola lectura: el catálogo");
      return Response.json({ version: 1, items: [{ session_id: "s1", sub: "user_a", email: "a@example.test", contexts: [
        { context_id: "ctx_free", org: "org_free", org_name: "Cuenta de Ana", workspaces: [], catalog_state: "empty" },
        { context_id: "ctx_team", org: "org_team", org_name: "Equipo", workspaces: created ? [{ account_id: "77", name: "Mi — workspace ✨", engine_workspace_id: "ws_77" }] : [], catalog_state: created ? "listed" : "empty" },
        { context_id: "ctx_old", org: "org_old", org_name: "Los de siempre", workspaces: [], catalog_state: "empty", plan: "team", role: "owner", status: "blocked" },
      ] }] });
    },
    async mutation(path, init) {
      const headers = new Headers(init?.headers);
      posts.push({ path, context: headers.get("X-Danil-Session"), key: headers.get("Idempotency-Key"), body: JSON.parse(String(init?.body)) });
      created = true;
      return Response.json({ id: "77", org: "org_team", name: "Mi — workspace ✨" }, { status: 201 });
    },
  }, {
    store: { getItem: () => null, setItem() {}, removeItem() {} } as unknown as Storage,
    details: (session, org) => session === "s1" ? ({ org_free: { plan: "free", role: "owner", personal: true }, org_team: { plan: "team", role: "owner" } } as Record<string, { plan: string; role: string; personal?: boolean }>)[org] : undefined,
  });
  const { organizations, rows } = await picker.catalog();
  const destinations = Object.fromEntries(organizations.map(org => [org.org, pickerDestination(org, rows.filter(r => r.org === org.org).length)]));
  assert.deepEqual(destinations, { org_free: "hidden", org_team: "create_first", org_old: "hidden" });
  // Nombre con «—» y emoji: la llave es ASCII (un uuid), el nombre va en el cuerpo.
  const key = crypto.randomUUID();
  const { row } = await picker.createFirst(organizations.find(org => org.org === "org_team")!, "Mi — workspace ✨", key);
  assert.deepEqual(posts, [{ path: "workspaces", context: "ctx_team", key, body: { name: "Mi — workspace ✨", placement: { kind: "organization_machine" } } }]);
  assert.equal(row?.account_id, "77");
  assert.equal(row?.context, "ctx_team");
  assert.ok(calls.every(path => path === "identity/sessions/catalog"));
});

test("F7: an owner's paid organization without a name or a first workspace is resumed from the server state", () => {
  const group = (over: Record<string, unknown> = {}) => ({ org: "org_team", org_name: "Nueva organización", context_id: "ctx_team", plan: "team", role: "owner", status: null, available: [], settled: true, ...over });
  const org = (over: Record<string, unknown> = {}) => ({ context_id: "ctx_team", org: "org_team", admission_required: false, plan: "team", catalog_state: "empty" as const, workspace_count: 0, ...over });
  const catalog = (...organizations: ReturnType<typeof org>[]) => ({ status: "ok" as const, organizations });
  assert.deepEqual(pendingPlanWelcome([group()], catalog(org())), { org: "org_team", name: "Nueva organización", step: "workspace" });
  assert.deepEqual(pendingPlanWelcome([group({ available: [{ id: "w1", name: "Ventas" }] })], catalog(org({ catalog_state: "listed", workspace_count: 1, name_state: "provisional" }))), { org: "org_team", name: "Nueva organización", step: "name" });
  assert.equal(pendingPlanWelcome([group({ available: [{ id: "w1", name: "Ventas" }] })], catalog(org({ catalog_state: "listed", workspace_count: 1, name_state: "set" }))), null, "named and with a workspace: nothing pending");
  assert.equal(pendingPlanWelcome([group({ role: "member" })], catalog(org())), null, "a member cannot finish it");
  assert.equal(pendingPlanWelcome([group({ plan: "free", role: "owner" })], catalog(org({ plan: "free" }))), null, "Free never resumes a paid onboarding");
  assert.equal(pendingPlanWelcome([group({ status: "blocked" })], catalog(org())), null, "a cancelled organization is not resumed");
  assert.equal(pendingPlanWelcome([group()], catalog(org({ catalog_state: "unavailable" }))), null, "an unread catalog is not «empty»");
  assert.equal(pendingPlanWelcome([group({ settled: false })], catalog(org())), null);
  assert.equal(pendingPlanWelcome([group()], { status: "error", organizations: [org()] }), null);
});
