import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { EdgeError, type EdgeTransport } from "../../../../packages/platform-client/src/edge.ts";
import {
  mutatesSessionReads,
  sessionSetSignature,
  webSessionCommands,
  type WebSessionStatus,
} from "../../../../packages/session/src/web-session-contexts.ts";
import {
  WORKSPACE_ASSETS_CATALOG_TTL_MS,
  deskEdgeWorkspaceAssets,
  webEdgeWorkspaceAssets,
} from "../../../../packages/session/src/workspace-assets.ts";
import {
  inventoryChanged,
  inventorySignature,
  type InventorySignatureRow,
} from "../../../../packages/shell/src/web/inventory-signature.ts";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

function row(
  context: string,
  machine_id: string,
  overrides: Partial<InventorySignatureRow["machine"]> = {},
): InventorySignatureRow {
  return {
    group: { context },
    machine: {
      machine_id,
      state: "running",
      connection: "connected",
      name: `VM ${machine_id}`,
      organization_id: `org_${context}`,
      ...overrides,
    },
  };
}

describe("inventoryChanged", () => {
  test("the first list of a load is noted without notice; later changes and recoveries after a clear do notice", () => {
    const sig = inventorySignature([row("ctx_a", "m1")]);
    assert.equal(inventoryChanged(undefined, sig), false, "boot: listeners already read on mount");
    assert.equal(inventoryChanged(sig, sig), false);
    assert.equal(inventoryChanged(sig, inventorySignature([row("ctx_a", "m1", { state: "stopped" })])), true);
    assert.equal(inventoryChanged(null, sig), true, "after a failure cleared it, the list that returns notices");
  });
});

describe("inventorySignature", () => {
  test("is order-insensitive across rows and contexts, ignores volatile fields, and distinguishes empty list from null", () => {
    const a = row("ctx_a", "m1");
    const b = row("ctx_b", "m2", { state: "stopped", connection: "disconnected" });
    const sigForward = inventorySignature([a, b]);
    const sigReversed = inventorySignature([b, a]);
    assert.equal(sigForward, sigReversed);

    const withVolatile = inventorySignature([
      {
        group: { context: "ctx_a" },
        machine: { ...a.machine, measured_at: 999999, last_seen: "2026-12-02T00:00:00Z" } as InventorySignatureRow["machine"],
      },
      b,
    ]);
    assert.equal(withVolatile, sigForward);

    assert.notEqual(inventorySignature([row("ctx_a", "m1", { state: "stopped" }), b]), sigForward);
    assert.notEqual(inventorySignature([row("ctx_a", "m1", { connection: "disconnected" }), b]), sigForward);
    assert.notEqual(inventorySignature([row("ctx_a", "m1", { name: "Renamed" }), b]), sigForward);
    assert.notEqual(inventorySignature([row("ctx_a", "m1", { organization_id: "org_other" }), b]), sigForward);
    assert.notEqual(inventorySignature([row("ctx_a", "m1_other"), b]), sigForward);
    assert.notEqual(inventorySignature([row("ctx_other", "m1"), b]), sigForward);

    const emptySig = inventorySignature([]);
    assert.equal(typeof emptySig, "string");
    assert.notEqual(emptySig, null);
    assert.equal(inventorySignature([]), emptySig);
  });
});

