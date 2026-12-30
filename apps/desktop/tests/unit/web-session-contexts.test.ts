import assert from "node:assert/strict";
import test from "node:test";
import { EdgeError, type EdgeTransport } from "../../../../packages/platform-client/src/edge.ts";
import { createSessionContexts } from "../../../../packages/shell/src/shell/session-contexts.ts";
import { hasUnavailableAdmittedCatalog, webSessionCommands } from "../../src/web/web-session-contexts.ts";

type Sent = { method: "call" | "mutation"; path: string; headers: Headers; init?: RequestInit };
const sessions = {
  version: 1,
  items: [
    { session_id: "ses_a", sub: "user_a", email: "a@example.com", contexts: [{ context_id: "ctx_personal", org: "org_personal", org_name: "Personal", plan: "free", personal: true }, { context_id: "ctx_x", org: "org_x", org_name: "X", plan: "pro", role: "member" }] },
  ],
  primary: "ses_a",
  default_context: "ctx_personal",
};

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status: 200, ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
}

function fakeEdge(answer: (sent: Sent) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const send = (method: Sent["method"]) => async (path: string, init?: RequestInit) => {
    const entry = { method, path, headers: new Headers(init?.headers), init };
    sent.push(entry);
    const response = await answer(entry);
    if (!response.ok) throw new EdgeError(response.status, null, ((await response.json().catch(() => null)) as { code?: string } | null)?.code ?? null);
    return response;
  };
  const transport: EdgeTransport = { call: send("call"), mutation: send("mutation") };
  return { transport, sent };
}

const echo = (sent: Sent, org: string) => ({ "X-Danil-Session-Applied": sent.headers.get("X-Danil-Session") ?? "", "X-Danil-Session-Applied-Org": org });
const orgOf: Record<string, string> = { ctx_personal: "org_personal", ctx_x: "org_x" };

/** `clearSessionCopies` borra del navegador: aquí, de este almacén. */
function withStorage(store: object, run: () => void) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true, writable: true });
  try { run(); } finally { if (before) Object.defineProperty(globalThis, "localStorage", before); else Reflect.deleteProperty(globalThis, "localStorage"); }
}

test("the status lists every email and organization of the cookie set, like Desk's families", async () => {
  const { transport } = fakeEdge((sent) => (sent.path === "identity/sessions" ? json(sessions) : json({}, { status: 404 })));
  const web = webSessionCommands(transport, { expired: () => assert.fail("not expired") });
  assert.equal(web.answers("danil_session_status"), true);
  assert.equal(web.answers("list_projects"), false);
  const status = (await web.handle("danil_session_status")) as { state: string; sessions: { family: string; sub: string; email: string; contexts: { context_id: string; org: string; plan: string }[] }[]; default_context: string };
  assert.equal(status.state, "connected");
  assert.deepEqual(status.sessions.map((f) => [f.family, f.sub, f.email]), [["ses_a", "user_a", "a@example.com"]]);
  assert.deepEqual(status.sessions[0].contexts.map((c) => [c.context_id, c.org, c.plan]), [["ctx_personal", "org_personal", "free"], ["ctx_x", "org_x", "pro"]]);
  assert.equal(web.contextOf("user_a", "org_x"), "ctx_x");
});

test("a reply with another echo is discarded; a context that left the set never reaches the edge", async () => {
  const { transport, sent } = fakeEdge((s) => (s.path === "identity/sessions" ? json(sessions) : json({ secret: true }, { headers: { "X-Danil-Session-Applied": "ctx_personal", "X-Danil-Session-Applied-Org": "org_personal" } })));
  const web = webSessionCommands(transport, { expired: () => {} });
  await web.handle("danil_session_status");
  await assert.rejects(web.handle("danil_edge_fetch", { method: "GET", path: "/v1/workspaces", context: "ctx_x" }), { detail: "session_echo_mismatch" });
  const before = sent.length;
  await assert.rejects(web.handle("danil_edge_fetch", { method: "GET", path: "/v1/workspaces", context: "ctx_gone" }), { detail: "session_not_in_set" });
  await assert.rejects(web.handle("danil_edge_fetch", { method: "GET", path: "/v1/workspaces" }), { detail: "session_selection_required" });
  await assert.rejects(web.handle("danil_edge_fetch", { method: "GET", path: "https://evil.example/v1/x", context: "ctx_x" }), { detail: "invalid_request" });
  assert.equal(sent.length, before);
});

