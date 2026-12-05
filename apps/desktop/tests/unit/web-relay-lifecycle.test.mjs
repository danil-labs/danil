import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";
import { fleet, engine } from "../helpers/fake-relay.mjs";
import { until } from "../helpers/desktop-account.mjs";
import { installSessionsEdge } from "../helpers/web-sessions-edge.mjs";

installSessionsEdge();

const machine = id => ({ machine_id: id, name: id, state: "running", connection: "connected" });
const table = { ...engine, list_workspaces: { workspaces: [{ id: "11", name: "W", context_root: null }], active: "11" }, workspaces_startup: { workspaces: [{ id: "11", name: "W", context_root: null }], active: "11" } };

/** Danil Web con dos máquinas conectadas por el relay simulado; cuenta los sockets abiertos de cada una. */
async function web(t, name) {
  const f = fleet({ m1: { state: "online", table }, m2: { state: "online", table } });
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map(name => ({ name, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/identity/logout") return new Response(null, { status: 204 });
    if (url.pathname === "/v1/machines") return Response.json({ items: [machine("m1"), machine("m2")] });
    const ticket = /^\/v1\/machines\/([^/]+)\/tickets$/.exec(url.pathname);
    if (ticket) return Response.json({ ticket: "one-use", url: `wss://connect.danil.ai/v1/machines/${ticket[1]}/session`, expires_at: "2099-01-01T00:00:00Z" });
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await boot("listo", `relay-lifecycle-${name}`, {}, undefined, {}, { web: true, beforeImport(w) {
    w.WebSocket = globalThis.WebSocket = class { constructor(url, protocols) { return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols); } };
  } });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const sockets = () => Object.values(f.relays).flatMap(r => r.sockets);
  const open = () => sockets().filter(s => s.readyState < 2).length;
  assert.ok(await until(() => app.w.document.querySelector('[data-machine-row="m2"]')));
  assert.ok(await until(() => open() === 2), "one socket per machine");
  return { app, sockets, open };
}

test("signing out closes every machine socket and none reopens", async t => {
  const { app, sockets, open } = await web(t, "sign-out");
  const doc = app.w.document;
  doc.querySelector("[data-profile-menu] button").click();
  assert.ok(await until(() => doc.querySelector("[data-sign-out]")));
  doc.querySelector("[data-sign-out]").click();
  assert.ok(await until(() => doc.querySelector('a[href*="/v1/identity/login"]')), "the sign-in page");
  assert.ok(await until(() => open() === 0), "no machine socket stays open after sign-out");
  const created = sockets().length;
  await sleep(1_500);
  assert.equal(sockets().length, created, "and the sessions do not reconnect");
});

test("bfcache: a persisted pagehide releases the sockets and a persisted pageshow reopens them, without a reload", async t => {
  const { app, sockets, open } = await web(t, "bfcache");
  const transition = (name, persisted) => Object.assign(new app.w.Event(name), { persisted });
  app.w.dispatchEvent(transition("pagehide", true));
  assert.ok(await until(() => open() === 0), "no socket stays open while in the bfcache");
  const created = sockets().length;
  await sleep(1_500);
  assert.equal(sockets().length, created, "and none reconnects while frozen");
  app.w.dispatchEvent(transition("pageshow", true));
  assert.ok(await until(() => open() === 2), "restored: one socket per machine again");
  assert.ok(app.w.document.querySelector('[data-machine-row="m2"]'), "the same window, still mounted");
});