describe("webSessionCommands conditional reads.invalidate()", () => {
  test("sessionSetSignature is deterministic regardless of context order", () => {
    const s1: WebSessionStatus = {
      state: "connected",
      sessions: [
        {
          family: "ses_1",
          sub: "user_1",
          email: "a@example.test",
          contexts: [
            { context_id: "ctx_a", org: "org_a", org_name: "A", plan: "pro", status: "active" },
            { context_id: "ctx_b", org: "org_b", org_name: "B", plan: "team", status: "active" },
          ],
        },
      ],
    };
    const s2: WebSessionStatus = {
      ...s1,
      sessions: [
        {
          ...s1.sessions[0],
          contexts: [...s1.sessions[0].contexts].reverse(),
        },
      ],
    };
    assert.equal(sessionSetSignature(s1), sessionSetSignature(s2));
  });

  test("preserves reads cache on unchanged session re-reads, invalidates on (context_id, org, state) change or explicit invalidate", async (t) => {
    // La caché de la app usa `Date.now`: el reloj de la prueba es el de node.
    t.mock.timers.enable({ apis: ["Date"], now: 0 });
    const at = (ms: number) => t.mock.timers.setTime(ms);
    let sessionsFetches = 0;
    let meFetches = 0;
    let catalogFetches = 0;

    let sessionContexts = [
      { context_id: "ctx_a", org: "org_a", org_name: "A", plan: "pro", status: "active", personal: true },
      { context_id: "ctx_b", org: "org_b", org_name: "B", plan: "team", status: "active" },
    ];

    const orgByCtx: Record<string, string> = { ctx_a: "org_a", ctx_b: "org_b", ctx_c: "org_c" };

    const transport: EdgeTransport = {
      async call(path, init) {
        const ctx = new Headers(init?.headers).get("X-Danil-Session") ?? "";
        if (path === "identity/sessions") {
          sessionsFetches += 1;
          return Response.json({
            version: 1,
            primary: "ses_1",
            items: [{ session_id: "ses_1", sub: "user_1", email: "a@example.test", contexts: sessionContexts }],
          });
        }
        if (path === "identity/me") {
          meFetches += 1;
          return Response.json(
            { id: "user_1", name: "QA", email: "a@example.test" },
            { headers: { "X-Danil-Session-Applied": ctx, "X-Danil-Session-Applied-Org": orgByCtx[ctx] ?? "" } },
          );
        }
        if (path === "identity/sessions/catalog") {
          catalogFetches += 1;
          return Response.json({ version: 1, items: [] });
        }
        return new Response(null, { status: 404 });
      },
      async mutation(_path, init) {
        const ctx = new Headers(init?.headers).get("X-Danil-Session") ?? "";
        return new Response(null, {
          status: 204,
          headers: { "X-Danil-Session-Applied": ctx, "X-Danil-Session-Applied-Org": orgByCtx[ctx] ?? "" },
        });
      },
    };

    const web = webSessionCommands(transport, {
      expired: () => assert.fail("session must not expire"),
    });

    await web.handle("danil_session_status");
    assert.equal(sessionsFetches, 1);

    at(2_000);
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/sessions/catalog" });
    assert.equal(meFetches, 1);
    assert.equal(catalogFetches, 1);

    // Within the 30 s window the set is not read again.
    at(20_000);
    await web.handle("danil_session_status");
    assert.equal(sessionsFetches, 1);

    // Re-read session set after the 30 s window with contexts in reversed order.
    at(33_000);
    sessionContexts = [...sessionContexts].reverse();
    await web.handle("danil_session_status");
    assert.equal(sessionsFetches, 2);

    // `me` survives because the session signature is unchanged; the catalog expired with the set's window.
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/sessions/catalog" });
    assert.equal(meFetches, 1, "me cache stays warm when session set is unchanged");
    assert.equal(catalogFetches, 2);

    at(64_000);
    sessionContexts = [
      ...sessionContexts,
      { context_id: "ctx_c", org: "org_c", org_name: "C", plan: "pro", status: "active" },
    ];
    await web.handle("danil_session_status");
    assert.equal(sessionsFetches, 3);

    // Session signature changed: reads must be invalidated even within their window.
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/sessions/catalog" });
    assert.equal(meFetches, 2, "session set change invalidates cached me");
    assert.equal(catalogFetches, 3, "session set change invalidates cached catalog");

    // Explicit invalidate() resets both cached reads and stored signature.
    web.invalidate();
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    assert.equal(meFetches, 3);

    // Write mutation also invalidates reads and resets signature.
    await web.handle("danil_edge_fetch", {
      method: "PUT",
      path: "/v1/workspaces/preferences/added/ws_1",
      context: "ctx_a",
      body: { a: 1 },
    });
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    assert.equal(meFetches, 4);
  });

  test("sessionSetSignature changes when a context's plan or role changes (P2-4)", () => {
    const base = (plan: string | null, role?: string): WebSessionStatus => ({
      state: "connected",
      sessions: [{ family: "ses_1", sub: "user_1", email: "a@example.test", contexts: [{ context_id: "ctx_a", org: "org_a", org_name: "A", plan, ...(role ? { role } : {}), status: "active" }] }],
    });
    assert.notEqual(sessionSetSignature(base("free")), sessionSetSignature(base("team")), "an upgrade changes the signature");
    assert.notEqual(sessionSetSignature(base("team", "member")), sessionSetSignature(base("team", "owner")), "a role change changes the signature");
    assert.equal(sessionSetSignature(base("team", "owner")), sessionSetSignature(base("team", "owner")));
  });

  test("only identity or workspaces writes forget the shared reads, once per write (P2-1)", async () => {
    assert.equal(mutatesSessionReads("/v1/identity/me/welcome"), true);
    assert.equal(mutatesSessionReads("identity/contexts"), true);
    assert.equal(mutatesSessionReads("/v1/workspaces/ws_1/uploads"), true);
    assert.equal(mutatesSessionReads("workspaces?x=1"), true);
    assert.equal(mutatesSessionReads("/v1/credentials/providers"), false);
    assert.equal(mutatesSessionReads("/v1/machines/m_1/tickets"), false);
    assert.equal(mutatesSessionReads("/v1/identityx"), false);

    let meFetches = 0;
    const transport: EdgeTransport = {
      async call(path, init) {
        const ctx = new Headers(init?.headers).get("X-Danil-Session") ?? "";
        if (path === "identity/sessions") {
          return Response.json({ version: 1, primary: "ses_1", items: [{ session_id: "ses_1", sub: "user_1", email: "a@example.test", contexts: [{ context_id: "ctx_a", org: "org_a", org_name: "A", plan: "team", status: "active", personal: true }] }] });
        }
        if (path === "identity/me") {
          meFetches += 1;
          return Response.json({ id: "user_1" }, { headers: { "X-Danil-Session-Applied": ctx, "X-Danil-Session-Applied-Org": "org_a" } });
        }
        return new Response(null, { status: 404 });
      },
      async mutation(_path, init) {
        const ctx = new Headers(init?.headers).get("X-Danil-Session") ?? "";
        return new Response(null, { status: 204, headers: { "X-Danil-Session-Applied": ctx, "X-Danil-Session-Applied-Org": "org_a" } });
      },
    };
    const web = webSessionCommands(transport, { expired: () => assert.fail("session must not expire") });
    await web.handle("danil_session_status");
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    assert.equal(meFetches, 1);

    await web.handle("danil_edge_fetch", { method: "POST", path: "/v1/credentials/providers", context: "ctx_a", body: {} });
    await web.handle("danil_edge_fetch", { method: "DELETE", path: "/v1/machines/m_1", context: "ctx_a" });
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    assert.equal(meFetches, 1, "a credentials or machines write keeps the cached me");

    await web.handle("danil_edge_fetch", { method: "POST", path: "/v1/identity/me/welcome", context: "ctx_a", body: {} });
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    assert.equal(meFetches, 2, "an identity write forgets the cached me");
  });

  test("stale in-flight session read started before invalidate() does not overwrite lastSessionSig (P2-5)", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 0 });
    const at = (ms: number) => t.mock.timers.setTime(ms);
    let meFetches = 0;
    let releaseStaleRead!: (res: Response) => void;
    let holdNextSessionRead = false;
    let currentContexts = [
      { context_id: "ctx_a", org: "org_a", org_name: "A", plan: "pro", status: "active", personal: true },
      { context_id: "ctx_b", org: "org_b", org_name: "B", plan: "team", status: "active" },
    ];

    const transport: EdgeTransport = {
      async call(path, init) {
        const ctx = new Headers(init?.headers).get("X-Danil-Session") ?? "";
        if (path === "identity/sessions") {
          if (holdNextSessionRead) {
            holdNextSessionRead = false;
            return await new Promise<Response>((resolve) => {
              releaseStaleRead = resolve;
            });
          }
          return Response.json({
            version: 1,
            primary: "ses_1",
            items: [{ session_id: "ses_1", sub: "user_1", email: "a@example.test", contexts: currentContexts }],
          });
        }
        if (path === "identity/me") {
          meFetches += 1;
          return Response.json(
            { id: "user_1", name: "QA", email: "a@example.test" },
            { headers: { "X-Danil-Session-Applied": ctx, "X-Danil-Session-Applied-Org": ctx === "ctx_a" ? "org_a" : "org_b" } },
          );
        }
        return new Response(null, { status: 404 });
      },
      async mutation() {
        return new Response(null, { status: 204 });
      },
    };

    const web = webSessionCommands(transport, {
      expired: () => assert.fail("session must not expire"),
    });

    await web.handle("danil_session_status");
    at(31_000);
    holdNextSessionRead = true;
    const inFlightStale = web.handle("danil_session_status");

    // Mutation/invalidation happens while prior read (sig_AB) is still in flight; new read returns sig_A.
    currentContexts = [currentContexts[0]];
    web.invalidate();
    await web.handle("danil_session_status");
    at(33_000);
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    assert.equal(meFetches, 1);

    // Resolve the stale in-flight read after invalidate + newer read settled.
    releaseStaleRead(
      Response.json({
        version: 1,
        primary: "ses_1",
        items: [
          {
            session_id: "ses_1",
            sub: "user_1",
            email: "a@example.test",
            contexts: [
              { context_id: "ctx_a", org: "org_a", org_name: "A", plan: "pro", status: "active", personal: true },
              { context_id: "ctx_b", org: "org_b", org_name: "B", plan: "team", status: "active" },
            ],
          },
        ],
      }),
    );
    await inFlightStale;

    // The stale read was cancelled: whoever awaited it got the current set.
    assert.deepEqual((await inFlightStale as WebSessionStatus).sessions[0].contexts.map((c) => c.context_id), ["ctx_a"]);
    // Next unchanged read (sig_A) past the set's window must keep me cached.
    at(70_000);
    await web.handle("danil_session_status");
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    assert.equal(meFetches, 1, "stale in-flight read must not overwrite lastSessionSig after invalidate()");
  });
});