test("PATCH passes danil_edge_fetch method validation and sends a CSRF mutation with Idempotency-Key", async () => {
  const { transport, sent } = fakeEdge((s) =>
    s.path === "identity/sessions"
      ? json(sessions)
      : json({ project: { id: "prj_12345678", name: "Renamed", version: 2 } }, { headers: echo(s, "org_x") }),
  );
  const web = webSessionCommands(transport, { expired: () => {} });
  await web.handle("danil_session_status");
  const reply = await web.handle("danil_edge_fetch", {
    method: "PATCH",
    path: "/v1/workspaces/42/projects/prj_12345678",
    context: "ctx_x",
    body: { if_version: 1, name: "Renamed" },
    idempotencyKey: "patch-key-1",
  });
  assert.deepEqual(reply, { status: 200, body: { project: { id: "prj_12345678", name: "Renamed", version: 2 } } });
  const last = sent.at(-1)!;
  assert.equal(last.method, "mutation");
  assert.equal(last.init?.method, "PATCH");
  assert.equal(last.path, "workspaces/42/projects/prj_12345678");
  assert.equal(last.headers.get("Content-Type"), "application/json");
  assert.equal(last.headers.get("Idempotency-Key"), "patch-key-1");
  assert.equal(last.init?.body, JSON.stringify({ if_version: 1, name: "Renamed" }));
  await assert.rejects(
    web.handle("danil_edge_fetch", { method: "TRACE", path: "/v1/workspaces/42/projects", context: "ctx_x" }),
    { detail: "invalid_request" },
  );
});

