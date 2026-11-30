/**
 * The desktop signed in to the Danil account adds the tasks of the other
 * computers of the person to its own (`features/machines/router.ts`): its own
 * engine stays on the native IPC, paints first and keeps its ids; each other
 * computer is a relay session that only adds its slice. A call goes to another
 * machine only by its envelope (the `x-terminus-machine` header), never by an
 * id in its arguments. Signed out, nothing changes.
 * Mounts `dist/` with a simulated IPC (the local engine) and a fake relay.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { HOME, local, MAC, open, remote, row, until, VM } from "../helpers/desktop-account.mjs";
import { engine, fleet } from "../helpers/fake-relay.mjs";
import { boot, sleep } from "../helpers/jsdom-app.mjs";

const ACME = { context_id: "acme", org: "org_acme", org_name: "Acme", plan: "pro", workspaces: "all" };
const ACME_W = { id: "w", name: "W", account: { org: ACME.org, account_id: "101" } };

/**
 * Desk with workspace `w` of organization Acme open. The spaces its clients share, and their order, come
 * from the organization's catalog (`/v1/workspaces/101/spaces`); `vm` is the table of its machine (`/v1/machines`).
 */
async function openOrganization(name, { catalog, vm = null, storage = {}, extra = {} }) {
  const f = fleet(vm ? { cmp_vm: { state: "online", table: vm } } : {});
  let catalogReads = 0;
  const machine = { machine_id: "cmp_vm", name: "Danil VM", state: "running", connection: "connected", kind: "organization", organization_id: ACME.org };
  const edge = ({ method = "GET", path }) => {
    if (path === "/v1/identity/me") return { status: 200, body: { id: "person", welcome_seen_at: "2026-11-01T00:00:00Z" } };
    if (path === "/v1/workspaces") return { status: 200, body: { items: [{ id: "101", org: ACME.org, name: "W", engine_workspace_id: "w", runs_on: ["personal", "cloud"] }] } };
    if (path === "/v1/workspaces/preferences") return { status: 200, body: { version: 1, added: ["w"] } };
    if (method === "GET" && path === "/v1/workspaces/101/spaces") { catalogReads++; return { status: 200, body: structuredClone(catalog) }; }
    if (vm && path === "/v1/capabilities") return { status: 200, body: { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } };
    if (vm && path === "/v1/machines") return { status: 200, body: { items: [machine] } };
    if (vm && path === "/v1/machines/cmp_vm/tickets") return { status: 201, body: { ticket: "qa", url: "wss://machines-session.danil.ai/v1/machines/cmp_vm/session", session_expires_at: new Date(Date.now() + 60_000).toISOString() } };
    return { status: 404, body: null };
  };
  const app = await boot("listo", name, local([], {
    machine_list: [{ id: "local", local: true, active: true, on: true, hosts: true, features: ["account_workspace_v1"] }],
    list_workspaces: { workspaces: [ACME_W], active: "w" },
    workspaces_startup: { workspaces: [ACME_W], active: "w" },
    danil_connect_status: { state: "disconnected", online: false },
    danil_session_status: { state: "connected", sessions: [{ family: "acme", email: "ana@example.com", contexts: [ACME] }] },
    danil_edge_fetch: edge,
    ...extra,
  }), undefined, storage, {
    beforeImport: () => {
      globalThis.WebSocket = class { constructor(url, protocols) { return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols); } };
    },
  });
  const doc = app.w.document;
  assert.ok(await until(() => doc.querySelector('[data-workspace-tile="w"]')), "the organization's workspace is in the rail");
  doc.querySelector('[data-workspace-tile="w"]').click();
  assert.ok(await until(() => doc.querySelector('[data-workspace-context="acme"][aria-current="true"]')), "the window opens it in its organization");
  const relayCalls = (id, command) => (f.relays[id]?.calls ?? []).filter((c) => c.command === command);
  return { app, doc, relayCalls, catalogReads: () => catalogReads };
}

