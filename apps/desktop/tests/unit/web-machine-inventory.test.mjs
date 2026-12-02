import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";
import { fleet, engine } from "../helpers/fake-relay.mjs";
import { open, HOME, VM, remote, until } from "../helpers/desktop-account.mjs";
import { installSessionsEdge } from "../helpers/web-sessions-edge.mjs";

installSessionsEdge();

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const machine = id => ({ machine_id: id, name: id, state: "running", connection: "connected" });
async function web(t, name, { state = "online" } = {}) {
  const f = fleet({ m1: { state, table: { ...engine, list_workspaces: { workspaces: [{ id: "11", name: "W", context_root: null }], active: "11" }, workspaces_startup: { workspaces: [{ id: "11", name: "W", context_root: null }], active: "11" } } }, m2: { state, table: { ...engine, list_workspaces: { workspaces: [{ id: "11", name: "W", context_root: null }], active: "11" }, workspaces_startup: { workspaces: [{ id: "11", name: "W", context_root: null }], active: "11" } } } });
  let read = () => Response.json({ items: [machine("m1"), machine("m2")] });
  let reads = 0;
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map(name => ({ name, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") { reads++; return read(); }
    const ticket = /^\/v1\/machines\/([^/]+)\/tickets$/.exec(url.pathname);
    if (ticket) return Response.json({ ticket: "one-use", url: `wss://connect.danil.ai/v1/machines/${ticket[1]}/session`, expires_at: "2099-01-01T00:00:00Z" });
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await boot("listo", `i90-web-${name}`, {}, undefined, {}, { web: true, beforeImport(w) {
    w.WebSocket = globalThis.WebSocket = class { constructor(url, protocols) { return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols); } };
  } });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  assert.ok(await until(() => app.w.document.querySelector('[data-machine-row="m2"]')));
  assert.ok(await until(() => app.w.document.querySelector('[aria-label^="Nueva tarea en P1"]')));
  app.w.document.querySelector('[aria-label^="Nueva tarea en P1"]').click();
  assert.ok(await until(() => app.w.document.querySelector('button[aria-label="Proyecto"]')));
  app.w.document.querySelector('button[aria-label="Proyecto"]').click();
  const add = () => [...app.w.document.querySelectorAll("button")].find(b => b.textContent.trim().startsWith("Añadir un proyecto"));
  assert.ok(await until(add)); add().click();
  assert.ok(await until(() => app.w.document.querySelector('[data-create-on]')));
  await sleep(100);
  return { app, f, reads: () => reads, read: next => { read = next; } };
}

for (const failure of [503, "network", 408, 429]) test(`B1 R: web refresh ${failure} conserva flota y Crear en`, async t => {
  const { app, f, reads, read } = await web(t, `B1-${failure}`);
  const before = reads();
  read(() => { if (failure === "network") throw new TypeError("network"); return new Response(null, { status: failure }); });
  f.relays.m1.setState("offline");
  assert.ok(await until(() => reads() > before)); await sleep(150);
  assert.deepEqual((await app.w.__TAURI_INTERNALS__.invoke("machine_list")).map(m => m.id).sort(), ["m1", "m2"], "el router conserva la flota");
  assert.ok(app.w.document.querySelector('[data-create-on]'), "Crear en sigue montado");
  assert.ok(app.w.document.querySelector('[data-machine-row="m2"]'), "la flota no se vacía");
  assert.equal(app.w.document.querySelector('[data-machines-unavailable]'), null);
  read(() => Response.json({ items: [machine("m1"), machine("m2")] }));
  assert.deepEqual(app.failures, []);
});

test("B2 G: unknown a online no pasa por apagada", async t => {
  const { app, f } = await web(t, "B2");
  f.relays.m1.setState("unknown"); f.relays.m2.setState("unknown");
  const states = [];
  const sample = () => states.push(...[...app.w.document.querySelectorAll('[data-machine-row]')].map(row => row.dataset.state));
  const observer = new app.w.MutationObserver(sample); observer.observe(app.w.document.body, { attributes: true, subtree: true, childList: true }); sample();
  f.relays.m1.setState("online"); f.relays.m2.setState("online"); await sleep(150); sample(); observer.disconnect();
  assert.ok(!states.includes("offline"), states.join(","));
  assert.equal(app.w.document.querySelector("[data-web-sync-toast]"), null, "a machine changing state shows no floating notice");
  assert.ok(app.w.document.querySelector('[data-create-on]')); assert.deepEqual(app.failures, []);
});

test("B3 G: refresh single-flight y list tardía tras close no escribe", async t => {
  const { app, f, reads, read } = await web(t, "B3");
  const gate = deferred(); const before = reads(); read(() => gate.promise);
  f.relays.m1.setState("offline"); f.relays.m2.setState("offline");
  assert.ok(await until(() => reads() > before)); await sleep(100);
  assert.equal(reads(), before + 1, "dos refresh comparten una lectura");
  app.w.dispatchEvent(new app.w.Event("pagehide"));
  await sleep(50);
  const afterClose = app.w.document.querySelector("#root").innerHTML;
  gate.resolve(Response.json({ items: [machine("late")] })); await sleep(150);
  assert.equal(app.w.document.querySelector("#root").innerHTML, afterClose, "list tardía no escribe después de close");
  assert.equal(app.w.document.querySelector('[data-machine-row="late"]'), null); assert.deepEqual(app.failures, []);
});

test("B4 G: Desk listComputers transitorio conserva lista previa", async () => {
  const { app } = await open("i90-B4", { computers: [HOME, { ...VM, state: "online" }], relays: { cmp_vm: { state: "online", table: remote("Panel", "Tarea") } } });
  assert.ok(app.w.document.querySelector('[data-sesion="cmp_vm~t1"]'));
  const previous = globalThis.fetch;
  let failed = false;
  const fetcher = (url, init) => {
    if (String(url).startsWith("https://relay.test/v1/computers")) { failed = true; return Promise.resolve(new Response(null, { status: 503 })); }
    return previous(url, init);
  };
  fetcher.__jsdomApp = true; globalThis.fetch = fetcher;
  app.w.dispatchEvent(new app.w.CustomEvent("harness:account-computers"));
  assert.ok(await until(() => failed)); await sleep(50);
  assert.ok(app.w.document.querySelector('[data-sesion="cmp_vm~t1"]')); assert.deepEqual(app.failures, []);
});

for (const [status, code] of [[401, null], [403, null], [404, null], [501, null], [403, "license_required"]]) test(`B5 G: lista válida seguida de ${status}/${code ?? "HTTP"} invalida la flota`, async t => {
  const { app, f, reads, read } = await web(t, `B5-${status}-${code}`);
  assert.deepEqual((await app.w.__TAURI_INTERNALS__.invoke("machine_list")).map(m => m.id).sort(), ["m1", "m2"], "parte de una flota válida");
  const before = reads();
  read(() => code ? Response.json({ code }, { status }) : new Response(null, { status }));
  f.relays.m1.setState("offline");
  assert.ok(await until(() => reads() > before)); await sleep(150);
  assert.deepEqual(await app.w.__TAURI_INTERNALS__.invoke("machine_list"), [], "una respuesta definitiva no conserva máquinas revocadas");
  // W4 (plan web varias sesiones): un 401 de un contexto deja sus máquinas fuera y la ventana abierta; solo la cookie muerta la cierra.
  if (status === 401) assert.ok(app.w.document.querySelector('[data-sidebar-header]'), "un contexto vencido no desmonta la ventana");
  else assert.ok(app.w.document.querySelector('[data-machines-unavailable]'), "la falta de acceso o de servicio es visible");
  assert.deepEqual(app.failures, []);
});

for (const body of [{}, { code: "not_remotely_startable" }]) test(`E4: web stops ticket loop on 409 ${body.code ?? "no_code"}`, async (t) => {
  const f = fleet({ m1: { state: "online", table: engine } });
  let ticketCalls = 0;
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map(name => ({ name, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") return Response.json({ items: [machine("m1")], next_cursor: null });
    if (url.pathname === "/v1/machines/m1/tickets") {
      ticketCalls += 1;
      return Response.json(body, { status: 409, headers: { "content-type": "application/problem+json" } });
    }
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await boot("listo", `e4-409-${body.code ?? "empty"}`, {}, undefined, {}, {
    web: true,
    beforeImport(w) {
      w.WebSocket = globalThis.WebSocket = class { constructor(url, protocols) { return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols); } };
    },
  });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  await until(() => ticketCalls >= 1);
  await sleep(1_200);
  assert.equal(ticketCalls, 1, "no passive retry loop on definitive 409");
  assert.deepEqual(app.failures, []);
});

test("E4: web honors Retry-After on 409 operation_in_progress and recovers on 201", async (t) => {
  const f = fleet({ m1: { state: "online", table: engine } });
  let ticketCalls = 0;
  let firstAt = 0;
  let secondAt = 0;
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map(name => ({ name, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") return Response.json({ items: [machine("m1")], next_cursor: null });
    if (url.pathname === "/v1/machines/m1/tickets") {
      ticketCalls += 1;
      if (ticketCalls === 1) {
        firstAt = Date.now();
        return Response.json({ code: "operation_in_progress" }, { status: 409, headers: { "content-type": "application/problem+json", "retry-after": "1" } });
      }
      secondAt = Date.now();
      return Response.json({ ticket: "ok-2", url: "wss://connect.danil.ai/v1/machines/m1/session", protocol: "danil.machine-session.v1", expires_at: "2099-01-01T00:00:00Z" }, { status: 201 });
    }
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await boot("listo", "e4-409-operation-in-progress", {}, undefined, {}, {
    web: true,
    beforeImport(w) {
      w.WebSocket = globalThis.WebSocket = class { constructor(url, protocols) { return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols); } };
    },
  });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  await until(() => ticketCalls === 2 && f.relays.m1.sockets.length >= 1);
  assert.ok(secondAt - firstAt >= 900, `expected Retry-After >= 900ms, got ${secondAt - firstAt}ms`);
  assert.deepEqual(app.failures, []);
});

test("E4: starting -> off triggers 0 refresh() calls and onChange cooldown throttles rapid flips", async (t) => {
  const f = fleet({ m1: { state: "stopped", table: engine } });
  let machineReads = 0;
  let readsBeforeWakeFail = 0;
  let wakeResolved = false;
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map(name => ({ name, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") {
      machineReads += 1;
      return Response.json({ items: [{ machine_id: "m1", name: "m1", state: "stopped", connection: "disconnected", kind: "organization", organization_id: "org_A" }], next_cursor: null });
    }
    if (url.pathname === "/v1/machines/m1/tickets") {
      const payload = init?.body ? JSON.parse(String(init.body)) : {};
      if (payload.wake === true) {
        await sleep(120);
        readsBeforeWakeFail = machineReads;
        wakeResolved = true;
        return Response.json({ code: "machine_unreachable" }, { status: 409, headers: { "content-type": "application/problem+json" } });
      }
      return Response.json({ code: "machine_stopped" }, { status: 409, headers: { "content-type": "application/problem+json" } });
    }
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await boot("listo", "e4-starting-to-off", {}, undefined, {}, {
    web: true,
    beforeImport(w) {
      w.WebSocket = globalThis.WebSocket = class { constructor(url, protocols) { return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols); } };
    },
  });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  await until(() => wakeResolved);
  await sleep(300);
  assert.equal(machineReads, readsBeforeWakeFail, "starting -> off produces 0 additional refresh() calls");
  assert.deepEqual(app.failures, []);

  // Rapid power transitions within 10s cooldown trigger at most 1 refresh().
  const fCooldown = fleet({ m1: { state: "online", table: engine } });
  let cooldownReads = 0;
  const cooldownFetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map(name => ({ name, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") {
      cooldownReads += 1;
      return Response.json({ items: [{ machine_id: "m1", name: "m1", state: "running", connection: "connected", kind: "personal" }], next_cursor: null });
    }
    if (url.pathname === "/v1/machines/m1/tickets") {
      return Response.json({ ticket: "ok", url: "wss://connect.danil.ai/v1/machines/m1/session", expires_at: "2099-01-01T00:00:00Z" }, { status: 201 });
    }
    return new Response(null, { status: 404 });
  };
  cooldownFetcher.__jsdomApp = true;
  globalThis.fetch = cooldownFetcher;
  const cooled = await boot("listo", "e4-onchange-cooldown", {}, undefined, {}, {
    web: true,
    beforeImport(w) {
      w.WebSocket = globalThis.WebSocket = class { constructor(url, protocols) { return new fCooldown.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols); } };
    },
  });
  t.after(() => cooled.w.dispatchEvent(new cooled.w.Event("pagehide")));
  await until(() => fCooldown.relays.m1.sockets.length >= 1 && cooled.w.document.querySelector('[data-sidebar-header]'));
  await sleep(150);
  const before = cooldownReads;
  fCooldown.relays.m1.setState("offline");
  await until(() => cooldownReads > before);
  await sleep(100);
  assert.equal(cooldownReads, before + 1);
  fCooldown.relays.m1.setState("online");
  fCooldown.relays.m1.setState("offline");
  await sleep(250);
  assert.equal(cooldownReads, before + 1, "subsequent transitions within 10s cooldown skip refresh()");
  assert.deepEqual(cooled.failures, []);
});

test("E4: update() calls autoWaker.wake at most once per context/workspace across fast and slow orgs", async (t) => {
  const f = fleet({ vm_fast: { state: "stopped", table: engine } });
  let wakeTicketCalls = 0;
  let slowResolved = false;
  const echo = (context, body) => Response.json(body, { headers: { "X-Danil-Session-Applied": context, "X-Danil-Session-Applied-Org": context === "ctx_fast" ? "org_fast" : "org_slow" } });
  const fetcher = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    const context = new Headers(init?.headers).get("X-Danil-Session");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map(name => ({ name, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/identity/sessions") {
      return Response.json({
        version: 1,
        primary: "ses_1",
        default_context: "ctx_fast",
        items: [{
          session_id: "ses_1",
          sub: "user_A",
          email: "a@example.test",
          contexts: [
            { context_id: "ctx_fast", org: "org_fast", org_name: "Fast", plan: "pro", personal: true },
            { context_id: "ctx_slow", org: "org_slow", org_name: "Slow", plan: "pro" },
          ],
        }],
      });
    }
    if (url.pathname === "/v1/identity/sessions/catalog") {
      return Response.json({
        version: 1,
        items: [{
          session_id: "ses_1",
          sub: "user_A",
          email: "a@example.test",
          contexts: [
            { context_id: "ctx_fast", org: "org_fast", org_name: "Fast", catalog_state: "listed", workspaces: [{ account_id: "a1", engine_workspace_id: "ws_fast", name: "Fast WS" }] },
            { context_id: "ctx_slow", org: "org_slow", org_name: "Slow", catalog_state: "listed", workspaces: [{ account_id: "a2", engine_workspace_id: "ws_slow", name: "Slow WS" }] },
          ],
        }],
      });
    }
    if (url.pathname === "/v1/identity/me") return echo(context ?? "ctx_fast", { id: "user_A", name: "Operator", workspace: "ws_fast", organizations: [] });
    if (url.pathname === "/v1/workspaces/preferences") return echo(context, { version: 1, added: context === "ctx_fast" ? ["ws_fast"] : ["ws_slow"] });
    if (url.pathname === "/v1/workspaces") return echo(context, { items: [], next_cursor: null });
    if (url.pathname === "/v1/credits/balance") return echo(context, { items: [] });
    if (url.pathname === "/v1/machines") {
      if (context === "ctx_fast") {
        return echo(context, { items: [{ machine_id: "vm_fast", name: "Fast VM", state: "stopped", connection: "disconnected", kind: "organization", organization_id: "org_fast" }], next_cursor: null });
      }
      await sleep(150);
      slowResolved = true;
      return echo(context, { items: [], next_cursor: null });
    }
    if (url.pathname === "/v1/machines/vm_fast/tickets") {
      const payload = init?.body ? JSON.parse(String(init.body)) : {};
      if (payload.wake === true) {
        wakeTicketCalls += 1;
        return Response.json({ code: "service_unavailable" }, { status: 503, headers: { "content-type": "application/problem+json" } });
      }
      return Response.json({ code: "machine_stopped" }, { status: 409, headers: { "content-type": "application/problem+json" } });
    }
    return echo(context ?? "ctx_fast", {}, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  fetcher.__sessions = true;
  globalThis.fetch = fetcher;
  const app = await boot("listo", "e4-single-wake-per-update", {}, undefined, {}, {
    web: true,
    beforeImport(w) {
      w.WebSocket = globalThis.WebSocket = class { constructor(url, protocols) { return new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols); } };
    },
  });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  await until(() => slowResolved);
  await sleep(150);
  assert.equal(wakeTicketCalls, 1, "update() calls autoWaker.wake at most once per context/workspace");
  assert.deepEqual(app.failures, []);
});

for (const renewAllowed of [false, true]) test(`E4: RelaySession in web passes and evaluates renewInChannel=${renewAllowed}`, async (t) => {
  const f = fleet({ m1: { state: "online", table: engine } });
  let tickets = 0;
  let socketCount = 0;
  const authTickets = [];
  const caps = ["machines", "machines.start", "machines.session", ...(renewAllowed ? ["machines.session.renew"] : []), "workspaces"];
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: caps.map(name => ({ name, version: 1, status: "available" })) });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") return Response.json({ items: [machine("m1")], next_cursor: null });
    if (url.pathname === "/v1/machines/m1/tickets") {
      tickets += 1;
      return Response.json({
        ticket: `ticket-${tickets}`,
        url: "wss://connect.danil.ai/v1/machines/m1/session",
        protocol: "danil.machine-session.v1",
        expires_at: "2099-01-01T00:00:00Z",
        session_expires_at: new Date(Date.now() + 2_000).toISOString(),
      }, { status: 201 });
    }
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await boot("listo", `e4-renew-${renewAllowed}`, {}, undefined, {}, {
    web: true,
    beforeImport(w) {
      w.WebSocket = globalThis.WebSocket = class {
        constructor(url, protocols) {
          socketCount += 1;
          const sock = new f.Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols);
          const origSend = sock.send.bind(sock);
          sock.send = (data) => {
            const msg = JSON.parse(data);
            if (msg.type === "auth" && msg.ticket) authTickets.push(msg.ticket);
            return origSend(data);
          };
          return sock;
        }
      };
    },
  });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  assert.ok(await until(() => tickets >= 2), "renewal requests ticket-2 before expiry");
  await sleep(100);
  if (renewAllowed) {
    assert.ok(authTickets.length >= 1, "renewInChannel sends auth ticket in channel");
    assert.equal(authTickets[0], "ticket-2");
    assert.equal(socketCount, 1, "stays on the same WebSocket when renewInChannel is permitted");
  } else {
    assert.equal(authTickets.length, 0, "does not send in-channel auth without capability");
    assert.ok(socketCount >= 2, "opens a handover WebSocket when renewInChannel is false");
  }
  assert.deepEqual(app.failures, []);
});