test("a refusal comes back as a reply; a 401 of one context throws for that context and never closes the page", async () => {
  let expired = 0;
  const { transport } = fakeEdge((s) => {
    if (s.path === "identity/sessions") return json(sessions);
    if (s.headers.get("X-Danil-Session") === "ctx_x") return json({ code: "session_expired", context_id: "ctx_x" }, { status: 401, headers: { "content-type": "application/problem+json" } });
    return json({ code: "organization_access_denied" }, { status: 403, headers: { "content-type": "application/problem+json" } });
  });
  const web = webSessionCommands(transport, { expired: () => expired++ });
  await web.handle("danil_session_status");
  await assert.rejects(web.handle("danil_edge_fetch", { method: "GET", path: "/v1/workspaces", context: "ctx_x" }), { detail: "session_expired", status: 401, context: "ctx_x" });
  assert.deepEqual(await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/workspaces", context: "ctx_personal" }), { status: 403, body: { code: "organization_access_denied" } });
  assert.equal(expired, 0);
});

test("signing out one organization or one email uses the partial logout routes", async () => {
  const { transport, sent } = fakeEdge((s) => (s.path === "identity/sessions" ? json(sessions) : new Response(JSON.stringify({ session: null }), { status: 200 })));
  const web = webSessionCommands(transport, { expired: () => {} });
  await web.handle("danil_session_status");
  await web.handle("danil_sign_out", { context: "ctx_x" });
  await web.handle("danil_sign_out", { family: "ses_a" });
  const writes = sent.filter((s) => s.method === "mutation");
  assert.deepEqual(writes.map((s) => s.path), ["identity/contexts/ctx_x/logout", "identity/sessions/ses_a/logout"]);
  assert.ok(writes.every((s) => s.headers.get("Idempotency-Key")));
  await assert.rejects(web.handle("danil_sign_out", { context: "../x" }), { detail: "invalid_request" });
});

test("Desk's createSessionContexts runs unchanged over the cookie adapter", async () => {
  const { transport } = fakeEdge((s) => (s.path === "identity/sessions" ? json(sessions) : json({ id: "user_a" }, { headers: echo(s, orgOf[s.headers.get("X-Danil-Session") ?? ""]) })));
  const web = webSessionCommands(transport, { expired: () => {} });
  const contexts = createSessionContexts(<T,>(command: string, args?: Record<string, unknown>) => web.handle(command, args) as Promise<T>, () => {});
  await contexts.refresh();
  assert.deepEqual(contexts.groups()?.map((g) => [g.context_id, g.org, g.email]), [["ctx_personal", "org_personal", "a@example.com"], ["ctx_x", "org_x", "a@example.com"]]);
  const reply = await contexts.send("ctx_x", "GET", "/v1/identity/me");
  assert.equal(reply.status, 200);
});

test("the window transport sends the open workspace's context and refuses a reply without its echo", async () => {
  const { windowActiveContext } = await import("../../src/web/window-active-context.ts");
  const { setActiveWorkspaceContext } = await import("../../src/lib/workspace-context.ts");
  let applied: [string, string] | null = null;
  const { transport, sent } = fakeEdge((s) => (s.path === "identity/sessions" ? json(sessions) : json({}, { headers: applied ? { "X-Danil-Session-Applied": applied[0], "X-Danil-Session-Applied-Org": applied[1] } : echo(s, orgOf[s.headers.get("X-Danil-Session") ?? ""]) })));
  const web = webSessionCommands(transport, { expired: () => {} });
  await web.handle("danil_session_status");
  const active = windowActiveContext(web);
  const scoped = active.scoped(transport);
  setActiveWorkspaceContext("ctx_x");
  await scoped.call("workspaces/accounts");
  assert.equal(sent.at(-1)!.headers.get("X-Danil-Session"), "ctx_x");
  applied = ["ctx_personal", "org_personal"];
  await assert.rejects(scoped.call("workspaces/accounts"), { code: "session_echo_mismatch" }, "the default context answering is refused");
  applied = ["ctx_x", "org_personal"];
  await assert.rejects(scoped.mutation("workspaces/accounts"), { code: "session_echo_mismatch" });
  applied = null;
  const billing = active.scoped(transport, active.of("org_personal"));
  await billing.mutation("billing/checkout-sessions");
  assert.equal(sent.at(-1)!.headers.get("X-Danil-Session"), "ctx_personal", "billing keeps its own organization while another workspace is open");
  setActiveWorkspaceContext(null);
});

test("a URL can only reopen a workspace of its context's catalog that the person added", async () => {
  const { requestedStartTarget } = await import("../../../../packages/shell/src/shell/organization-start-target.ts");
  const group = { context_id: "ctx_x", org: "org_x", org_name: "X", plan: "pro", family: "ses_a", email: "a@example.com", available: [{ id: "wx1", name: "X Uno" }, { id: "wx2", name: "X Dos" }], added: new Set(["wx1"]), person: "user_a" };
  const families = [{ family: "ses_a", sub: "user_a" }];
  assert.deepEqual(requestedStartTarget([group], families, "?workspace=wx1&org=org_x&account=user_a"), { id: "wx1", context: "ctx_x" });
  assert.equal(requestedStartTarget([group], families, "?workspace=wx2&org=org_x&account=user_a"), null, "not added");
  assert.equal(requestedStartTarget([group], families, "?workspace=wb&org=org_x&account=user_a"), null, "another organization's workspace");
  assert.equal(requestedStartTarget([group], families, "?workspace=wx1&org=org_x&account=user_b"), null, "another email");
});

test("billing of each organization goes with that organization's context, also on the payment return of another one", async () => {
  const { windowActiveContext } = await import("../../src/web/window-active-context.ts");
  const { setActiveWorkspaceContext } = await import("../../src/lib/workspace-context.ts");
  const { billingV2 } = await import("../../../../packages/platform-client/src/treasury.ts");
  const { transport, sent } = fakeEdge((s) => {
    if (s.path === "identity/sessions") return json(sessions);
    const context = s.headers.get("X-Danil-Session") ?? "";
    return json({ organization_id: orgOf[context], plan_key: "pro", state: "active", payer: { is_you: true } }, { headers: echo(s, orgOf[context]) });
  });
  const web = webSessionCommands(transport, { expired: () => {} });
  await web.handle("danil_session_status");
  const active = windowActiveContext(web);
  setActiveWorkspaceContext("ctx_personal");
  const forOrg = active.billingFor(transport, "user_a");
  const x = await billingV2(forOrg("org_x"), "org_x").organization();
  assert.equal(sent.at(-1)!.headers.get("X-Danil-Session"), "ctx_x", "the return of X's payment reads X with X's context while the personal one is open");
  assert.ok(x, "no billing_organization_mismatch");
  await billingV2(forOrg("org_personal"), "org_personal").organization();
  assert.equal(sent.at(-1)!.headers.get("X-Danil-Session"), "ctx_personal");
  setActiveWorkspaceContext(null);
});

test("the Free router of a workspace open in X gets X's platform account, never another organization's", async () => {
  const { windowActiveContext } = await import("../../src/web/window-active-context.ts");
  const { setActiveWorkspaceContext } = await import("../../src/lib/workspace-context.ts");
  const { transport } = fakeEdge(() => json(sessions));
  const web = webSessionCommands(transport, { expired: () => {} });
  await web.handle("danil_session_status");
  const accounts: Record<string, Record<string, string>> = { ctx_x: { wx1: "acc_x1" }, ctx_personal: { wp: "acc_p" } };
  const identity = windowActiveContext(web).freeRouterIdentity((context, engine) => accounts[context]?.[engine] ?? null);
  setActiveWorkspaceContext("ctx_x");
  assert.deepEqual(await identity("wx1"), { sub: "user_a", list: { active_workspace_id: "acc_x1", items: [{ id: "acc_x1", org: "org_x" }] } });
  assert.equal(await identity("wp"), null, "a workspace of the personal org is not in X's catalog");
  setActiveWorkspaceContext(null);
});

test("windowActiveContext prefers the remembered (org, account) before activeWorkspaceContext is set, and last-workspace clears on logout", async () => {
  const { windowActiveContext } = await import("../../src/web/window-active-context.ts");
  const { setActiveWorkspaceContext } = await import("../../src/lib/workspace-context.ts");
  const { readLastWorkspace, writeLastWorkspace, WEB_LAST_WORKSPACE_KEY } = await import("../../../../packages/session/src/last-workspace.ts");
  const { clearSessionCopies } = await import("../../../../packages/session/src/session-storage.ts");
  // Sin organización activa guardada en el servidor (`default_context`): manda la recordada en este navegador.
  const { transport } = fakeEdge(() => json({ ...sessions, default_context: undefined }));
  const web = webSessionCommands(transport, { expired: () => {} });
  await web.handle("danil_session_status");

  const backing = new Map<string, string>();
  const store = {
    get length() { return backing.size; },
    key: (i: number) => [...backing.keys()][i] ?? null,
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => void backing.set(k, v),
    removeItem: (k: string) => void backing.delete(k),
  };

  setActiveWorkspaceContext(null);
  writeLastWorkspace({ workspace: "wx1", org: "org_x", account: "user_a" }, store, WEB_LAST_WORKSPACE_KEY);
  assert.deepEqual(readLastWorkspace(store, WEB_LAST_WORKSPACE_KEY), { workspace: "wx1", org: "org_x", account: "user_a" });
  const active = windowActiveContext(web, { preferred: () => readLastWorkspace(store, WEB_LAST_WORKSPACE_KEY) });
  assert.equal(active.current()?.context, "ctx_x", "startup prefers the remembered organization over personal");

  withStorage(store, () => clearSessionCopies());
  assert.equal(readLastWorkspace(store, WEB_LAST_WORKSPACE_KEY), null, "signing out clears the remembered web workspace");
  assert.equal(active.current()?.context, "ctx_personal", "without a remembered workspace, falls back to personal");
});

test("last login organization keeps only WorkOS org ids and survives clearSessionCopies", async () => {
  const { readLastLoginOrg, writeLastLoginOrg, isWorkosOrganizationId, WEB_LAST_LOGIN_ORG_KEY } = await import("../../../../packages/session/src/last-workspace.ts");
  const { clearSessionCopies } = await import("../../../../packages/session/src/session-storage.ts");
  const backing = new Map<string, string>();
  const store = {
    get length() { return backing.size; },
    key: (i: number) => [...backing.keys()][i] ?? null,
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => void backing.set(k, v),
    removeItem: (k: string) => void backing.delete(k),
  };

  assert.equal(isWorkosOrganizationId("org_danil"), true);
  assert.equal(isWorkosOrganizationId("personal:user_a"), false);
  assert.equal(isWorkosOrganizationId("org_"), false);
  assert.equal(isWorkosOrganizationId("org_bad id"), false);

  writeLastLoginOrg("org_danil", store);
  assert.equal(store.getItem(WEB_LAST_LOGIN_ORG_KEY), "org_danil");
  assert.equal(readLastLoginOrg(store), "org_danil");

  withStorage(store, () => clearSessionCopies());
  assert.equal(readLastLoginOrg(store), "org_danil", "the non-sensitive WorkOS login org hint survives cache wipe on session expiry");

  writeLastLoginOrg("personal:user_a", store);
  assert.equal(readLastLoginOrg(store), null, "writing a non-WorkOS org clears the hint instead of persisting it");
});

test("webRailCatalog does not latch settled on transient 503 or network errors and recovers on retry", async () => {
  const { webRailCatalog } = await import("../../../../packages/session/src/web-rail-catalog.ts");
  let mode: "throw" | "503" | "200" = "throw";
  const catalog = webRailCatalog({
    handle: async () => {
      if (mode === "throw") throw new Error("network");
      if (mode === "503") return { status: 503, body: { code: "unavailable" } };
      return {
        status: 200,
        body: {
          items: [{ contexts: [{ context_id: "ctx_danil", catalog_state: "listed", workspaces: [{ account_id: "130", engine_workspace_id: "fqgx1w8m", name: "Danil Workspace" }] }] }],
        },
      };
    },
  });

  await catalog.refresh();
  assert.equal(catalog.settled(), false, "network failure must not mark catalog settled");
  assert.equal(catalog.status(), "error");
  assert.equal(catalog.workspaces("ctx_danil"), null);

  mode = "503";
  await catalog.refresh();
  assert.equal(catalog.settled(), false, "transient 503 must not mark catalog settled");
  assert.equal(catalog.status(), "error");

  mode = "200";
  await catalog.refresh();
  assert.equal(catalog.settled(), true, "200 marks catalog settled");
  assert.equal(catalog.status(), "ok");
  assert.deepEqual(catalog.workspaces("ctx_danil"), [{ id: "fqgx1w8m", name: "Danil Workspace", account: "130" }]);
});

test("webRailCatalog preserves unadmitted organizations and distinguishes 404/501 from 200", async () => {
  const { webRailCatalog } = await import("../../../../packages/session/src/web-rail-catalog.ts");
  const { freeWithoutWorkspaces } = await import("../../../../packages/shell/src/shell/session-rail-view.ts");
  const freeGroup = { plan: "free", free: undefined, available: [], settled: true, empty_reason: null };

  let reply: { status: number; body?: unknown } = { status: 404 };
  const catalog = webRailCatalog({ handle: async () => reply });
  assert.equal(catalog.status(), "pending");

  await catalog.refresh();
  assert.equal(catalog.settled(), true);
  assert.equal(catalog.status(), "unsupported");
  assert.deepEqual(catalog.organizations(), []);
  assert.equal(freeWithoutWorkspaces([freeGroup], { status: catalog.status(), organizations: catalog.organizations() }), false);

  reply = {
    status: 200,
    body: {
      items: [
        {
          contexts: [
            { context_id: "ctx_free", org: "org_personal", admission_required: false, plan: "free", catalog_state: "empty", workspaces: null },
            { context_id: null, org: "org_team", admission_required: true, plan: "team", catalog_state: "listed", workspaces: null },
          ],
        },
      ],
    },
  };
  await catalog.refresh();
  assert.equal(catalog.status(), "ok");
  assert.deepEqual(catalog.workspaces("ctx_free"), []);
  assert.deepEqual(catalog.organizations(), [
    { context_id: "ctx_free", org: "org_personal", admission_required: false, plan: "free", catalog_state: "empty", workspace_count: 0 },
    { context_id: null, org: "org_team", admission_required: true, plan: "team", catalog_state: "listed", workspace_count: 0 },
  ]);
  assert.equal(freeWithoutWorkspaces([freeGroup], { status: catalog.status(), organizations: catalog.organizations() }), false);

  reply = {
    status: 200,
    body: {
      items: [
        {
          contexts: [
            { context_id: "ctx_free", org: "org_personal", admission_required: false, plan: "free", catalog_state: "empty", workspaces: null },
          ],
        },
      ],
    },
  };
  await catalog.refresh();
  assert.equal(freeWithoutWorkspaces([freeGroup], { status: catalog.status(), organizations: catalog.organizations() }), true);
});

test("me is the person's: three contexts of the same email read it once, and an identity write rereads it", async () => {
  const { transport, sent } = fakeEdge((s) => (s.path === "identity/sessions" ? json(sessions) : json({ id: "user_a" }, { headers: echo(s, orgOf[s.headers.get("X-Danil-Session") ?? ""]) })));
  const web = webSessionCommands(transport, { expired: () => {} });
  await web.handle("danil_session_status");
  const replies = await Promise.all(["ctx_personal", "ctx_x", "ctx_personal"].map((context) => web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context })));
  assert.deepEqual(replies, [0, 1, 2].map(() => ({ status: 200, body: { id: "user_a" } })));
  await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_x" });
  assert.equal(sent.filter((s) => s.path === "identity/me").length, 1);
  await web.handle("danil_edge_fetch", { method: "POST", path: "/v1/identity/me/welcome", context: "ctx_x" });
  await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_x" });
  assert.equal(sent.filter((s) => s.path === "identity/me").length, 2);
});

