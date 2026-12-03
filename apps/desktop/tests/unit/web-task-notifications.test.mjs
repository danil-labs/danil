import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";
import { fleet, engine } from "../helpers/fake-relay.mjs";
import { until } from "../helpers/desktop-account.mjs";
import { installSessionsEdge } from "../helpers/web-sessions-edge.mjs";

installSessionsEdge();

const machine = (id) => ({ machine_id: id, name: id, state: "running", connection: "connected" });

const sessionRow = (id, title) => ({
  id,
  title,
  last_message: "",
  provider: "codex",
  model: "gpt-5.6",
  refs: [],
  updated_at: 0,
  turns: 0,
  parent: null,
  esperando: false,
});

test("web suppresses TaskNotifier toasts and General task notifications settings while keeping rail attention indicators", async (t) => {
  let currentAttention = [];
  const f = fleet({
    m1: {
      state: "online",
      table: {
        ...engine,
        list_workspaces: { workspaces: [{ id: "11", name: "W", context_root: null }], active: "11" },
        workspaces_startup: { workspaces: [{ id: "11", name: "W", context_root: null }], active: "11" },
        list_live_sessions: ({ project }) =>
          project === "" || project === "p1"
            ? [sessionRow("t1", "Primera tarea"), sessionRow("t2", "Segunda tarea")]
            : [],
        list_workspace_attention: () => currentAttention,
      },
    },
  });

  const prevFetch = globalThis.fetch;
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") {
      return Response.json({
        contract: "mvp-v1",
        items: ["machines", "machines.start", "machines.session", "workspaces"].map((name) => ({
          name,
          version: 1,
          status: "available",
        })),
      });
    }
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") return Response.json({ items: [machine("m1")], next_cursor: null });
    const ticket = /^\/v1\/machines\/([^/]+)\/tickets$/.exec(url.pathname);
    if (ticket) {
      return Response.json({
        ticket: "one-use",
        url: `wss://connect.danil.ai/v1/machines/${ticket[1]}/session`,
        expires_at: "2099-01-01T00:00:00Z",
      });
    }
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  t.after(() => {
    globalThis.fetch = prevFetch;
  });

  const app = await boot("listo", "web-task-notifications", {}, undefined, {}, {
    web: true,
    beforeImport(w) {
      w.WebSocket = globalThis.WebSocket = class {
        constructor(url, protocols) {
          return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols);
        }
      };
    },
  });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));

  const doc = app.w.document;
  assert.ok(await until(() => doc.querySelector('button[aria-label="Configuración"]')), "settings trigger mounts");
  assert.ok(await until(() => doc.querySelector('[data-workspace-tile="11"]')), "workspace rail tile mounts");
  assert.ok(await until(() => doc.querySelector('[data-sesion="m1~t2"]')), "remote task row mounts");
  assert.ok(await until(() => f.relays.m1.calls.some((c) => c.command === "list_workspace_attention")), "initial attention read runs");
  assert.ok(await until(() => f.relays.m1.subscriptions.length > 0), "relay subscribes to events");
  f.relays.m1.push({ type: "events", cursor: 1, gap: false, replay: false, runtime: "rt", events: [] });
  await sleep(100);

  let cursor = 2;
  for (const state of ["failed", "asked", "approving"]) {
    currentAttention = [{ workspace: "11", tasks: [{ session: "t2", project: "p1", state }] }];
    f.relays.m1.push({
      type: "events",
      cursor: cursor++,
      gap: false,
      replay: false,
      runtime: "rt",
      events: [{ name: "attention", payload: currentAttention }],
    });
    app.w.dispatchEvent(new app.w.CustomEvent("harness:service-resync"));
    assert.ok(
      await until(() => doc.querySelector(`[data-workspace-tile="11"][data-attention="${state}"]`)),
      `rail attention indicator reflects ${state}`,
    );
    await sleep(100);
    assert.equal(doc.querySelector("[data-task-notice]"), null, `web does not mount TaskNotifier toast for ${state}`);
  }

  const trayResult = await app.w.__TAURI_INTERNALS__.invoke("tray_notify", {
    title: "T",
    body: "B",
    needsYou: true,
    key: "11/t2",
  });
  assert.equal(trayResult, null, "web transport silences tray_notify");
  assert.equal(
    f.relays.m1.calls.filter((c) => c.command === "tray_notify").length,
    0,
    "tray_notify never reaches the machine relay",
  );

  doc.querySelector('button[aria-label="Configuración"]')?.click();
  assert.ok(await until(() => doc.querySelector("#cfg-panel h2")?.textContent?.trim() === "General"), "General panel opens");
  await sleep(80);
  const headings = [...doc.querySelectorAll("#cfg-panel h3")].map((h) => h.textContent?.trim());
  assert.ok(headings.includes("Idioma"), "General keeps Idioma section");
  assert.ok(!headings.includes("Notificaciones"), "General hides Notificaciones section in web");
  assert.equal(doc.querySelector('[data-setting="notify-behavior"]'), null, "General hides NotifyBehavior in web");

  assert.deepEqual(app.failures.filter((msg) => !msg.includes("Not implemented: HTMLCanvasElement")), []);
});