describe("webEdgeWorkspaceAssets TTL, accountOf, and scoped forget", () => {
  test("enforces 5 min catalog TTL with injected clock, singleflight, error retry, accountOf writes, and scoped forget", async (t) => {
    assert.equal(WORKSPACE_ASSETS_CATALOG_TTL_MS, 5 * 60_000);
    // El directorio vive en la caché de la app (`Date.now`); los logos recién escritos, en el reloj inyectado: los dos avanzan juntos.
    t.mock.timers.enable({ apis: ["Date"], now: 0 });
    let clock = 0;
    const setClock = (ms: number) => { clock = ms; t.mock.timers.setTime(Math.max(ms, p2Clock)); };
    let p2Clock = 0;
    let workspacesCalls: Record<string, number> = { ctx_a: 0, ctx_b: 0 };
    let logoVersion = 1;
    let failNextList = false;
    let malformedNextList = false;
    let releaseSlowList: (() => void) | null = null;
    const mutatedEvents: { context: string; workspace: string }[] = [];

    const transport: EdgeTransport = {
      async call(path, init) {
        const ctx = new Headers(init?.headers).get("X-Danil-Session") ?? "";
        if (path === "workspaces") {
          workspacesCalls[ctx] = (workspacesCalls[ctx] ?? 0) + 1;
          if (failNextList) {
            failNextList = false;
            throw new EdgeError(503, null, "unavailable");
          }
          if (malformedNextList) {
            malformedNextList = false;
            return Response.json({ unexpected: true });
          }
          if (releaseSlowList) {
            await new Promise<void>((resolve) => {
              releaseSlowList = resolve;
            });
          }
          const wsId = ctx === "ctx_a" ? "ws_a" : "ws_b";
          const accId = ctx === "ctx_a" ? "101" : "202";
          return Response.json({
            items: [
              {
                id: accId,
                engine_workspace_id: wsId,
                logo_version: logoVersion,
                logo_url: `/v1/workspaces/${accId}/logo?v=${logoVersion}`,
              },
            ],
            next_cursor: null,
          });
        }
        if (/^workspaces\/\d+\/logo/.test(path)) {
          return new Response(PNG_BYTES, { status: 200, headers: { "content-type": "image/png" } });
        }
        return new Response(null, { status: 404 });
      },
      async mutation(path, init) {
        if (init?.method === "PUT" && path === "workspaces/101/logo") {
          logoVersion += 1;
          return Response.json({
            id: "101",
            logo_version: logoVersion,
            logo_url: `/v1/workspaces/101/logo?v=${logoVersion}`,
          });
        }
        if (init?.method === "DELETE" && path === "workspaces/101/logo") {
          logoVersion += 1;
          return Response.json({ id: "101", logo_version: logoVersion, logo_url: null });
        }
        return new Response(null, { status: 404 });
      },
    };

    const accounts: Record<string, Record<string, string>> = {
      ctx_a: { ws_a: "101" },
      ctx_b: { ws_b: "202" },
    };
    let settled = false;
    let waitCalls = 0;

    const assets = webEdgeWorkspaceAssets(transport, () => "ctx_a", {
      now: () => clock,
      accountOf: (ctx, ws) => (settled ? (accounts[ctx]?.[ws] ?? null) : null),
      catalogWorkspaces: (ctx) =>
        settled ? [{ id: ctx === "ctx_a" ? "ws_a" : "ws_b", account: ctx === "ctx_a" ? "101" : "202" }] : null,
      waitCatalog: async () => {
        waitCalls += 1;
        settled = true;
      },
      onMutated: (target) => mutatedEvents.push(target),
    });

    // Put before any GET /v1/workspaces resolves accountId via waitCatalog + accountOf with 0 list calls.
    const blob = new Blob([PNG_BYTES], { type: "image/png" });
    assert.equal(await assets.put("ws_a", "logo", blob, "ctx_a"), true);
    assert.equal(waitCalls, 1);
    assert.equal(workspacesCalls.ctx_a, 0, "put resolves accountId via rail.accountOf without GET /v1/workspaces");
    assert.deepEqual(mutatedEvents, [{ context: "ctx_a", workspace: "ws_a" }]);

    // Read immediately after put hits mutated entry with 0 GET /v1/workspaces.
    const afterPut = await assets.read("ws_a", "logo", "ctx_a");
    assert.ok(afterPut?.startsWith("data:image/png;base64,"));
    assert.equal(workspacesCalls.ctx_a, 0);

    // Unknown/local workspace when rail catalog is settled returns undefined with 0 GET /v1/workspaces.
    assert.equal(await assets.read("local_ws", "logo", "ctx_a"), undefined);
    assert.equal(workspacesCalls.ctx_a, 0);

    // Remove updates mutated cache and calls onMutated without GET /v1/workspaces.
    assert.equal(await assets.remove("ws_a", "logo", "ctx_a"), true);
    assert.equal(await assets.read("ws_a", "logo", "ctx_a"), null);
    assert.equal(workspacesCalls.ctx_a, 0);
    assert.equal(mutatedEvents.length, 2);

    // Error and malformed retries on ctx_b never stick in cache.
    failNextList = true;
    assert.equal(await assets.read("ws_b", "logo", "ctx_b"), undefined);
    assert.equal(workspacesCalls.ctx_b, 1);

    malformedNextList = true;
    assert.equal(await assets.read("ws_b", "logo", "ctx_b"), undefined);
    assert.equal(workspacesCalls.ctx_b, 2);

    // Concurrent in-flight reads deduplicate to one GET /v1/workspaces.
    let resolveGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      resolveGate = resolve;
    });
    const origCall = transport.call;
    let gated = true;
    transport.call = async (path, init) => {
      if (gated && path === "workspaces") {
        gated = false;
        await gate;
      }
      return origCall(path, init);
    };
    const [r1, r2] = [assets.read("ws_b", "logo", "ctx_b"), assets.read("ws_b", "logo", "ctx_b")];
    resolveGate();
    const [v1, v2] = await Promise.all([r1, r2]);
    assert.ok(v1?.startsWith("data:image/png;base64,"));
    assert.equal(v1, v2);
    assert.equal(workspacesCalls.ctx_b, 3);

    // Within 5 min TTL (t=100_000 and t=299_999), ctx_b catalog stays cached.
    assets.forget("ctx_b");
    workspacesCalls.ctx_b = 0;
    setClock(0);
    assert.ok((await assets.read("ws_b", "logo", "ctx_b"))?.startsWith("data:image/png;base64,"));
    setClock(100_000);
    assert.ok((await assets.read("ws_b", "logo", "ctx_b"))?.startsWith("data:image/png;base64,"));
    setClock(299_999);
    assert.ok((await assets.read("ws_b", "logo", "ctx_b"))?.startsWith("data:image/png;base64,"));
    assert.equal(workspacesCalls.ctx_b, 1);

    // At exactly 300_000ms (5 min), catalog TTL expires and re-fetches once.
    setClock(300_000);
    assert.ok((await assets.read("ws_b", "logo", "ctx_b"))?.startsWith("data:image/png;base64,"));
    assert.equal(workspacesCalls.ctx_b, 2);

    // Populating ctx_a catalog via forget + read, then forgetting only ctx_a keeps ctx_b cached.
    assets.forget("ctx_a");
    assert.ok((await assets.read("ws_a", "logo", "ctx_a"))?.startsWith("data:image/png;base64,"));
    assert.equal(workspacesCalls.ctx_a, 1);
    assets.forget("ctx_a");
    assert.ok((await assets.read("ws_b", "logo", "ctx_b"))?.startsWith("data:image/png;base64,"));
    assert.equal(workspacesCalls.ctx_b, 2, "forget(ctx_a) leaves ctx_b cached");
    assert.ok((await assets.read("ws_a", "logo", "ctx_a"))?.startsWith("data:image/png;base64,"));
    assert.equal(workspacesCalls.ctx_a, 2, "forget(ctx_a) forces re-read only for ctx_a");

    // Mutated entry from put() also expires after 5 min TTL and refreshes from GET /v1/workspaces.
    assert.equal(await assets.put("ws_a", "logo", blob, "ctx_a"), true);
    assert.equal(workspacesCalls.ctx_a, 2);
    setClock(clock + 299_999);
    assert.ok((await assets.read("ws_a", "logo", "ctx_a"))?.startsWith("data:image/png;base64,"));
    assert.equal(workspacesCalls.ctx_a, 2, "mutated entry stays warm within 5 min TTL");
    setClock(clock + 1);
    assert.ok((await assets.read("ws_a", "logo", "ctx_a"))?.startsWith("data:image/png;base64,"));
    assert.equal(workspacesCalls.ctx_a, 3, "mutated entry expires at 5 min TTL and refreshes");

    // P2-2: Fresh server catalog read with newer logo_version wins over lower local mutated entry.
    let serverVersion = 10;
    const requestedLogos: string[] = [];
    const transportP2: EdgeTransport = {
      async call(path) {
        if (path === "workspaces") {
          return Response.json({
            items: [
              {
                id: "101",
                engine_workspace_id: "ws_a",
                logo_version: serverVersion,
                logo_url: `/v1/workspaces/101/logo?v=${serverVersion}`,
              },
              {
                id: "102",
                engine_workspace_id: "ws_other",
                logo_version: 1,
                logo_url: null,
              },
            ],
            next_cursor: null,
          });
        }
        requestedLogos.push(path);
        return new Response(PNG_BYTES, { status: 200, headers: { "content-type": "image/png" } });
      },
      async mutation(path, init) {
        if (init?.method === "PUT" && path === "workspaces/101/logo") {
          return Response.json({ id: "101", logo_version: 2, logo_url: "/v1/workspaces/101/logo?v=2" });
        }
        return new Response(null, { status: 404 });
      },
    };
    p2Clock = clock;
    const p2Assets = webEdgeWorkspaceAssets(transportP2, () => "ctx_a", {
      now: () => p2Clock,
      accountOf: (ctx, ws) => (ctx === "ctx_a" && ws === "ws_a" ? "101" : null),
    });
    assert.equal(await p2Assets.put("ws_a", "logo", blob, "ctx_a"), true);
    // Force listContext via reading ws_other while local mutated (v=2) for ws_a is still within TTL.
    assert.equal(await p2Assets.read("ws_other", "logo", "ctx_a"), null);
    p2Clock += 300_000;
    setClock(p2Clock);
    assert.ok((await p2Assets.read("ws_a", "logo", "ctx_a"))?.startsWith("data:image/png;base64,"));
    // Even if another read checks right after listContext settled at v=10 without advancing mutated expiry:
    const p2Immediate = webEdgeWorkspaceAssets(transportP2, () => "ctx_a", {
      now: () => p2Clock,
      accountOf: (ctx, ws) => (ctx === "ctx_a" && ws === "ws_a" ? "101" : null),
    });
    assert.equal(await p2Immediate.put("ws_a", "logo", blob, "ctx_a"), true);
    assert.equal(await p2Immediate.read("ws_other", "logo", "ctx_a"), null);
    assert.ok((await p2Immediate.read("ws_a", "logo", "ctx_a"))?.startsWith("data:image/png;base64,"));
    assert.ok(requestedLogos.includes("workspaces/101/logo?v=10"), "higher server logo_version must override stale local mutation");
  });
});