test("con dos cuentas, `me` lo contesta la persona del contexto pedido y no la primera", async () => {
  const { setEdgeContext } = await import("../../../../packages/platform-client/src/client.ts");
  const two = { items: [{ session_id: "fam_a", sub: "user_a", contexts: [{ context_id: "ctx_a", org: "org_a" }] }, { session_id: "fam_b", sub: "user_b", contexts: [{ context_id: "ctx_b", org: "org_b" }, { context_id: "ctx_b2", org: "org_b2" }] }], default_context: "ctx_a" };
  const orgs: Record<string, string> = { ctx_a: "org_a", ctx_b: "org_b", ctx_b2: "org_b2" };
  const open = async (dead?: string, set: unknown = two) => {
    const { transport, sent } = fakeEdge((s) => {
      if (s.path === "identity/sessions") return json(set);
      const context = s.headers.get("X-Danil-Session");
      if (context && context === dead) throw new EdgeError(401, null, "session_not_in_set");
      return json({ id: (context ?? "ctx_a").startsWith("ctx_b") ? "user_b" : "user_a" }, { headers: echo(s, orgs[context ?? ""]) });
    });
    const web = webSessionCommands(transport, { expired: () => {} });
    await web.handle("danil_session_status");
    const me = async (context: string) => ((await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context })) as { body: { id: string } }).body.id;
    return { me, asked: () => sent.filter((s) => s.path === "identity/me").map((s) => s.headers.get("X-Danil-Session")) };
  };
  try {
    const cold = await open();
    assert.deepEqual([await cold.me("ctx_b2"), await cold.me("ctx_a"), await cold.me("ctx_b")], ["user_b", "user_a", "user_b"]);
    assert.deepEqual(cold.asked(), ["ctx_b2", null], "una lectura por persona; la principal, sin contexto");
    setEdgeContext("https://edge.example", () => "ctx_b");
    const seen = await open();
    assert.equal(await seen.me("ctx_b2"), "user_b");
    assert.deepEqual(seen.asked(), ["ctx_b"], "con el contexto que se está viendo, si es suyo");
    const stale = await open("ctx_b");
    assert.equal(await stale.me("ctx_b2"), "user_b");
    assert.deepEqual(stale.asked(), ["ctx_b", "ctx_b2"], "si ese ya no vale, con el de quien pregunta");
    setEdgeContext(null);
    // Una organización vencida no deja sin persona a las demás de su cuenta: preguntan todas a la vez.
    const expired = await open("ctx_b");
    assert.deepEqual(await Promise.all(["ctx_b", "ctx_b2"].map(expired.me)), ["user_b", "user_b"]);
    assert.deepEqual(expired.asked(), ["ctx_b", "ctx_b2"]);
    // La principal no siempre es la primera de la lista; y la misma persona con dos sesiones sigue sin contexto.
    const later = await open(undefined, { ...two, primary: "fam_b", default_context: "ctx_b" });
    assert.equal(await later.me("ctx_a"), "user_a");
    assert.deepEqual(later.asked(), ["ctx_a"]);
    const same = await open(undefined, { ...two, items: two.items.map((f) => ({ ...f, sub: "user_a" })) });
    await same.me("ctx_b");
    assert.deepEqual(same.asked(), [null]);
    // La sesión principal se cerró y queda la otra cuenta: sin contexto no contestaría nadie.
    const orphan = await open(undefined, { items: [two.items[1]], primary: null, default_context: null });
    assert.equal(await orphan.me("ctx_b"), "user_b");
    assert.deepEqual(orphan.asked(), ["ctx_b"]);
  } finally { setEdgeContext(null); }
});

