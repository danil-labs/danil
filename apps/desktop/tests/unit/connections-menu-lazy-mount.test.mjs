// CM-1..CM-8: el menú de Conexiones del riel no pide nada mientras está
// cerrado, pide una vez por recurso al abrirse (TTL 30 s compartido), suelta la
// lectura del alcance anterior y `danil:channels-changed` solo marca `messaging`.
//
// Monta el `ConexionesMenu` real en JSDOM con el transporte web de verdad: las
// llamadas HTTP salen por `fetch` (espía) y las del motor por `setMachineRoute`
// (espía). Nada de mocks del store: si el componente pide, la prueba lo ve.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/connections-menu-fixture.tsx");
const EDGE = "https://edge.test";
const TICK = () => new Promise((resolve) => setTimeout(resolve, 30));
const RESOURCES = ["providers", "channels", "custom", "list_known_mcp", "list_mcp_servers"];

const CTX_A = { contextId: "ctx-a", orgId: "org-a", workspaceId: "101" };
const CTX_B = { contextId: "ctx-b", orgId: "org-b", workspaceId: "202" };
const CTX_C = { contextId: "ctx-c", orgId: "org-c", workspaceId: "303" };

let mod;
let buildDir;
let dom;

test.before(async () => {
  buildDir = await mkdtemp(join(tmpdir(), "danil-connections-menu-"));
  dom = new JSDOM('<main id="root"></main>', { url: "https://app.test/" });
  const keys = [
    "window", "document", "navigator", "localStorage", "HTMLElement", "Element", "HTMLHeadElement",
    "SVGElement", "DocumentFragment", "Node", "MutationObserver", "Event", "MouseEvent", "KeyboardEvent",
    "PointerEvent", "FocusEvent", "CustomEvent", "getComputedStyle", "requestAnimationFrame",
    "cancelAnimationFrame", "ResizeObserver", "location",
  ];
  for (const key of keys) {
    const value =
      key === "window"
        ? dom.window
        : key === "ResizeObserver"
          ? class { observe() {} unobserve() {} disconnect() {} }
          : key === "PointerEvent"
            ? dom.window.MouseEvent
            : key === "requestAnimationFrame"
              ? (cb) => setTimeout(() => cb(Date.now()), 0)
              : key === "cancelAnimationFrame"
                ? (id) => clearTimeout(id)
                : dom.window[key];
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  await build({
    configFile: false,
    logLevel: "silent",
    plugins: [solid()],
    resolve: { conditions: ["browser"] },
    define: { __DANIL_WEB_API__: JSON.stringify({ origin: EDGE, timeoutMs: 5_000 }) },
    build: {
      outDir: buildDir,
      target: "esnext",
      minify: false,
      lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  mod = await import(pathToFileURL(join(buildDir, "fixture.mjs")).href);
});

test.after(async () => {
  dom?.window.close();
  if (buildDir) await rm(buildDir, { recursive: true, force: true });
});

/**
 * Una ventana nueva por escenario: reloj controlado, `fetch` y motor espías.
 * `hold(resource)` retiene la respuesta de un recurso hasta `release()`.
 */
function harness(t, initialCtx = CTX_A) {
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;

  const calls = [];
  const held = new Map();
  const holding = new Set();
  const failing = new Map();
  let session = initialCtx.contextId;

  const answer = (resource, body) =>
    holding.has(resource)
      ? new Promise((resolve, reject) => {
          const queue = held.get(resource) ?? [];
          queue.push(() => {
            try {
              resolve(body());
            } catch (error) {
              reject(error);
            }
          });
          held.set(resource, queue);
        })
      : Promise.resolve(body());

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    const resource =
      url.pathname === "/v1/credentials/providers" ? "providers"
      : url.pathname === "/v1/messaging/channels" ? "channels"
      : url.pathname === "/v1/connectors/custom" ? "custom"
      : `unexpected:${url.pathname}`;
    const call = { resource, session: headers.get("X-Danil-Session"), workspace: headers.get("X-Danil-Workspace"), signal: init.signal };
    calls.push(call);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
    const tag = call.session ?? "none";
    return answer(resource, () => {
      if (init.signal?.aborted) throw new DOMException("aborted", "AbortError");
      if (failing.has(resource)) return new Response(JSON.stringify({ code: "forbidden" }), { status: failing.get(resource), headers: { "content-type": "application/json" } });
      if (resource === "providers") return json({ items: [] });
      if (resource === "channels") return json({ data: [{ id: `ch-${tag}`, channel_type: "whatsapp", name: `WA ${tag}` }] });
      if (resource === "custom") return json({ data: [{ id: `api-${tag}`, slug: `api-${tag}`, name: `API ${tag}` }] });
      return new Response(null, { status: 404 });
    });
  };

  mod.setupWebWindow({
    edgeOrigin: EDGE,
    session: () => session,
    route: (command) => {
      calls.push({ resource: command });
      return answer(command, () => []);
    },
  });

  const [ctx, setCtx] = mod.createSignal(initialCtx);
  const root = document.getElementById("root");
  const dispose = mod.mountConnectionsMenu(root, ctx);

  t.after(() => {
    dispose();
    document.body.innerHTML = '<main id="root"></main>';
    globalThis.fetch = realFetch;
    Date.now = realNow;
  });

  const trigger = () => document.querySelector("[data-mcp-trigger]");
  const panel = () => document.querySelector('[role="menu"]');
  return {
    calls,
    count: (resource) => calls.filter((c) => c.resource === resource).length,
    counts: () => Object.fromEntries(RESOURCES.map((r) => [r, calls.filter((c) => c.resource === r).length])),
    unexpected: () => calls.filter((c) => c.resource.startsWith("unexpected:")),
    advance: (ms) => { offset += ms; },
    setCtx: (next) => { session = next.contextId; setCtx(next); },
    /** Solo el grupo activo de la ventana: el menú conserva su propio contexto. */
    setGlobalSession: (next) => { session = next; },
    fail: (resource, status) => failing.set(resource, status),
    panel,
    async open() {
      assert.equal(panel(), null, "the menu starts closed");
      trigger().dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
      trigger().click();
      await TICK();
      assert.ok(panel(), "the menu opened");
    },
    async close() {
      trigger().click();
      await TICK();
      assert.equal(panel(), null, "the menu closed");
    },
    hold: (resource) => holding.add(resource),
    release(resource) {
      holding.delete(resource);
      for (const resolve of held.get(resource) ?? []) resolve();
      held.delete(resource);
    },
  };
}

const ZERO = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
const ONE = Object.fromEntries(RESOURCES.map((r) => [r, 1]));

test("CM-1: mounted and closed for 30 s, the menu makes no HTTP or engine call", async (t) => {
  const h = harness(t);
  await TICK();
  h.advance(30_000);
  await TICK();
  assert.deepEqual(h.counts(), ZERO);
  assert.deepEqual(h.unexpected(), []);
  assert.ok(document.querySelector("[data-mcp-trigger]"), "the closed trigger is painted");
});

test("CM-2: three context changes (and a same-value re-emission) with the menu closed stay at zero", async (t) => {
  const h = harness(t);
  await TICK();
  h.setCtx(CTX_B);
  await TICK();
  h.setCtx({ ...CTX_B });
  await TICK();
  h.setCtx(CTX_C);
  await TICK();
  h.setCtx(CTX_A);
  await TICK();
  assert.deepEqual(h.counts(), ZERO);
});

test("CM-3: opening the menu asks exactly once per resource, with the active context", async (t) => {
  const h = harness(t);
  await TICK();
  await h.open();
  await TICK();
  assert.deepEqual(h.counts(), ONE);
  assert.deepEqual(h.unexpected(), []);
  for (const call of h.calls.filter((c) => ["providers", "channels", "custom"].includes(c.resource))) {
    assert.equal(call.session, CTX_A.contextId, `${call.resource} carries the active session`);
  }
  for (const call of h.calls.filter((c) => ["channels", "custom"].includes(c.resource))) {
    assert.equal(call.workspace, CTX_A.workspaceId, `${call.resource} carries the active workspace`);
  }
  assert.ok(h.panel().querySelector('[data-menu-channel="whatsapp"]')?.textContent.includes("WA ctx-a"));
});

test("CM-4: reopening within the TTL asks nothing more; past the TTL, once more per resource", async (t) => {
  const h = harness(t);
  await TICK();
  await h.open();
  await TICK();
  await h.close();
  h.advance(5_000);
  await h.open();
  await TICK();
  assert.deepEqual(h.counts(), ONE, "within 5 s the cache answers");
  await h.close();
  h.advance(mod.CONNECTIONS_TTL_MS - 5_000 + 1);
  await h.open();
  await TICK();
  assert.deepEqual(h.counts(), Object.fromEntries(RESOURCES.map((r) => [r, 2])), "past 30 s every resource is read once more");
});

test("CM-5: a context change while a read is in flight aborts the old one and paints only the new context", async (t) => {
  const h = harness(t);
  await TICK();
  h.hold("channels");
  h.hold("custom");
  await h.open();
  await TICK();
  const first = h.calls.filter((c) => c.resource === "channels" || c.resource === "custom");
  assert.equal(first.length, 2, "A was requested");
  assert.ok(first.every((c) => c.session === CTX_A.contextId));

  h.setCtx(CTX_B);
  await TICK();
  assert.ok(first.every((c) => c.signal?.aborted), "the messaging reads for A are aborted");
  h.release("channels");
  h.release("custom");
  await TICK();

  const second = h.calls.filter((c) => (c.resource === "channels" || c.resource === "custom") && c.session === CTX_B.contextId);
  assert.equal(second.length, 2, "B was requested once per messaging resource");
  const row = h.panel().querySelector('[data-menu-channel="whatsapp"]');
  assert.ok(row?.textContent.includes("WA ctx-b"), "B is painted");
  assert.ok(!h.panel().textContent.includes("ctx-a"), "nothing from A is painted");
});

test("CM-6: danil:channels-changed with the menu closed asks nothing; opening re-reads only messaging", async (t) => {
  const h = harness(t);
  await TICK();
  await h.open();
  await TICK();
  await h.close();
  assert.deepEqual(h.counts(), ONE);

  window.dispatchEvent(new CustomEvent(mod.CHANNELS_CHANGED_EVENT));
  await TICK();
  assert.deepEqual(h.counts(), ONE, "closed: +0");

  await h.open();
  await TICK();
  assert.deepEqual(h.counts(), { ...ONE, channels: 2, custom: 2 }, "open: +1 only for messaging");
});

/** El store con dependencias inyectadas: sin DOM de por medio, solo su contrato. */
function pureStore({ nativeWindow = false, fail = new Set() } = {}) {
  let now = 1_000;
  const calls = [];
  const pending = [];
  const read = (part) => (options) => {
    calls.push({ part, options });
    return new Promise((resolve, reject) => pending.push(() => (fail.has(part) ? reject(new Error(`${part} down`)) : resolve(part === "messaging" ? { channels: [], httpConnectors: [] } : part === "providers" ? { kind: "ok", value: [] } : []))));
  };
  const store = mod.createConnectionsStore({
    readProviders: read("providers"),
    readMessaging: read("messaging"),
    listKnownMcp: read("known"),
    listMcpServers: read("servers"),
    nativeWindow: () => nativeWindow,
    now: () => now,
  });
  const flush = async () => {
    while (pending.length) pending.shift()();
    await TICK();
  };
  return { store, calls, flush, advance: (ms) => { now += ms; } };
}

test("store: on the web an unresolved scope reads nothing and writes nothing under '|'", async () => {
  const { store, calls } = pureStore();
  await store.ensure({ contextId: null, workspaceId: null });
  await store.ensure({ contextId: null, workspaceId: "101" });
  assert.equal(calls.length, 0);
  assert.equal(store.keyOf({ contextId: null, workspaceId: null }), null);
  assert.equal(store.peek({ contextId: null, workspaceId: null }, "providers").status, "idle");
});

test("store: on Desk the empty scope is the local engine and is read", async () => {
  const { store, calls, flush } = pureStore({ nativeWindow: true });
  const done = store.ensure({ contextId: null, workspaceId: null }, ["known"]);
  await flush();
  await done;
  assert.equal(calls.length, 1);
  assert.equal(store.keyOf({ contextId: null, workspaceId: null }), "|");
  assert.equal(store.peek({ contextId: null, workspaceId: null }, "known").status, "ready");
});

test("store: single-flight per key, explicit states, errors are kept and stale-while-revalidate", async () => {
  const fail = new Set();
  const { store, calls, flush, advance } = pureStore({ fail });
  const scope = { contextId: "ctx-a", workspaceId: "101" };
  const a = store.ensure(scope, ["providers"]);
  const b = store.ensure(scope, ["providers"]);
  assert.equal(calls.length, 1, "the second ensure joins the flight");
  assert.equal(store.peek(scope, "providers").status, "loading");
  await flush();
  await Promise.all([a, b]);
  assert.equal(store.peek(scope, "providers").status, "ready");

  advance(mod.CONNECTIONS_TTL_MS);
  assert.equal(store.peek(scope, "providers").status, "stale", "past the TTL the value is stale, still readable");
  fail.add("providers");
  const c = store.ensure(scope, ["providers"]);
  assert.equal(store.peek(scope, "providers").status, "stale", "revalidating keeps the old value");
  assert.ok(store.peek(scope, "providers").pending);
  await flush();
  await c;
  const failed = store.peek(scope, "providers");
  assert.equal(failed.status, "error", "a failure is not swallowed");
  assert.match(String(failed.error), /providers down/);
  assert.deepEqual(failed.value, { kind: "ok", value: [] }, "the last good value is kept");

  store.invalidate(["messaging"]);
  assert.equal(store.peek(scope, "providers").status, "error", "invalidating another part leaves this one alone");
});

test("CM-7: the menu's own context wins over the window's active group while switching fast", async (t) => {
  const h = harness(t);
  await TICK();
  h.setGlobalSession(CTX_B.contextId);
  await h.open();
  await TICK();
  const messaging = h.calls.filter((c) => c.resource === "channels" || c.resource === "custom");
  assert.equal(messaging.length, 2);
  for (const call of messaging) assert.equal(call.session, CTX_A.contextId, `${call.resource} carries the menu's context, not the window's`);
  assert.ok(h.panel().querySelector('[data-menu-channel="whatsapp"]')?.textContent.includes("WA ctx-a"));
});

test("CM-8: a 403 on channels is an error, not an empty list: no false «Conectar», and the store says error", async (t) => {
  const h = harness(t);
  await TICK();
  h.fail("channels", 403);
  await h.open();
  await TICK();
  const entry = mod.connectionsStore().peek({ contextId: CTX_A.contextId, workspaceId: CTX_A.workspaceId }, "messaging");
  assert.equal(entry.status, "error");
  assert.equal(entry.value, null);
  for (const row of h.panel().querySelectorAll("[data-menu-channel], [data-menu-http-apis]")) {
    assert.equal(row.getAttribute("data-state"), "unknown");
    assert.equal(row.querySelector(".text-caption"), null, "no call to connect is painted");
  }
});