test("el composer ofrece los modelos autenticados de la máquina seleccionada", async () => {
  const { app, doc, relayCalls } = await open("desktop-composer-machine", {
    computers: [HOME, { ...MAC, state: "online" }],
    relays: { cmp_mac: { table: remote("Panel", "Tarea del Mac", {
      list_surfaces: [{ id: "claude", provider: "claude", label: "Claude Code", catalogo: "todo", usable: true, marca: null, porque: null }],
      list_models: ({ provider }) => ({ provider, models: [{ id: "remote-sonnet", label: "Sonnet del Mac", efforts: [], default_effort: null }], fallback: false }),
    }) } },
  });
  doc.querySelector('[aria-label="Ejecutar en"]').click();
  await sleep(150);
  doc.querySelector('[data-machine-option="cmp_mac"]').click();
  await sleep(600);
  assert.ok(relayCalls("cmp_mac", "list_surfaces").length, "el Mac no recibió la consulta de credenciales");
  assert.ok(doc.querySelector('[aria-label*="Sonnet del Mac"]'), "el composer conserva el modelo del motor local");
  doc.querySelector('[aria-label="Ejecutar en"]').click();
  await sleep(150);
  doc.querySelector('[data-machine-option="cmp_home"]').click();
  await sleep(600);
  assert.equal(doc.querySelector('[aria-label*="Sonnet del Mac"]'), null, "el modelo remoto sigue al volver a esta máquina");
  assert.deepEqual(app.failures, []);
});


test("one desktop uses the shared spaces order instead of an old local preference and refreshes on focus", async () => {
  const spaces = [
    { id: "a", name: "Alpha", folders: ["p1"], created_at: 1, updated_at: 1 },
    { id: "b", name: "Beta", folders: ["p1"], created_at: 2, updated_at: 2 },
  ];
  const catalog = { version: 1, spaces: spaces.map(({ id, name, folders }) => ({ id, name, folders })), order: ["a", "b"], task_spaces: {} };
  const { app, doc, catalogReads } = await openOrganization("desktop-account-space-order", {
    catalog, extra: { list_spaces: spaces },
    storage: { "harness.layout.spaces.order.w": '["b","a"]' },
  });
  // The spaces are listed in the strip's space menu, which opens on click.
  const ids = () => {
    if (!doc.querySelector("[data-space-list]")) doc.querySelector("[data-title-bar] [data-space-menu]")?.click();
    return [...doc.querySelectorAll("[data-space-list] [data-space]")].map(node => node.getAttribute("data-space"));
  };
  assert.ok(await until(() => ids().join(",") === "a,b"), "the organization's order wins over an old local order with only this machine");
  assert.ok(catalogReads() > 0, "the shared order comes from the organization's catalog");
  catalog.order = ["b", "a"];
  catalog.version = 2;
  const reads = catalogReads();
  app.w.dispatchEvent(new app.w.Event("focus"));
  assert.ok(await until(() => ids().join(",") === "b,a"), "an order changed on another client reaches the open window");
  assert.ok(catalogReads() > reads, "focus reads the catalog again");
  assert.deepEqual(app.failures, []);
});