test("the active organization is the last active one stored in identity (default_context), over the one remembered here; a link wins", async () => {
  const { windowActiveContext } = await import("../../src/web/window-active-context.ts");
  const { setActiveWorkspaceContext } = await import("../../src/lib/workspace-context.ts");
  const { transport } = fakeEdge(() => json({ ...sessions, default_context: "ctx_x" }));
  const web = webSessionCommands(transport, { expired: () => {} });
  await web.handle("danil_session_status");
  setActiveWorkspaceContext(null);
  const remembered = () => ({ workspace: "wp", org: "org_personal", account: "user_a" });
  assert.equal(windowActiveContext(web, { preferred: remembered }).current()?.context, "ctx_x");
  assert.equal(windowActiveContext(web, { preferred: remembered, linked: () => true }).current()?.context, "ctx_personal");
});

test("hasUnavailableAdmittedCatalog distinguishes admitted unavailable from listed/empty/unadmitted", () => {
  assert.equal(hasUnavailableAdmittedCatalog(null), false);
  assert.equal(hasUnavailableAdmittedCatalog({ items: [{ contexts: [{ context_id: null, catalog_state: "unavailable", workspaces: null }] }] }), false);
  assert.equal(hasUnavailableAdmittedCatalog({ items: [{ contexts: [{ context_id: "ctx_danil", catalog_state: "listed", workspaces: [] }, { context_id: null, catalog_state: "listed", workspaces: null }] }] }), false);
  assert.equal(hasUnavailableAdmittedCatalog({ items: [{ contexts: [{ context_id: "ctx_danil", catalog_state: "empty", workspaces: null }] }] }), false);
  assert.equal(hasUnavailableAdmittedCatalog({ items: [{ contexts: [{ context_id: "ctx_danil", catalog_state: "unavailable", workspaces: null }] }] }), true);
});

