import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";
import { engine, fleet } from "../helpers/fake-relay.mjs";
import { installSessionsEdge } from "../helpers/web-sessions-edge.mjs";

/**
 * PR-2 (A1, A2, A3, A5, A10, B5): en la web, que el relay rebote o que la máquina
 * vuelva no muda de workspace. La tarea abierta, su nodo en el riel, el hilo (y con
 * él su scroll) y el borrador siguen donde estaban. Cambiar de A a B sí lo reinicia.
 */
installSessionsEdge();

const until = async (read, max = 120) => {
  for (let i = 0; i < max; i++) {
    if (read()) return true;
    await sleep(25);
  }
  return false;
};
const machine = (id) => ({ machine_id: id, name: id, state: "running", connection: "connected" });
const ws = (id) => ({ id, name: `W${id}`, context_root: null });

async function web(t, name) {
  let listed = { workspaces: [ws("11"), ws("12")], active: "11" };
  const table = { ...engine, list_workspaces: () => listed, workspaces_startup: () => listed, set_active_workspace: ({ id }) => { listed = { ...listed, active: id }; return null; } };
  const f = fleet({ m1: { state: "online", table } });
  let machines = () => Response.json({ items: [machine("m1")], next_cursor: null });
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map((n) => ({ name: n, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W11", role: "owner" }, { id: "12", org: "org_A", name: "W12", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") return machines();
    const ticket = /^\/v1\/machines\/([^/]+)\/tickets$/.exec(url.pathname);
    if (ticket) return Response.json({ ticket: "one-use", url: `wss://connect.danil.ai/v1/machines/${ticket[1]}/session`, expires_at: "2099-01-01T00:00:00Z" });
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await boot("listo", `rb-${name}`, {}, undefined, {}, { web: true, beforeImport(w) {
    w.WebSocket = globalThis.WebSocket = class { constructor(url, protocols) { return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols); } };
  } });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const doc = app.w.document;
  const row = () => doc.querySelector('[data-sesion$="t1"]');
  // En la web la fila es `<máquina>~<tarea>`.
  assert.ok(await until(row), "el riel pinta la tarea t1");
  row().click();
  assert.ok(await until(() => app.w.location.search.includes("t1") || doc.querySelector("textarea")), "la tarea abre");
  await sleep(300);
  const field = () => doc.querySelector("textarea");
  assert.ok(field(), "el compositor de la tarea está montado");
  assert.ok(await until(() => doc.querySelector("[data-chat-thread]")), "el hilo de la tarea está montado");
  field().value = "borrador a medias";
  field().dispatchEvent(new app.w.Event("input", { bubbles: true }));
  await sleep(150);
  const calls = (command) => f.relays.m1.calls.filter((c) => c.command === command).length;
  return {
    app, doc, f, row, field, calls,
    list: (next) => { listed = next; },
    machines: (next) => { machines = next; },
  };
}

/** Lo que una mudanza borraría y un rebote debe conservar. */
function snapshot(h) {
  // Sin layout en jsdom, el scroll del hilo vive mientras viva su elemento.
  const thread = h.doc.querySelector("[data-chat-thread]");
  return {
    url: h.app.w.location.href,
    row: h.row(),
    rowSelected: h.row()?.getAttribute("aria-current") ?? h.row()?.dataset.active ?? null,
    draft: h.field()?.value ?? null,
    field: h.field(),
    thread,
  };
}
function assertPreserved(h, before, label) {
  const after = snapshot(h);
  assert.equal(after.url, before.url, `${label}: la URL de la tarea abierta no cambia`);
  assert.equal(after.row, before.row, `${label}: el nodo del riel es el mismo`);
  assert.equal(after.rowSelected, before.rowSelected, `${label}: la tarea sigue seleccionada`);
  assert.equal(after.draft, "borrador a medias", `${label}: el borrador sigue`);
  assert.equal(after.field, before.field, `${label}: el compositor no se volvió a montar`);
  assert.equal(after.thread, before.thread, `${label}: el hilo (y su scroll) no se volvió a montar`);
  assert.equal(h.doc.querySelector("[data-workspace-loading]"), null, `${label}: sin esqueleto de carga`);
}

test("RB-1: el relay se cae y reconecta en el mismo workspace sin anunciar mudanza ni tocar la vista", async (t) => {
  const h = await web(t, "RB-1");
  const before = snapshot(h);
  let moved = 0;
  h.app.w.addEventListener("harness:workspace", () => moved++);
  h.f.relays.m1.setState("offline");
  await sleep(200);
  h.f.relays.m1.drop(1006, "bounce");
  assert.ok(await until(() => h.f.relays.m1.sockets.some((s) => s.readyState === 1)), "la sesión reconecta");
  h.f.relays.m1.setState("online");
  await sleep(600);
  assert.equal(moved, 0, "un rebote del relay no anuncia una mudanza (`harness:workspace`)");
  assertPreserved(h, before, "RB-1");
  assert.deepEqual(h.app.failures, []);
});

test("RB-2: la máquina apaga y vuelve (`harness:workspace-relisted`) sin mudar", async (t) => {
  const h = await web(t, "RB-2");
  const before = snapshot(h);
  const lists = h.calls("list_workspaces");
  h.f.relays.m1.setState("offline");
  await sleep(200);
  h.f.relays.m1.setState("online");
  await sleep(200);
  h.app.w.dispatchEvent(new h.app.w.CustomEvent("harness:workspace-relisted"));
  assert.ok(await until(() => h.calls("list_workspaces") > lists), "el workspace se relee");
  await sleep(300);
  assertPreserved(h, before, "RB-2");
  assert.deepEqual(h.app.failures, []);
});

test("RB-3: `no_machines` → `ready` en el mismo workspace relee sin reiniciar", async (t) => {
  const h = await web(t, "RB-3");
  const before = snapshot(h);
  h.machines(() => Response.json({ items: [], next_cursor: null }));
  h.f.relays.m1.setState("offline");
  assert.ok(await until(() => h.doc.querySelector('[data-machine-row="m1"]') === null), "la flota queda vacía (no_machines)");
  await sleep(200);
  const lists = h.calls("list_workspaces");
  h.machines(() => Response.json({ items: [machine("m1")], next_cursor: null }));
  h.f.relays.m1.setState("online");
  // Volver a la pestaña relee una flota vacía.
  h.app.w.dispatchEvent(new h.app.w.Event("focus"));
  assert.ok(await until(() => h.calls("list_workspaces") > lists), "`no_machines → ready` relee el workspace");
  await sleep(500);
  assertPreserved(h, before, "RB-3");
  assert.deepEqual(h.app.failures, []);
});

test("RB-4: la lista del mismo workspace cambia (otro workspace, migración) y la vista se queda", async (t) => {
  const h = await web(t, "RB-4");
  const before = snapshot(h);
  h.list({ workspaces: [ws("11"), ws("12"), ws("13")], active: "11", migrations: [{ version: 2, at: 0, moved: [], problems: [] }] });
  h.app.w.dispatchEvent(new h.app.w.CustomEvent("harness:workspace-relisted"));
  await sleep(500);
  assertPreserved(h, before, "RB-4");
  assert.deepEqual(h.app.failures, []);
});

test("RB-5: varios rebotes seguidos se juntan y siguen sin reiniciar", async (t) => {
  const h = await web(t, "RB-5");
  const before = snapshot(h);
  for (let i = 0; i < 4; i++) {
    h.app.w.dispatchEvent(new h.app.w.CustomEvent("harness:workspace-relisted"));
    h.f.relays.m1.setState(i % 2 ? "online" : "offline");
    await sleep(40);
  }
  h.f.relays.m1.setState("online");
  await sleep(800);
  assertPreserved(h, before, "RB-5");
  assert.deepEqual(h.app.failures, []);
});

test("RB-6: cambiar de A a B sí reinicia la vista", async (t) => {
  const h = await web(t, "RB-6");
  const before = snapshot(h);
  await h.app.w.__TAURI_INTERNALS__.invoke("set_active_workspace", { id: "12" }).catch(() => {});
  h.list({ workspaces: [ws("11"), ws("12")], active: "12" });
  h.app.w.dispatchEvent(new h.app.w.CustomEvent("harness:workspace"));
  const moved = await until(() => h.row()?.getAttribute("aria-current") !== before.rowSelected || h.field() !== before.field || h.doc.querySelector("[data-chat-thread]") !== before.thread);
  assert.ok(moved, "la mudanza cierra la tarea de A");
  assert.notEqual(h.doc.querySelector("[data-chat-thread]"), before.thread, "el hilo de A no se queda en B");
  assert.deepEqual(h.app.failures, []);
});