for (const folder of ["", "p1"]) test(`remote row in folder ${JSON.stringify(folder)} stays open across a delayed load in another machine's space`, async () => {
  const a = { id: "sa", name: "QA A", folders: ["p1"], created_at: 1, updated_at: 1 };
  const b = { id: "sb", name: "QA B", folders: ["p1"], created_at: 2, updated_at: 2 };
  const catalog = { version: 1, spaces: [a, b].map(({ id, name, folders }) => ({ id, name, folders })), order: ["sa", "sb"], task_spaces: {} };
  const { app, doc, relayCalls } = await openOrganization(`remote-row-spaces-${folder || "root"}`, {
    catalog,
    extra: { list_spaces: [a, b], list_live_sessions: ({ project: p }) => p === "p1" ? [{ ...row("local", "Local A"), space: "sa" }] : [] },
    vm: remote("Remote", "Remote B", {
      list_live_sessions: ({ project: p }) => p === folder ? [{ ...row("t1", "Remote B"), turns: 1, space: "sb" }] : [],
      load_session: async ({ id }) => {
        await sleep(150);
        return { ...engine.load_session({ id }), turns: [{ role: "assistant", text: "Remote transcript B" }] };
      },
    }),
  });
  doc.querySelector("[data-title-bar] [data-space-menu]").click();
  assert.ok(await until(() => doc.querySelector('[data-space-list] [data-space="sb"]')), "the space menu lists the organization's space");
  doc.querySelector('[data-space-list] [data-space="sb"]').click();
  assert.ok(await until(() => doc.querySelector('[data-sesion="cmp_vm~t1"]')), "the other machine's task is in that space");
  const target = doc.querySelector('[data-sesion="cmp_vm~t1"]');
  target.dispatchEvent(new app.w.PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse", clientX: 100, clientY: 100 }));
  target.dispatchEvent(new app.w.PointerEvent("pointerup", { bubbles: true, button: 0, pointerType: "mouse", clientX: 100, clientY: 100 }));
  target.click();
  await sleep(800);
  assert.equal(relayCalls("cmp_vm", "load_session").length, 1);
  assert.ok(doc.querySelector('[data-preview-header]'), "the temporary tab remains");
  assert.ok(doc.body.textContent.includes("Remote transcript B"), "the loaded conversation remains visible");
  assert.deepEqual(app.failures, []);
  app.w.close();
});

test("el composer pide proyectos y ramas a la máquina elegida", async () => {
  const branches = { branches: [{ reference: "refs/heads/vm-dev", name: "vm-dev", remote: false, commit: "abc", ahead: null, behind: null }], selected: "refs/heads/vm-dev", fetched_at: null };
  const { app, doc, relayCalls, native } = await open("desktop-composer-target", {
    computers: [HOME, { ...VM, state: "online" }],
    relays: { cmp_vm: { table: remote("Proyecto de la VM", "Tarea VM", { project_base_branches: branches }) } },
    extra: { project_base_branches: { branches: [], selected: null, fetched_at: null } },
  });
  doc.querySelector('button[aria-label="Ejecutar en"]').click();
  await sleep(100);
  doc.querySelector('[data-machine-option="cmp_vm"]').click();
  await sleep(300);
  doc.querySelector('button[aria-label="Proyecto"]').click();
  await sleep(100);
  const option = [...doc.querySelectorAll("button")].find(b => b.textContent.includes("Proyecto de la VM") && b.closest('[role="dialog"]'))
    ?? [...doc.querySelectorAll("button")].find(b => b.textContent.includes("Proyecto de la VM") && b.textContent.includes("tarea"));
  assert.ok(option, "el selector ofrece el proyecto de la VM");
  option.click();
  await sleep(400);
  assert.ok(relayCalls("cmp_vm", "project_base_branches").some(c => c.args.project === "p1"));
  assert.equal(native("project_base_branches").length, 0, "la rama local no se consulta");
  assert.ok(doc.body.textContent.includes("vm-dev"), "el selector muestra la rama de esa máquina");
  assert.deepEqual(app.failures, []);
});

// With a single window there is no edge to split on: a drop near an edge opens in the window too.
for (const [name, x, y, cells] of [["center", 500, 400, 1], ["right", 950, 400, 1], ["down", 500, 750, 1]]) {
  test(`rail task drops into ${name} without opening on pointerdown and keeps remote identity`, async () => {
    const { app, doc, relayCalls } = await open(`rail-drop-${name}`, {
      computers: [HOME, { ...VM, state: "online" }],
      relays: { cmp_vm: { state: "online", table: remote("Remote", "Remote drag") } },
    });
    try {
      const target = doc.querySelector('[data-sesion="cmp_vm~t1"]');
      assert.ok(target);
      const panel = doc.querySelector('[data-ventana]:not([data-tira])');
      assert.ok(panel);
      panel.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 });
      doc.elementFromPoint = () => panel;
      const pointer = (type, px, py, buttons = 1) => new app.w.PointerEvent(type, {
        bubbles: true, button: 0, buttons, pointerId: 1, isPrimary: true, clientX: px, clientY: py,
      });
      target.dispatchEvent(pointer("pointerdown", 100, 100));
      assert.equal(relayCalls("cmp_vm", "load_session").length, 0);
      app.w.dispatchEvent(pointer("pointermove", x, y));
      app.w.dispatchEvent(pointer("pointerup", x, y, 0));
      await sleep(700);
      assert.equal(relayCalls("cmp_vm", "load_session").length, 1);
      assert.equal(doc.querySelectorAll('[data-preview-header]').length, 0, "the dropped task is retained");
      const sites = new Set([...doc.querySelectorAll('[data-tira]')].map(el => el.dataset.ventana));
      assert.equal(sites.size, cells);
      assert.deepEqual(app.failures, []);
    } finally {
      app.w.close();
    }
  });
}

