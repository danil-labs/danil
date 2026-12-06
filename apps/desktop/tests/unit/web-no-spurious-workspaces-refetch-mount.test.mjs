import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";
import { engine, fleet } from "../helpers/fake-relay.mjs";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/e5-window-fixture.tsx");
const TICK = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

const until = async (read, max = 100) => {
  for (let i = 0; i < max; i++) {
    if (read()) return true;
    await TICK(20);
  }
  return false;
};

const PNG_A1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x01,
]);
const PNG_A2 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x02,
]);
const PNG_B = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x03,
]);
const toDataUrl = (bytes) => `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;

async function withDom(fn) {
  const dir = await mkdtemp(join(tmpdir(), "danil-e5-window-"));
  const dom = new JSDOM('<main id="root"></main>', { url: "http://localhost/" });
  const keys = [
    "window", "document", "navigator", "localStorage", "sessionStorage", "HTMLElement",
    "Element", "HTMLHeadElement", "SVGElement", "DocumentFragment", "Node",
    "MutationObserver", "Event", "MouseEvent", "KeyboardEvent", "PointerEvent",
    "CustomEvent", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
    "ResizeObserver",
  ];
  const saved = new Map();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const value =
      key === "window"
        ? dom.window
        : key === "ResizeObserver"
          ? class { observe() {} unobserve() {} disconnect() {} }
          : key === "PointerEvent"
            ? dom.window.MouseEvent
            : dom.window[key];
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  dom.window.localStorage.clear();
  dom.window.sessionStorage.clear();
  const mainStubPlugin = {
    name: "e5-stub-app-main",
    enforce: "pre",
    resolveId(source, importer) {
      if (source === "../app/main" && importer?.replaceAll("\\", "/").endsWith("/packages/shell/src/web/window.tsx")) {
        return "\0e5-main-stub";
      }
      return null;
    },
    load(id) {
      if (id === "\0e5-main-stub") {
        return "export const disposeWindow = () => {}; export const whenMounted = Promise.resolve(); export const mountApp = () => Promise.resolve(); export const machineNamesChanged = () => {}; export const refetchMachines = async () => {};";
      }
      return null;
    },
  };
  try {
    await build({
      configFile: false,
      logLevel: "silent",
      define: { __TERMINUS_VERSION__: '"0.3.5-e5-test"' },
      plugins: [solid(), mainStubPlugin],
      resolve: { conditions: ["browser"] },
      build: {
        outDir: dir,
        target: "esnext",
        minify: false,
        lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" },
        rollupOptions: { output: { inlineDynamicImports: true } },
      },
    });
    const mod = await import(pathToFileURL(join(dir, "fixture.mjs")).href);
    await fn(mod, dom.window, dom.window.document.getElementById("root"));
  } finally {
    dom.window.close();
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    await rm(dir, { recursive: true, force: true });
  }
}

test("E5 mounted window: 3 unchanged refresh() cycles trigger 0 forget(), 0 reads.invalidate(), 0 GET /v1/workspaces, while real changes invalidate properly", async () => {
  await withDom(async (mod, w, root) => {
    const prevWs = globalThis.WebSocket;
    let clock = 0;
    let machineNameA = "VM Alpha";
    let reverseMachines = false;
    let extraContext = false;
    let workspaceTitleA = "Alpha";
    let logoVersionA = 1;
    let logoBytesA = PNG_A1;

    const counts = {
      sessions: 0,
      me: 0,
      catalog: 0,
      workspacesByCtx: { ctx_a: 0, ctx_b: 0, ctx_c: 0 },
      logoImageById: { "101": 0, "202": 0 },
      listWorkspacesRpc: 0,
    };

    const f = fleet({
      m_a: {
        state: "online",
        table: {
          ...engine,
          list_workspaces: () => {
            counts.listWorkspacesRpc += 1;
            return {
              workspaces: [
                { id: "ws_a", name: workspaceTitleA, context_root: null },
                { id: "ws_b", name: "Beta", context_root: null },
              ],
              active: "ws_a",
            };
          },
          workspaces_startup: () => ({
            workspaces: [
              { id: "ws_a", name: workspaceTitleA, context_root: null },
              { id: "ws_b", name: "Beta", context_root: null },
            ],
            active: "ws_a",
          }),
        },
      },
      m_b: {
        state: "online",
        table: {
          ...engine,
          list_workspaces: () => ({
            workspaces: [{ id: "ws_b", name: "Beta", context_root: null }],
            active: "ws_b",
          }),
        },
      },
    });

    class MockWebSocket {
      constructor(url, protocols) {
        return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols);
      }
    }
    w.WebSocket = MockWebSocket;
    globalThis.WebSocket = MockWebSocket;

    const orgByCtx = { ctx_a: "org_a", ctx_b: "org_b", ctx_c: "org_c" };
    const echo = (ctx, body, init = {}) =>
      Response.json(body, {
        ...init,
        headers: {
          ...(init.headers ?? {}),
          "X-Danil-Session-Applied": ctx,
          "X-Danil-Session-Applied-Org": orgByCtx[ctx] ?? "",
        },
      });

    const fetchImpl = async (input, init = {}) => {
      const url = new URL(String(input));
      const ctx = new Headers(init.headers).get("X-Danil-Session") ?? "";
      const method = (init.method ?? "GET").toUpperCase();

      if (url.pathname === "/v1/identity/csrf") {
        return Response.json({ csrf_token: "csrf-e5" });
      }
      if (url.pathname === "/v1/identity/sessions") {
        counts.sessions += 1;
        const contexts = [
          { context_id: "ctx_a", org: "org_a", org_name: "Org A", plan: "pro", status: "active", personal: true },
          { context_id: "ctx_b", org: "org_b", org_name: "Org B", plan: "team", status: "active" },
          ...(extraContext
            ? [{ context_id: "ctx_c", org: "org_c", org_name: "Org C", plan: "pro", status: "active" }]
            : []),
        ];
        return Response.json({
          version: 1,
          primary: "ses_1",
          default_context: "ctx_a",
          items: [{ session_id: "ses_1", sub: "user_1", email: "qa@example.test", contexts }],
        });
      }
      if (url.pathname === "/v1/identity/sessions/catalog") {
        counts.catalog += 1;
        return Response.json({
          version: 1,
          items: [
            {
              session_id: "ses_1",
              sub: "user_1",
              email: "qa@example.test",
              contexts: [
                {
                  context_id: "ctx_a",
                  org: "org_a",
                  org_name: "Org A",
                  catalog_state: "listed",
                  workspaces: [{ account_id: "101", engine_workspace_id: "ws_a", name: workspaceTitleA }],
                },
                {
                  context_id: "ctx_b",
                  org: "org_b",
                  org_name: "Org B",
                  catalog_state: "listed",
                  workspaces: [{ account_id: "202", engine_workspace_id: "ws_b", name: "Beta" }],
                },
              ],
            },
          ],
        });
      }
      if (url.pathname === "/v1/identity/me") {
        counts.me += 1;
        return echo(ctx, { id: "user_1", name: "QA", email: "qa@example.test", workspace: "ws_a", organizations: [] });
      }
      if (url.pathname === "/v1/machines") {
        if (ctx === "ctx_a") {
          const rows = [
            { machine_id: "m_a", name: machineNameA, state: "running", connection: "connected", kind: "organization", organization_id: "org_a" },
            { machine_id: "m_a2", name: "VM Alpha 2", state: "stopped", connection: "disconnected", kind: "organization", organization_id: "org_a" },
          ];
          return echo(ctx, { items: reverseMachines ? [...rows].reverse() : rows, next_cursor: null });
        }
        if (ctx === "ctx_b") {
          return echo(ctx, {
            items: [{ machine_id: "m_b", name: "VM Beta", state: "running", connection: "connected", kind: "organization", organization_id: "org_b" }],
            next_cursor: null,
          });
        }
        return echo(ctx, { items: [], next_cursor: null });
      }
      if (/^\/v1\/machines\/[^/]+\/tickets$/.test(url.pathname)) {
        const id = url.pathname.split("/")[3];
        if (id === "m_a2") {
          return echo(ctx, { code: "machine_stopped" }, { status: 409, headers: { "content-type": "application/problem+json" } });
        }
        return echo(
          ctx,
          {
            ticket: "t-1",
            url: `wss://connect.danil.ai/v1/machines/${id}/session`,
            protocol: "danil.machine-session.v1",
            expires_at: "2099-01-01T00:00:00Z",
          },
          { status: 201 },
        );
      }
      if (url.pathname === "/v1/workspaces") {
        counts.workspacesByCtx[ctx] = (counts.workspacesByCtx[ctx] ?? 0) + 1;
        if (ctx === "ctx_a") {
          return echo(ctx, {
            items: [{
              id: "101",
              org: "org_a",
              name: workspaceTitleA,
              engine_workspace_id: "ws_a",
              logo_version: logoVersionA,
              logo_url: logoBytesA ? `/v1/workspaces/101/logo?v=${logoVersionA}` : null,
            }],
            next_cursor: null,
          });
        }
        if (ctx === "ctx_b") {
          return echo(ctx, {
            items: [{
              id: "202",
              org: "org_b",
              name: "Beta",
              engine_workspace_id: "ws_b",
              logo_version: 1,
              logo_url: "/v1/workspaces/202/logo?v=1",
            }],
            next_cursor: null,
          });
        }
        return echo(ctx, { items: [], next_cursor: null });
      }
      if (url.pathname === "/v1/workspaces/101/logo") {
        if (method === "PUT") {
          logoVersionA += 1;
          logoBytesA = PNG_A2;
          return echo(ctx, { id: "101", logo_version: logoVersionA, logo_url: `/v1/workspaces/101/logo?v=${logoVersionA}` });
        }
        if (method === "DELETE") {
          logoVersionA += 1;
          logoBytesA = null;
          return echo(ctx, { id: "101", logo_version: logoVersionA, logo_url: null });
        }
        counts.logoImageById["101"] += 1;
        return new Response(logoBytesA, { status: 200, headers: { "content-type": "image/png" } });
      }
      if (url.pathname === "/v1/workspaces/202/logo") {
        counts.logoImageById["202"] += 1;
        return new Response(PNG_B, { status: 200, headers: { "content-type": "image/png" } });
      }
      return echo(ctx, {}, { status: 404 });
    };

    const events = { machines: 0, resync: 0, workspaceName: 0 };
    const onMachines = () => { events.machines += 1; };
    const onResync = () => { events.resync += 1; };
    const onWorkspaceName = () => { events.workspaceName += 1; };
    w.addEventListener("harness:machines", onMachines);
    w.addEventListener("harness:service-resync", onResync);
    w.addEventListener("harness:workspace-name", onWorkspaceName);

    const app = mod.bootE5Harness({
      root,
      origin: "https://edge.test",
      now: () => clock,
      fetchImpl,
    });
    try {

    // Initial boot: status + catalog + logo preload.
    await app.sessions.handle("danil_session_status");
    await app.rail.refresh();
    await app.preloadOrganizationLogos([
      { context: "ctx_a", id: "ws_a", logo: null },
      { context: "ctx_b", id: "ws_b", logo: null },
    ]);
    assert.equal(app.cachedOrganizationLogo("ctx_a", "ws_a"), toDataUrl(PNG_A1));
    assert.equal(app.cachedOrganizationLogo("ctx_b", "ws_b"), toDataUrl(PNG_B));
    assert.deepEqual(counts.workspacesByCtx, { ctx_a: 1, ctx_b: 1, ctx_c: 0 });

    // Cycle 1 at clock=1_000: first inventory settlement.
    clock = 1_000;
    assert.equal(await app.win.refresh(), true);
    await until(() => f.relays.m_a.sockets.length >= 1 && f.relays.m_b.sockets.length >= 1);
    await TICK(40);
    const machinesAfterC1 = events.machines;
    const resyncAfterC1 = events.resync;
    assert.ok(machinesAfterC1 >= 1, "first inventory emits harness:machines");
    // La primera lista de la carga solo se anota: atención, material, cuenta y almacenamiento ya leyeron al montar.
    assert.equal(resyncAfterC1, 0, "first inventory does not emit harness:service-resync");
    assert.equal(events.workspaceName, 0, "cycle 1 does not emit harness:workspace-name");
    assert.equal(app.forgetCalls.length, 0);
    assert.deepEqual(counts.workspacesByCtx, { ctx_a: 1, ctx_b: 1, ctx_c: 0 });

    // Select active workspace in ctx_a just as the real shell does on boot.
    await app.workspaces.cambiarA("ws_a", "ctx_a");
    assert.ok(
      await until(() => app.workspaces.lista()?.some((item) => item.name === "Alpha")),
      "initial workspace list resolves Alpha",
    );
    const listRpcBeforeCycles = counts.listWorkspacesRpc;

    // Warm me and catalog reads at clock=3_100 (past 3s from clock=0) before cycle 2.
    clock = 3_100;
    await app.sessions.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    await app.sessions.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/sessions/catalog" });
    const meBeforeC2 = counts.me;
    const catalogBeforeC2 = counts.catalog;

    // Cycle 2 at clock=3_500: sessionSet (at 0) expired -> re-fetches sessions; reads (at 3_100) stays fresh.
    clock = 3_500;
    reverseMachines = true;
    const sessionsBeforeC2 = counts.sessions;
    assert.equal(await app.win.refresh(), true);
    await TICK(30);
    // Las sesiones las relee el intervalo de su consulta (`POLL_MS`), no cada `refresh()`: una lectura por carga.
    assert.equal(counts.sessions, sessionsBeforeC2, "cycle 2 does not re-read identity/sessions inside its poll interval");
    await app.sessions.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    await app.sessions.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/sessions/catalog" });
    assert.equal(counts.me, meBeforeC2, "cycle 2 causes 0 reads.invalidate() for me");
    assert.equal(counts.catalog, catalogBeforeC2, "cycle 2 causes 0 reads.invalidate() for catalog");

    // Refresh me/catalog at clock=6_200 (past 3s from 3_100), then run cycle 3 at clock=6_600.
    clock = 6_200;
    await app.sessions.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    await app.sessions.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/sessions/catalog" });
    const meBeforeC3 = counts.me;
    const catalogBeforeC3 = counts.catalog;

    clock = 6_600;
    reverseMachines = false;
    const sessionsBeforeC3 = counts.sessions;
    assert.equal(await app.win.refresh(), true);
    await TICK(30);
    assert.equal(counts.sessions, sessionsBeforeC3, "cycle 3 does not re-read identity/sessions inside its poll interval");
    await app.sessions.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    await app.sessions.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/sessions/catalog" });
    assert.equal(counts.me, meBeforeC3, "cycle 3 causes 0 reads.invalidate() for me");
    assert.equal(counts.catalog, catalogBeforeC3, "cycle 3 causes 0 reads.invalidate() for catalog");

    // Mandatory plan invariants after 3 consecutive refresh() cycles.
    assert.equal(app.forgetCalls.length, 0, "0 accountAssets.forget() calls across 3 refresh() cycles");
    assert.deepEqual(counts.workspacesByCtx, { ctx_a: 1, ctx_b: 1, ctx_c: 0 }, "0 GET /v1/workspaces in cycles 1-3");
    assert.equal(events.machines, machinesAfterC1, "0 harness:machines in cycles 2 and 3");
    assert.equal(events.resync, resyncAfterC1, "0 harness:service-resync in cycles 2 and 3");
    assert.equal(events.workspaceName, 0, "0 harness:workspace-name in cycles 1-3");
    assert.equal(counts.listWorkspacesRpc, listRpcBeforeCycles, "0 spurious list_workspaces reloads in cycles 2 and 3");

    // Real workspace rename still reloads workspaces store without wiping accountAssets.
    workspaceTitleA = "Alpha Renombrado";
    app.anunciarRenombrado();
    assert.ok(
      await until(() => app.workspaces.lista()?.some((item) => item.name === "Alpha Renombrado")),
      "anunciarRenombrado reloads workspaces list",
    );
    assert.ok(counts.listWorkspacesRpc > listRpcBeforeCycles);
    assert.equal(app.forgetCalls.length, 0);
    assert.deepEqual(counts.workspacesByCtx, { ctx_a: 1, ctx_b: 1, ctx_c: 0 });

    // Cycle 4: real inventory change emits harness:machines and harness:service-resync.
    machineNameA = "VM Alpha Renamed";
    const machinesBeforeC4 = events.machines;
    const resyncBeforeC4 = events.resync;
    const wsNameBeforeC4 = events.workspaceName;
    assert.equal(await app.win.refresh(), true);
    assert.ok(events.machines > machinesBeforeC4, "inventory change emits harness:machines");
    assert.equal(events.resync, resyncBeforeC4 + 1, "inventory change emits harness:service-resync");
    assert.equal(events.workspaceName, wsNameBeforeC4, "inventory change does not emit harness:workspace-name");
    assert.equal(app.forgetCalls.length, 0);

    // Cycle 5: inventory cleared (!permits) resets signature, recovery re-emits events.
    app.setMachinesPermitted(false);
    assert.equal(await app.win.refresh(), false);
    app.setMachinesPermitted(true);
    const machinesBeforeC5 = events.machines;
    const resyncBeforeC5 = events.resync;
    assert.equal(await app.win.refresh(), true);
    assert.ok(events.machines > machinesBeforeC5, "recovery after inventory clear emits harness:machines");
    assert.equal(events.resync, resyncBeforeC5 + 1, "recovery after inventory clear emits harness:service-resync");

    // Cycle 6: real session set change invalidates reads immediately.
    clock = 10_000;
    await app.sessions.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    const meBeforeC6 = counts.me;
    clock = 10_100;
    extraContext = true;
    await app.win.refresh(true);
    await app.sessions.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    assert.equal(counts.me, meBeforeC6 + 1, "session set change invalidates reads");

    // Real logo put/remove invalidates only ctx_a/ws_a, preserves ctx_b preload (#1452), 0 GET /v1/workspaces.
    const genBeforePut = app.generacionDeLogo();
    const imgBCountBefore = counts.logoImageById["202"];
    assert.equal(await app.assets.put("ws_a", "logo", new Blob([PNG_A2], { type: "image/png" }), "ctx_a"), true);
    assert.ok(app.generacionDeLogo() > genBeforePut, "put bumps logo generation");
    assert.deepEqual(counts.workspacesByCtx, { ctx_a: 1, ctx_b: 1, ctx_c: 0 });
    assert.equal(app.forgetCalls.length, 0);

    const updatedA = await app.readOrganizationLogo("ctx_a", "ws_a", null);
    assert.deepEqual(updatedA, { ok: true, url: toDataUrl(PNG_A2) });
    const preservedB = await app.readOrganizationLogo("ctx_b", "ws_b", null);
    assert.deepEqual(preservedB, { ok: true, url: toDataUrl(PNG_B) });
    assert.equal(counts.logoImageById["202"], imgBCountBefore, "ctx_b preloaded logo stays cached");
    assert.deepEqual(counts.workspacesByCtx, { ctx_a: 1, ctx_b: 1, ctx_c: 0 });

    assert.equal(await app.assets.remove("ws_a", "logo", "ctx_a"), true);
    const removedA = await app.readOrganizationLogo("ctx_a", "ws_a", null);
    assert.deepEqual(removedA, { ok: true, url: null });
    assert.deepEqual(counts.workspacesByCtx, { ctx_a: 1, ctx_b: 1, ctx_c: 0 });

    // Scoped account invalidation only forgets ctx_a and leaves ctx_b untouched.
    w.dispatchEvent(new w.CustomEvent("harness:workspace-name", { detail: { context: "ctx_a", forgetAccount: true } }));
    assert.deepEqual(app.forgetCalls, ["ctx_a"]);
    await app.readOrganizationLogo("ctx_a", "ws_a", null);
    await app.readOrganizationLogo("ctx_b", "ws_b", null);
    assert.deepEqual(counts.workspacesByCtx, { ctx_a: 2, ctx_b: 1, ctx_c: 0 });
    assert.equal(counts.logoImageById["202"], imgBCountBefore, "scoped ctx_a forget keeps ctx_b logo cached");
    } finally {
      app.dispose();
      w.removeEventListener("harness:machines", onMachines);
      w.removeEventListener("harness:service-resync", onResync);
      w.removeEventListener("harness:workspace-name", onWorkspaceName);
      globalThis.WebSocket = prevWs;
    }
  });
});