describe("deskEdgeWorkspaceAssets eviction on non-200/empty_reason and 5 min TTL (P1-1)", () => {
  test("does not stick failed/empty_reason replies and expires cached catalog at 300_000 ms", async () => {
    const LOGO_DATA = `data:image/png;base64,${Buffer.from(PNG_BYTES).toString("base64")}`;
    let clock = 0;
    const listCalls: Record<string, number> = { ctx_a: 0, ctx_b: 0 };
    const queuedReplies: { status: number; body?: unknown; empty_reason?: string }[] = [
      { status: 503, body: { code: "unavailable" } },
      { status: 429, body: { code: "rate_limited" } },
      { status: 403, body: { code: "forbidden" } },
      { status: 200, body: undefined, empty_reason: "session_expired" },
      { status: 200, body: { unexpected: true } },
    ];

    const desk = deskEdgeWorkspaceAssets(
      async (context, _method, path) => {
        if (!path.includes("/logo")) {
          listCalls[context] = (listCalls[context] ?? 0) + 1;
          if (context === "ctx_a" && queuedReplies.length > 0) {
            return queuedReplies.shift()!;
          }
          const accId = context === "ctx_a" ? "101" : "202";
          const wsId = context === "ctx_a" ? "ws_a" : "ws_b";
          return {
            status: 200,
            body: {
              items: [{ id: accId, engine_workspace_id: wsId, logo_version: 1, logo_url: `/v1/workspaces/${accId}/logo?v=1` }],
              next_cursor: null,
            },
          };
        }
        return { status: 200, body: { data_url: LOGO_DATA } };
      },
      () => "ctx_a",
      { now: () => clock },
    );

    // (a) 503, 429, 403, 200+empty_reason (body: undefined), and malformed body never stick as null.
    for (let i = 1; i <= 5; i++) {
      assert.equal(await desk.read("ws_a", "logo", "ctx_a"), undefined, `attempt ${i} returns undefined`);
      assert.equal(listCalls.ctx_a, i, `attempt ${i} retries list instead of hitting stuck cache`);
    }

    // Attempt 6 succeeds cleanly and caches for 300_000 ms.
    assert.equal(await desk.read("ws_a", "logo", "ctx_a"), LOGO_DATA);
    assert.equal(listCalls.ctx_a, 6);

    // (b) Within TTL (< 300_000 ms), read hits cache without re-fetching.
    clock = 299_999;
    assert.equal(await desk.read("ws_a", "logo", "ctx_a"), LOGO_DATA);
    assert.equal(listCalls.ctx_a, 6);

    // At 300_000 ms, TTL expires and re-fetches once.
    clock = 300_000;
    assert.equal(await desk.read("ws_a", "logo", "ctx_a"), LOGO_DATA);
    assert.equal(listCalls.ctx_a, 7);

    // Context-scoped forget keeps ctx_b warm.
    assert.equal(await desk.read("ws_b", "logo", "ctx_b"), LOGO_DATA);
    assert.equal(listCalls.ctx_b, 1);
    desk.forget("ctx_a");
    assert.equal(await desk.read("ws_b", "logo", "ctx_b"), LOGO_DATA);
    assert.equal(listCalls.ctx_b, 1, "forget(ctx_a) leaves ctx_b cached");
    assert.equal(await desk.read("ws_a", "logo", "ctx_a"), LOGO_DATA);
    assert.equal(listCalls.ctx_a, 8, "forget(ctx_a) refreshes only ctx_a");
  });
});