test("rail drag cancels with Escape and preserves a subsequent normal click", async () => {
  const { app, doc, relayCalls } = await open("rail-drag-cancel", {
    computers: [HOME, { ...VM, state: "online" }],
    relays: { cmp_vm: { state: "online", table: remote("Remote", "Remote cancel") } },
  });
  try {
    const target = doc.querySelector('[data-sesion="cmp_vm~t1"]');
    const panel = doc.querySelector('[data-ventana]:not([data-tira])');
    doc.elementFromPoint = () => panel;
    const pointer = (type, x, buttons = 1) => new app.w.PointerEvent(type, {
      bubbles: true, button: 0, buttons, pointerId: 7, isPrimary: true, clientX: x, clientY: 100,
    });
    target.dispatchEvent(pointer("pointerdown", 100));
    app.w.dispatchEvent(pointer("pointermove", 500));
    app.w.dispatchEvent(new app.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    app.w.dispatchEvent(pointer("pointerup", 500, 0));
    await sleep(100);
    assert.equal(relayCalls("cmp_vm", "load_session").length, 0);
    assert.equal(doc.querySelectorAll('[role="tab"]').length, 0);
    target.dispatchEvent(pointer("pointerdown", 100));
    app.w.dispatchEvent(pointer("pointerup", 100, 0));
    target.click();
    await sleep(700);
    assert.equal(relayCalls("cmp_vm", "load_session").length, 1);
    assert.ok(doc.querySelector('[data-preview-header]'), "normal click still opens a preview");
    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
});

test("rail folder drops still move the task on its own machine without opening a tab", async () => {
  const { app, doc, relayCalls } = await open("rail-folder-drop", {
    computers: [HOME, { ...VM, state: "online" }],
    relays: { cmp_vm: { state: "online", table: remote("Remote", "Remote move", { move_session: null }) } },
  });
  try {
    const target = doc.querySelector('[data-sesion="cmp_vm~t1"]');
    const folder = doc.createElement("div");
    folder.dataset.destino = "p2";
    doc.body.append(folder);
    doc.elementFromPoint = () => folder;
    const pointer = (type, x, buttons = 1) => new app.w.PointerEvent(type, {
      bubbles: true, button: 0, buttons, pointerId: 2, isPrimary: true, clientX: x, clientY: 100,
    });
    target.dispatchEvent(pointer("pointerdown", 100));
    app.w.dispatchEvent(pointer("pointermove", 500));
    app.w.dispatchEvent(pointer("pointerup", 500, 0));
    await sleep(200);
    const moves = relayCalls("cmp_vm", "move_session");
    assert.equal(moves.length, 1);
    assert.equal(moves[0].args.id, "t1");
    assert.equal(moves[0].args.to, "p2");
    assert.equal(relayCalls("cmp_vm", "load_session").length, 0);
    assert.equal(doc.querySelectorAll('[role="tab"]').length, 0);
    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
});

test("dragging an existing task preview retains that same tab", async () => {
  const { app, doc, relayCalls } = await open("rail-preview-drop", {
    computers: [HOME, { ...VM, state: "online" }],
    relays: { cmp_vm: { state: "online", table: remote("Remote", "Remote preview") } },
  });
  try {
    doc.querySelector('[data-sesion="cmp_vm~t1"]').click();
    await sleep(700);
    assert.ok(doc.querySelector('[data-preview-header]'));
    const target = doc.querySelector('[data-sesion="cmp_vm~t1"]');
    const panel = doc.querySelector('[data-ventana]:not([data-tira])');
    doc.elementFromPoint = () => panel;
    const pointer = (type, x, buttons = 1) => new app.w.PointerEvent(type, {
      bubbles: true, button: 0, buttons, pointerId: 3, isPrimary: true, clientX: x, clientY: 100,
    });
    target.dispatchEvent(pointer("pointerdown", 100));
    app.w.dispatchEvent(pointer("pointermove", 500));
    app.w.dispatchEvent(pointer("pointerup", 500, 0));
    await sleep(100);
    assert.equal(doc.querySelectorAll('[data-preview-header]').length, 0);
    assert.equal(doc.querySelectorAll('[role="tab"]').length, 1);
    assert.ok(relayCalls("cmp_vm", "load_session").every(call => call.args.id === "t1"));
    assert.deepEqual(app.failures, []);
  } finally {
    app.w.close();
  }
});