test("webSessionCommands skips caching degraded admitted unavailable catalog responses but caches complete ones", async () => {
  let catalogCall = 0;
  const { transport } = fakeEdge((s) => {
    if (s.path === "identity/sessions") return json(sessions);
    if (s.path === "identity/sessions/catalog") {
      catalogCall += 1;
      return catalogCall === 1
        ? json({ items: [{ contexts: [{ context_id: "ctx_personal", org: "org_personal", catalog_state: "unavailable", workspaces: null }, { context_id: null, org: "org_team", catalog_state: "listed", workspaces: null }] }] })
        : json({ items: [{ contexts: [{ context_id: "ctx_personal", org: "org_personal", catalog_state: "listed", workspaces: [{ account_id: "1", engine_workspace_id: "wp", name: "Personal" }] }] }] });
    }
    return json({});
  });
  const web = webSessionCommands(transport, { expired: () => {} });
  await web.handle("danil_session_status");
  await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/sessions/catalog" });
  await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/sessions/catalog" });
  await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/sessions/catalog" });
  assert.equal(catalogCall, 2, "degraded reply triggers a real reread, then the healthy 200 is cached");
});

test("webRailCatalog retries unavailable admitted catalogs with bounded backoff, pauses when hidden, and settles after limit", async () => {
  const { webRailCatalog } = await import("../../../../packages/session/src/web-rail-catalog.ts");
  type Scheduled = { fn: () => void; ms: number; cleared: boolean };
  const scheduled: Scheduled[] = [];
  const schedule = (fn: () => void, ms: number) => {
    const entry: Scheduled = { fn, ms, cleared: false };
    scheduled.push(entry);
    return entry as unknown as ReturnType<typeof setTimeout>;
  };
  const cancel = (handle: ReturnType<typeof setTimeout>) => {
    (handle as unknown as Scheduled).cleared = true;
  };

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  // 1) Recovers cleanly on retry without stalling on hidden tabs.
  let visible = false;
  let calls = 0;
  const controller1 = new AbortController();
  const c1 = webRailCatalog(
    {
      handle: async () => {
        calls += 1;
        if (calls === 1) {
          return { status: 200, body: { items: [{ contexts: [{ context_id: "ctx_danil", org: "org_d", catalog_state: "unavailable", workspaces: null }] }] } };
        }
        return { status: 200, body: { items: [{ contexts: [{ context_id: "ctx_danil", org: "org_d", catalog_state: "listed", workspaces: [{ account_id: "130", engine_workspace_id: "fqgx1w8m", name: "Danil Workspace" }] }] }] } };
      },
    },
    { retryDelaysMs: [1000, 2000], signal: controller1.signal, isVisible: () => visible, schedule, cancel },
  );

  await c1.refresh();
  assert.equal(c1.settled(), false);
  assert.equal(c1.retrying(), true);
  assert.deepEqual(scheduled.map((s) => s.ms), [1000]);

  // Timer fires while tab is hidden -> no network call until visible.
  scheduled[0].fn();
  assert.equal(calls, 1);
  assert.equal(c1.retrying(), false);
  visible = true;
  c1.onVisible();
  await flush();
  assert.equal(calls, 2);
  assert.equal(c1.settled(), true);
  assert.equal(c1.retrying(), false);
  assert.deepEqual(c1.workspaces("ctx_danil"), [{ id: "fqgx1w8m", name: "Danil Workspace", account: "130" }]);

  // 2) Exhausting bounded retries settles the rail instead of hanging forever.
  scheduled.length = 0;
  let attempts = 0;
  const c2 = webRailCatalog(
    {
      handle: async () => {
        attempts += 1;
        return { status: 200, body: { items: [{ contexts: [{ context_id: "ctx_danil", org: "org_d", catalog_state: "unavailable", workspaces: null }] }] } };
      },
    },
    { retryDelaysMs: [100, 200], isVisible: () => true, schedule, cancel },
  );
  await c2.refresh();
  assert.equal(c2.settled(), false);
  assert.equal(c2.retrying(), true);
  scheduled[0].fn();
  await flush();
  assert.equal(c2.settled(), false);
  assert.equal(c2.retrying(), true);
  scheduled[1].fn();
  await flush();
  assert.equal(attempts, 3);
  assert.equal(c2.settled(), true);
  assert.equal(c2.retrying(), false);

  // 3) AbortSignal cancels any pending retry timer.
  scheduled.length = 0;
  const controller3 = new AbortController();
  const c3 = webRailCatalog(
    { handle: async () => ({ status: 200, body: { items: [{ contexts: [{ context_id: "ctx_danil", org: "org_d", catalog_state: "unavailable", workspaces: null }] }] } }) },
    { retryDelaysMs: [1000], signal: controller3.signal, schedule, cancel },
  );
  await c3.refresh();
  assert.equal(scheduled[0].cleared, false);
  controller3.abort();
  assert.equal(scheduled[0].cleared, true);
  assert.equal(c3.retrying(), false);
});

