/**
 * En arranque web con lengua empotrada (`es`/`en`), la ventana no debe disparar el RPC
 * `list_language_packs` al motor; con idioma externo o en Danil Desk sí conserva la lectura.
 * Monta `dist-web/` y `dist/`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { engine, relay } from "../helpers/fake-relay.mjs";
import { boot, sleep } from "../helpers/jsdom-app.mjs";
import { waitFor } from "../helpers/wait-for.mjs";
import { oneWorkspaceEdge } from "../helpers/web-app-edge.mjs";

function webBootEdge() {
  return oneWorkspaceEdge((url) => {
    if (url.pathname === "/v1/machines") {
      return Response.json({
        items: [{ machine_id: "m1", name: "Danil", state: "running", connection: "connected" }],
        next_cursor: null,
      });
    }
    if (/^\/v1\/machines\/[^/]+\/tickets$/.test(url.pathname)) {
      return Response.json(
        {
          ticket: "one-use",
          url: "wss://connect.danil.ai/v1/machines/m1/session",
          expires_at: new Date(Date.now() + 30_000).toISOString(),
          session_expires_at: new Date(Date.now() + 60_000).toISOString(),
          protocol: "danil.machine-session.v1",
        },
        { status: 201 },
      );
    }
    return null;
  });
}

async function bootWebWithLanguage(t, version, languagePref) {
  const prevFetch = globalThis.fetch;
  const prevWs = globalThis.WebSocket;
  const fake = relay({ table: { ...engine, list_language_packs: [] } });
  const invoked = [];
  globalThis.fetch = webBootEdge();
  let win;
  t.after(() => {
    win?.dispatchEvent(new win.Event("pagehide"));
    globalThis.fetch = prevFetch;
    globalThis.WebSocket = prevWs;
  });
  const app = await boot("listo", version, {}, undefined, { "harness:lengua": languagePref }, {
    web: true,
    beforeImport(w) {
      win = w;
      w.WebSocket = fake.Socket;
      globalThis.WebSocket = fake.Socket;
      let internals;
      Object.defineProperty(w, "__TAURI_INTERNALS__", {
        configurable: true,
        get: () => internals,
        set: (value) => {
          if (value && typeof value.invoke === "function") {
            const orig = value.invoke.bind(value);
            internals = {
              ...value,
              invoke: (cmd, args, options) => {
                invoked.push(cmd);
                return orig(cmd, args, options);
              },
            };
          } else {
            internals = value;
          }
        },
      });
    },
  });
  await waitFor(
    () => Boolean(win.document.querySelector("[data-sidebar-header]")) && fake.calls.length > 0,
    "la app web montada y conectada al relay",
    15_000,
  );
  return { app, fake, invoked };
}

test("en web con lengua empotrada no se pide list_language_packs en arranque ni tras idle", async (t) => {
  const { app, fake, invoked } = await bootWebWithLanguage(t, "web-boot-lang-bundled", "es");
  await sleep(500);
  const ipcCalls = invoked.filter((cmd) => cmd === "list_language_packs");
  const relayCalls = fake.calls.filter((c) => c.command === "list_language_packs");
  assert.equal(ipcCalls.length, 0, `no debía invocarse list_language_packs en arranque web: ${JSON.stringify(ipcCalls)}`);
  assert.equal(relayCalls.length, 0, `no debía viajar list_language_packs al relay en arranque web: ${JSON.stringify(relayCalls)}`);
  assert.deepEqual(app.failures, []);
});

test("en web con lengua externa sí se pide list_language_packs en arranque", async (t) => {
  const { app, invoked } = await bootWebWithLanguage(t, "web-boot-lang-external", "fr");
  await waitFor(
    () => invoked.includes("list_language_packs"),
    "list_language_packs para una lengua externa en web",
    5_000,
  );
  assert.deepEqual(app.failures, []);
});

test("en Danil Desk con lengua empotrada se conserva la carga diferida de list_language_packs", async () => {
  const app = await boot(
    "listo",
    "desk-boot-lang-bundled",
    {
      list_language_packs: [],
      list_workspaces: { workspaces: [{ id: "w", name: "W", context_root: null }], active: "w" },
      workspaces_startup: { workspaces: [{ id: "w", name: "W", context_root: null }], active: "w" },
      list_projects: [],
      list_portfolios: [],
      list_sources: [],
      list_live_sessions: [],
      list_agents: { agents: [], rechazados: [] },
      list_agent_status: [],
      list_models: { provider: "codex", models: [], fallback: false },
      list_surfaces: [],
      list_providers: [],
      list_active_turns: [],
      list_task_trees: [],
      guest_channels: [],
    },
    undefined,
    { "harness:lengua": "es" },
  );
  await waitFor(
    () => app.commands.includes("list_language_packs"),
    "list_language_packs en reposo para Danil Desk",
    5_000,
  );
  assert.deepEqual(app.failures, []);
});