describe("the window transport reads me through the shared session read", () => {
  test("the account profile, the rail and the boot share one GET /v1/identity/me per person across contexts; a refusal stays an EdgeError", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 0 });
    const { windowActiveContext } = await import("../../../../packages/session/src/window-active-context.ts");
    const { webAccountProfile } = await import("../../../../packages/session/src/account.ts");
    const me: string[] = [];
    let meStatus = 200;
    const orgByCtx: Record<string, string> = { ctx_a: "org_a", ctx_b: "org_b" };
    const transport: EdgeTransport = {
      async call(path, init) {
        const ctx = new Headers(init?.headers).get("X-Danil-Session") ?? "";
        if (path === "identity/sessions") {
          return Response.json({ version: 1, items: [{ session_id: "ses_1", sub: "user_1", email: "a@example.test", contexts: [
            { context_id: "ctx_a", org: "org_a", org_name: "A", plan: "pro", personal: true },
            { context_id: "ctx_b", org: "org_b", org_name: "B", plan: "team" },
          ] }] });
        }
        if (path === "identity/me") {
          me.push(ctx);
          if (meStatus !== 200) throw new EdgeError(meStatus, null, "not_found");
          return Response.json({ id: "user_1", name: "Ana", email: "a@example.test" }, { headers: { "X-Danil-Session-Applied": ctx, "X-Danil-Session-Applied-Org": orgByCtx[ctx] } });
        }
        return new Response(null, { status: 404 });
      },
      async mutation() { return new Response(null, { status: 204 }); },
    };
    const web = webSessionCommands(transport, { expired: () => assert.fail("session must not expire") });
    await web.handle("danil_session_status");
    const active = windowActiveContext(web);
    const scoped = active.scoped(transport);
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_a" });
    t.mock.timers.setTime(60_000);
    const profile = await webAccountProfile(scoped).read();
    assert.ok(profile);
    assert.deepEqual([profile.name, profile.email], ["Ana", "a@example.test"]);
    await web.handle("danil_edge_fetch", { method: "GET", path: "/v1/identity/me", context: "ctx_b" });
    assert.deepEqual(me, [""], "one read for the person, without context; other contexts and late readers included");
    web.invalidate();
    meStatus = 404;
    await assert.rejects(scoped.call("identity/me"), (error: unknown) => error instanceof EdgeError && error.status === 404);
  });
});