test("a 401 with the session open closes only when identity repeats it; a transient one, a 5xx or a cut keep it", async () => {
  const dead = () => json({ code: "session_expired" }, { status: 401, headers: { "content-type": "application/problem+json" } });
  const empty = () => json({ version: 1, items: [], primary: null, default_context: null });
  const down = () => json({ code: "unavailable" }, { status: 503, headers: { "content-type": "application/problem+json" } });
  const cases: [string, (() => Response)[], number][] = [
    ["revoked", [dead, dead], 1],
    ["every session of the set closed", [empty, empty], 1],
    ["an empty set and then the sessions again", [empty, () => json(sessions)], 0],
    ["transient 401", [dead, () => json(sessions)], 0],
    ["401 and then a 503", [dead, down, down], 0],
    ["503", [down], 0],
    ["network cut", [() => { throw new TypeError("network"); }], 0],
  ];
  for (const [name, answers, closes] of cases) {
    let expired = 0;
    const queue = [() => json(sessions), ...answers];
    const { transport } = fakeEdge(() => (queue.length > 1 ? queue.shift()! : queue[0])());
    const web = webSessionCommands(transport, { expired: () => expired++, confirmMs: 1 });
    await web.handle("danil_session_status");
    await web.handle("danil_session_status", { fresh: true }).catch(() => {});
    assert.equal(expired, closes, name);
  }
});

