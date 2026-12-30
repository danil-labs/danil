import assert from "node:assert/strict";
import test from "node:test";
import {
  listExtensionWorkspaceOptions,
  resetExtensionsReadCache,
  setExtensionInstallationWorkspaces,
} from "../../../../packages/platform-client/src/extensions.ts";
import {
  extensionInstallPayload,
  extensionWorkspaceScopeSummary,
  initialExtensionWorkspaceScope,
  nextExtensionWorkspaceScope,
} from "../../../../packages/features/settings/src/model/extensions.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

test("«Disponible en» summarizes the scope from the active workspace", () => {
  assert.deepEqual(extensionWorkspaceScopeSummary(null, "101"), { kind: "all" });
  assert.deepEqual(extensionWorkspaceScopeSummary(undefined, null), { kind: "all" });
  assert.deepEqual(extensionWorkspaceScopeSummary(["101"], "101"), { kind: "this" });
  assert.deepEqual(extensionWorkspaceScopeSummary(["202"], "101"), { kind: "some", count: 1, includesActive: false });
  assert.deepEqual(extensionWorkspaceScopeSummary(["101", "202"], "101"), { kind: "some", count: 2, includesActive: true });
});

test("saving the scope: all is null, an empty selection is refused and hidden workspaces are kept", () => {
  assert.deepEqual(nextExtensionWorkspaceScope(true, ["101"], ["909"]), { ok: true, value: null });
  assert.deepEqual(nextExtensionWorkspaceScope(false, [], []), { ok: false });
  assert.deepEqual(nextExtensionWorkspaceScope(false, ["303", "101", "101"], []), { ok: true, value: ["101", "303"] });
  assert.deepEqual(nextExtensionWorkspaceScope(false, [], ["909"]), { ok: true, value: ["909"] });
});

test("a new installation is born in the active workspace; reactivating keeps its scope", () => {
  assert.deepEqual(initialExtensionWorkspaceScope("101"), ["101"]);
  assert.equal(initialExtensionWorkspaceScope(null), null);
  assert.equal(initialExtensionWorkspaceScope("ws_local"), null);
  assert.deepEqual(extensionInstallPayload({ installed: false, status: null }, {}, "101"), { workspace_ids: ["101"] });
  assert.deepEqual(
    extensionInstallPayload<{ connection_id?: string; workspace_ids?: string[] | null }>({ installed: false, status: "removed" }, { connection_id: "c1" }, "101"),
    { connection_id: "c1", workspace_ids: ["101"] },
  );
  assert.deepEqual(extensionInstallPayload({ installed: false, status: "needs_review" }, {}, "101"), {});
  assert.deepEqual(extensionInstallPayload<{ connection_id?: string; workspace_ids?: string[] | null }>({ installed: true, status: "active" }, { connection_id: "c1" }, "101"), {
    connection_id: "c1",
  });
});

test("PUT installation/workspaces sends the full scope with Idempotency-Key and CSRF", async () => {
  resetExtensionsReadCache();
  const calls: { method: string; url: string; body: unknown; idem: string | null; csrf: string | null; ws: string | null }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    calls.push({
      method,
      url,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      idem: headers.get("idempotency-key"),
      csrf: headers.get("x-csrf-token"),
      ws: headers.get("x-danil-workspace"),
    });
    if (url.endsWith("/v1/identity/csrf")) return jsonResponse({ csrf_token: "csrf-ws-1" });
    return jsonResponse({
      installation_id: "inst_1",
      organization_id: "org_1",
      extension_id: "org.acme.erp",
      version: "1.0.0",
      status: "active",
      connection_id: null,
      tools_sha256: null,
      workspace_ids: ["101", "202"],
      installed_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
    });
  };
  const deps = { origin: "https://edge.danil.ai", fetcher, storage: makeStorage() };
  const result = await setExtensionInstallationWorkspaces("org.acme.erp", ["202", "101"], { orgId: "org_1", workspaceId: "101" }, deps);
  assert.deepEqual(result.workspace_ids, ["101", "202"]);
  const put = calls.find((c) => c.method === "PUT");
  assert.ok(put);
  assert.equal(put.url, "https://edge.danil.ai/v1/extensions/org.acme.erp/installation/workspaces");
  assert.deepEqual(put.body, { workspace_ids: ["202", "101"] });
  assert.ok(put.idem);
  assert.equal(put.csrf, "csrf-ws-1");
  assert.equal(put.ws, "101");

  await setExtensionInstallationWorkspaces("org.acme.erp", null, { orgId: "org_1" }, deps);
  assert.deepEqual(calls.filter((c) => c.method === "PUT").at(-1)?.body, { workspace_ids: null });
});

test("workspace options come from /v1/workspaces, paginated, same org, active and numeric only", async () => {
  resetExtensionsReadCache();
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/v1/workspaces")) {
      return jsonResponse({
        items: [
          { id: "101", org: "org_1", name: "Marca A" },
          { id: "202", org: "org_2", name: "Otra organización" },
          { id: "303", org: "org_1", name: "Archivado", state: "archived", archived: true },
          { id: "ws_local", org: "org_1", name: "No numérico" },
        ],
        next_cursor: "c2",
      });
    }
    if (url.endsWith("/v1/workspaces?cursor=c2")) {
      return jsonResponse({ items: [{ id: "404", org: "org_1", name: "" }, { id: "101", org: "org_1", name: "Marca A" }] });
    }
    return jsonResponse({}, 404);
  };
  const rows = await listExtensionWorkspaceOptions(
    { orgId: "org_1" },
    { origin: "https://edge.danil.ai", fetcher, storage: makeStorage() },
  );
  assert.deepEqual(rows, [
    { id: "101", name: "Marca A" },
    { id: "404", name: "404" },
  ]);
});

test("workspace options fail loudly only when no page could be read", async () => {
  resetExtensionsReadCache();
  const fetcher: typeof fetch = async () => jsonResponse({ code: "unavailable" }, 503);
  await assert.rejects(
    () => listExtensionWorkspaceOptions({ orgId: "org_1" }, { origin: "https://edge.danil.ai", fetcher, storage: makeStorage() }),
    (error: unknown) => (error as { code?: string }).code === "workspaces_unavailable",
  );
});
