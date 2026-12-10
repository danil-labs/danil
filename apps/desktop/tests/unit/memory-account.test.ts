import assert from "node:assert/strict";
import test from "node:test";
import {
  createMemoryAccountResolver,
  deleteMemoryFile,
  memoryHistory,
  readMemoryFile,
  writeMemoryFile,
} from "../../../../packages/features/projects/src/queries/memory-account.ts";
import { memoryFiles } from "../../../../packages/platform-client/src/memory.ts";

test("Desktop person_session / Personal · Free workspace resolves MemorySource via danil_edge_fetch without calling legacy bridge commands", async () => {
  const edgeCalls: Array<{ method: string; path: string; body: unknown; context?: string }> = [];
  const engineCalls: string[] = [];

  const resolve = createMemoryAccountResolver({
    readSessionStatus: async () => ({
      state: "connected",
      default_context: "ctx_free",
      sessions: [{ contexts: [{ context_id: "ctx_free", org: "org_personal" }] }],
    }),
    listWorkspaces: async () => ({
      workspaces: [{ id: "ws_free", account: { org: "org_personal" } }],
    }),
    activeContext: () => "ctx_free",
    webMemory: () => undefined,
    call: async (command: string): Promise<never> => {
      engineCalls.push(command);
      throw new Error(`unexpected command: ${command}`);
    },
    sendEdge: async <T>(method: string, path: string, body?: unknown, _key?: string, context?: string) => {
      edgeCalls.push({ method, path, body, context });
      if (method === "GET" && path === "/v1/workspaces/ws_free/memory/files") {
        return { status: 200, body: { commit: "abc1234", files: [{ path: "memory/note.md", oid: "oid1" }] } as T };
      }
      if (method === "GET" && path === "/v1/workspaces/ws_free/memory/history?path=memory%2Fnote.md") {
        return {
          status: 200,
          body: {
            versions: [
              { commit: "abc1234", oid: "oid1", message: "save", author: { name: "Ada", email: "ada@danil.ai" }, at: "2026-12-09T00:00:00Z" },
            ],
          } as T,
        };
      }
      if (method === "GET" && path === "/v1/workspaces/ws_free/memory/file?path=memory%2Fnote.md&ref=abc1234") {
        return { status: 200, body: { ref: "abc1234", oid: "oid1", content: "hello" } as T };
      }
      if (method === "PUT" && path === "/v1/workspaces/ws_free/memory/file") {
        return { status: 200, body: { status: "written", commit: "def5678", path: "memory/note.md" } as T };
      }
      if (method === "DELETE" && path === "/v1/workspaces/ws_free/memory/file?path=memory%2Fnote.md&base=oid1") {
        return { status: 200, body: { status: "deleted", commit: "ghi9012", path: "memory/note.md" } as T };
      }
      throw new Error(`unexpected edge call: ${method} ${path}`);
    },
  });

  const cuenta = await resolve("ws_free");
  assert.ok(cuenta, "Desktop person_session workspace must resolve a MemoriaDeCuenta");
  assert.equal(cuenta.workspace, "ws_free");
  assert.deepEqual(engineCalls, [], "legacy bridge commands must not be called when person_session is connected");

  const files = await memoryFiles(cuenta.source, cuenta.workspace);
  assert.equal(files.kind, "ok");
  assert.equal(files.value.files.length, 1);

  const hist = await memoryHistory(cuenta.source, cuenta.workspace, "memory/note.md");
  assert.equal(hist.kind, "ok");
  assert.equal(hist.value[0]?.commit, "abc1234");

  const file = await readMemoryFile(cuenta.source, cuenta.workspace, "memory/note.md", "abc1234");
  assert.equal(file.kind, "ok");
  assert.equal(file.value.content, "hello");

  const written = await writeMemoryFile(cuenta.source, cuenta.workspace, "memory/note.md", "updated", "oid1");
  assert.equal(written.kind, "ok");
  assert.equal(written.value.status, "written");

  const deleted = await deleteMemoryFile(cuenta.source, cuenta.workspace, "memory/note.md", "oid1");
  assert.equal(deleted.kind, "ok");
  assert.equal(deleted.value.status, "deleted");

  assert.equal(edgeCalls.length, 5);
  assert.ok(edgeCalls.every((c) => c.context === "ctx_free"));
  assert.deepEqual(edgeCalls[3]?.body, { path: "memory/note.md", content: "updated", base: "oid1" });
});

test("multi-org Desktop workspace prefers sealed account.org context over another active context", async () => {
  const contexts: Array<string | undefined> = [];
  const resolve = createMemoryAccountResolver({
    readSessionStatus: async () => ({
      state: "connected",
      default_context: "ctx_personal",
      sessions: [
        {
          contexts: [
            { context_id: "ctx_personal", org: "org_personal" },
            { context_id: "ctx_team", org: "org_team" },
          ],
        },
      ],
    }),
    listWorkspaces: async () => ({
      workspaces: [{ id: "ws_team", account: { org: "org_team" } }],
    }),
    activeContext: () => "ctx_personal",
    webMemory: () => undefined,
    sendEdge: async <T>(_method: string, _path: string, _body?: unknown, _key?: string, context?: string) => {
      contexts.push(context);
      return { status: 200, body: { commit: null, files: [] } as T };
    },
  });

  const cuenta = await resolve("ws_team");
  assert.ok(cuenta);
  const files = await memoryFiles(cuenta.source, cuenta.workspace);
  assert.equal(files.kind, "ok");
  assert.deepEqual(contexts, ["ctx_team"]);
});

test("returns null when person_session is disconnected without calling danil_workspace_account or account_relay_token", async () => {
  const engineCalls: string[] = [];
  const resolve = createMemoryAccountResolver({
    readSessionStatus: async () => ({ state: "disconnected" }),
    activeContext: () => null,
    webMemory: () => undefined,
    call: async (command: string): Promise<never> => {
      engineCalls.push(command);
      throw new Error(`unexpected command: ${command}`);
    },
  });

  assert.equal(await resolve("ws_local"), null);
  assert.deepEqual(engineCalls, [], "disconnected session must not fall back to legacy danil_workspace_account or account_relay_token");
});

test("returns null when danil_session_status fails without calling legacy commands", async () => {
  const engineCalls: string[] = [];
  const resolve = createMemoryAccountResolver({
    readSessionStatus: async () => {
      throw new Error("no_session");
    },
    activeContext: () => null,
    webMemory: () => undefined,
    call: async (command: string): Promise<never> => {
      engineCalls.push(command);
      throw new Error(`unexpected command: ${command}`);
    },
  });

  assert.equal(await resolve("ws_local"), null);
  assert.deepEqual(engineCalls, []);
});