test("several 401 at once are one confirmation and one close", async () => {
  let expired = 0, reads = 0;
  const { transport } = fakeEdge(() => (reads++ === 0 ? json(sessions) : json({ code: "session_expired" }, { status: 401, headers: { "content-type": "application/problem+json" } })));
  const web = webSessionCommands(transport, { expired: () => expired++, confirmMs: 1 });
  await web.handle("danil_session_status");
  await Promise.all([1, 2, 3].map(() => web.handle("danil_session_status", { fresh: true }).catch(() => {})));
  assert.equal(reads, 3, "the first read, the 401 and its confirmation");
  assert.ok(expired >= 1);
});

test("ending the session clears every person and seals late writes; a person change keeps the live one", async () => {
  const { clearSessionCopies, hasSessionCopies } = await import("../../../../packages/session/src/session-storage.ts");
  const { escribirPref } = await import("../../../../packages/session/src/prefs.ts");
  const { rememberRoster } = await import("../../../../packages/ui/src/lib/handlerRoster.ts");
  const { sealSessionCopies } = await import("../../../../packages/ui/src/lib/session-copies.ts");
  const backing = new Map<string, string>();
  const store = {
    get length() { return backing.size; },
    key: (i: number) => [...backing.keys()][i] ?? null,
    getItem: (k: string) => backing.get(k) ?? null,
    setItem: (k: string, v: string) => void backing.set(k, v),
    removeItem: (k: string) => void backing.delete(k),
  };
  const fill = () => { for (const k of ["danil.web.a.x", "danil.web.b.x", "danil.taskQueue", "harness.layout.machines.last_answer", "danil.agents.catalog.v1:x", "danil.extensions.resolved.v1.o", "harness.theme"]) backing.set(k, "1"); };
  sealSessionCopies(false);
  withStorage(store, () => {
    fill();
    clearSessionCopies("a");
    assert.deepEqual([...backing.keys()], ["danil.web.b.x", "danil.taskQueue", "harness.theme"]);
    rememberRoster("p", []);
    assert.equal(backing.has("harness:roster:p"), true, "the live session keeps saving");
    fill();
    assert.equal(hasSessionCopies(), true);
    clearSessionCopies();
    escribirPref("chat.outbox", [{ text: "late" }]);
    escribirPref("machines.last_answer", {});
    rememberRoster("p", []);
    assert.deepEqual([...backing.keys()], ["harness.theme"], "a late answer cannot bring copies back");
    assert.equal(hasSessionCopies(), false);
    sealSessionCopies(false);
  });
});
