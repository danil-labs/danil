import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate as immediate } from "node:timers/promises";
import test from "node:test";
import { boot } from "../helpers/jsdom-app.mjs";
import { relay } from "../helpers/fake-relay.mjs";
import { withSessions } from "../helpers/web-sessions-edge.mjs";

/**
 * La ventana web en reposo: lo que pide al arrancar y mientras nadie la toca. El borde simulado
 * es el de varias sesiones (`identity/sessions` + `X-Danil-Session`). Una ruta que el borde no
 * conoce contesta 404 y se anota en `unexpected`, fuera del `fetch`: si la prueba lanzara ahí
 * dentro, un `Promise.allSettled` de la app se tragaría el fallo.
 */
const origin = new URL(process.env.DANIL_WEB_API_ORIGIN).origin;
const baseline = JSON.parse(readFileSync(new URL("./web-network-budget-baseline.json", import.meta.url), "utf8"));
const INJECT = process.env.DANIL_NETWORK_BUDGET_INJECT === "1";
const realNow = Date.now.bind(Date);
const increment = (counts, name) => { counts[name] = (counts[name] ?? 0) + 1; };
const CONNECTIONS = ["GET /v1/credentials/providers", "GET /v1/messaging/channels", "GET /v1/connectors/custom"];
/** Respaldo cada 5 min para sesiones y catálogo mientras la pestaña está visible (`SESSION_BACKUP_POLL_MS` de window-session). */
const SESSIONS_POLL_MS = 5 * 60_000;
const polls = (ms) => Math.floor(ms / SESSIONS_POLL_MS);

function exceeded(actual, limit, prefix = "") {
  return Object.entries(actual).flatMap(([key, value]) => {
    const name = `${prefix}${key}`;
    return typeof value === "object"
      ? exceeded(value, limit?.[key], `${name}.`)
      : value > (limit?.[key] ?? 0) ? [`${name}: ${value} > ${limit?.[key] ?? 0}`] : [];
  });
}

const orgIds = (n) => Array.from({ length: n }, (_, i) => `org_${String.fromCharCode(65 + i)}`);

/** Las respuestas del plano de control para `n` organizaciones; lo desconocido va a `unexpected`. */
function controlPlane(n, unexpected) {
  const orgs = orgIds(n);
  const json = (body, status = 200) => Response.json(body, { status });
  return async (input, init = {}) => {
    const url = new URL(String(input));
    const context = new Headers(init.headers).get("X-Danil-Session");
    const org = context?.startsWith("ctx_") ? context.slice(4) : orgs[0];
    switch (url.pathname) {
      case "/v1/capabilities":
        return json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces", "identity.organizations"].map((name) => ({ name, version: 1, status: "available" })) });
      case "/v1/identity/me":
        return json({ id: "user_A", name: "Operator", workspace: "11", welcome_seen_at: "2026-11-01T00:00:00Z", organizations: orgs.map((id, i) => ({ id, name: `Org ${id}`, plan: "team", role: "owner", type: i === 0 ? "personal" : "organization" })) });
      case "/v1/identity/csrf":
        return json({ csrf_token: "bound" });
      case "/v1/identity/organizations":
        return json({ items: orgs.map((id) => ({ id, name: `Org ${id}`, plan: "team", role: "owner" })), next_cursor: null, active_organization_id: orgs[0] });
      case "/v1/workspaces":
        return json({ items: orgs.map((id, i) => ({ id: String(11 + i), org: id, name: `W${11 + i}`, role: "owner" })), next_cursor: null });
      case "/v1/machines":
        return json({ items: [{ machine_id: "m1", name: "Danil", state: "running", connection: "connected" }], next_cursor: null });
      case "/v1/billing/organization":
        return json({ organization_id: org, plan_key: "team", state: "active", edition: null, payer: { is_you: true } });
      case "/v1/credits/balance":
        return json({ organization_id: org, available: { currency: "MXN", amount_micro: "0" } });
      case "/v1/credentials/providers":
        return json({ items: [] });
      case "/v1/messaging/channels":
      case "/v1/connectors/custom":
        return json({ data: [] });
    }
    // `withSessions` sintetiza estas dos si el plano no las trae.
    if (url.pathname === "/v1/identity/sessions/catalog" || url.pathname === "/v1/workspaces/preferences") return new Response(null, { status: 404 });
    if (/^\/v1\/workspaces\/[^/]+\/projects$/.test(url.pathname)) return json({ projects: [], version: 1 });
    if (/^\/v1\/workspaces\/[^/]+\/agents\/files$/.test(url.pathname)) return json({ commit: null, files: [] });
    if (url.pathname === "/v1/agents/definitions") return json({ data: [] });
    if (url.pathname === "/v1/extensions/resolved") return json({ items: [] });
    if (/^\/v1\/machines\/[^/]+\/tickets$/.test(url.pathname)) {
      return json({ ticket: "one-use", url: "wss://connect.danil.ai/v1/machines/m1/session",
        expires_at: new Date(Date.now() + 30_000).toISOString(),
        session_expires_at: new Date(Date.now() + 60_000).toISOString(), protocol: "danil.machine-session.v1" }, 201);
    }
    unexpected.push(`${init.method ?? "GET"} ${url.pathname}`);
    return new Response(null, { status: 404 });
  };
}

/**
 * Una ventana web nueva con reloj simulado. Cuenta lo que la app envía (HTTP por ruta y por
 * contexto, RPC por comando, sockets y bytes) y deja avanzar el tiempo de 100 ms en 100 ms.
 */
async function windowAt(t, name, { orgs = 1 } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: new Date("2026-11-13T18:00:00Z") });
  const counts = { http: {}, rpc: {}, sockets: 0, httpRequestPayloadBytes: 0, httpResponsePayloadBytes: 0, wsSentPayloadBytes: 0, wsReceivedPayloadBytes: 0 };
  const byContext = {};
  const unexpected = [];
  const milestones = {};
  const snapshot = () => structuredClone(counts);
  const fake = relay();
  let browser;
  let observer;
  t.after(() => {
    observer?.disconnect();
    browser?.dispatchEvent(new browser.Event("pagehide"));
    browser?.close();
    t.mock.timers.reset();
  });
  class Socket extends fake.Socket {
    constructor(...args) {
      super(...args);
      counts.sockets += 1;
      for (const event of ["onopen", "onmessage"]) {
        let listener;
        Object.defineProperty(this, event, {
          configurable: true,
          get: () => listener,
          set: (next) => { listener = (message) => {
            if (event === "onopen") milestones.connected ??= snapshot();
            if (event === "onmessage") {
              counts.wsReceivedPayloadBytes += Buffer.byteLength(message.data);
              const reply = JSON.parse(message.data);
              if (reply.type === "result" && !reply.error) milestones.result ??= snapshot();
            }
            return next?.(message);
          }; },
        });
      }
    }
    send(data) {
      const message = JSON.parse(data);
      counts.wsSentPayloadBytes += Buffer.byteLength(data);
      if (message.type === "call") increment(counts.rpc, message.command);
      return super.send(data);
    }
  }
  const edge = withSessions(controlPlane(orgs, unexpected));
  const request = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.origin !== origin || init.credentials !== "include" || new Headers(init.headers).has("authorization")) {
      unexpected.push(`foreign ${url.origin}${url.pathname} credentials=${init.credentials}`);
      return new Response(null, { status: 400 });
    }
    const key = `${init.method ?? "GET"} ${url.pathname}`;
    increment(counts.http, key);
    increment((byContext[key] ??= {}), new Headers(init.headers).get("X-Danil-Session") ?? "none");
    counts.httpRequestPayloadBytes += Buffer.byteLength(init.body ?? "");
    const response = await edge(input, init);
    // Leer `byteLength` antes de sumar: `+= await` evalúa el lado izquierdo antes de suspender y
    // pierde bytes cuando salen varios `fetch` en paralelo.
    const responseBytes = (await response.clone().arrayBuffer()).byteLength;
    counts.httpResponsePayloadBytes += responseBytes;
    return response;
  };
  request.__jsdomApp = true;
  request.__sessions = true;
  globalThis.fetch = request;
  const mounting = boot("listo", name, {}, undefined, {}, { web: true, beforeImport(w) {
    browser = w;
    w.WebSocket = Socket;
    globalThis.WebSocket = Socket;
    observer = new w.MutationObserver(() => {
      if (w.document.querySelector("[data-sidebar-header]")) milestones.paint ??= snapshot();
    });
    observer.observe(w.document, { childList: true, subtree: true });
  } });
  async function drain() {
    t.mock.timers.tick(0);
    for (let i = 0; i < 8; i++) await immediate();
  }
  async function until(read, what) {
    const deadline = realNow() + 20_000;
    while (!read()) {
      assert.ok(realNow() < deadline, `Web startup did not reach ${what}; unexpected: ${JSON.stringify(unexpected)}; seen: ${JSON.stringify({ milestones: Object.keys(milestones), sockets: counts.sockets, foot: browser?.document.querySelector("[data-danil-foot]")?.getAttribute("data-danil-foot") ?? null, http: counts.http, rpc: counts.rpc })}`);
      await drain();
    }
  }
  async function idle(ms) {
    for (let elapsed = 0; elapsed < ms; elapsed += 100) {
      t.mock.timers.tick(100);
      await drain();
    }
  }
  await until(() => (counts.http["GET /v1/workspaces"] ?? 0) >= 1 || (counts.http["GET /v1/identity/sessions/catalog"] ?? 0) >= 1, "its first workspace read");
  await drain();
  t.mock.timers.tick(1000);
  await until(() => milestones.paint && milestones.connected && milestones.result && browser.document.querySelector("[data-danil-foot]"), "a painted rail with its footer and a first engine result");
  // El arranque termina cuando la ventana se asienta: 2 s simulados sin HTTP ni RPC (tope 15 s).
  const activity = () => Object.values(counts.http).concat(Object.values(counts.rpc)).reduce((a, b) => a + b, 0);
  for (let quiet = 0, last = activity(), waited = 0; quiet < 2_000 && waited < 15_000; waited += 100) {
    t.mock.timers.tick(100);
    await drain();
    const now = activity();
    quiet = now === last ? quiet + 100 : 0;
    last = now;
  }
  const app = await mounting;
  /** Resta `before` de `after`, grupo por grupo. */
  const since = (before, after = snapshot()) => {
    const out = structuredClone(after);
    for (const group of ["http", "rpc"]) for (const key of Object.keys(out[group])) out[group][key] -= before[group][key] ?? 0;
    for (const key of ["sockets", "httpRequestPayloadBytes", "httpResponsePayloadBytes", "wsSentPayloadBytes", "wsReceivedPayloadBytes"]) out[key] -= before[key];
    return out;
  };
  const sum = (group) => Object.values(group).reduce((a, b) => a + b, 0);
  return { app, doc: browser.document, w: browser, fake, counts, byContext, unexpected, milestones, snapshot, since, sum, idle, drain, request };
}

test("W1a shares control-plane startup reads and preserves the network budget", async (t) => {
  const win = await windowAt(t, "network-budget");
  assert.deepEqual(win.app.failures, []);
  assert.ok(win.milestones.connected, "Socket upgrade is distinct from the first engine result");
  const startup = win.snapshot();
  for (const path of ["/v1/identity/sessions", "/v1/capabilities"]) assert.equal(startup.http[`GET ${path}`], 1, path);
  await win.idle(60_000);
  if (INJECT) await win.request(`${origin}/v1/capabilities`, { credentials: "include" });
  const idle = win.since(startup);
  for (const path of ["/v1/capabilities", "/v1/workspaces", "/v1/identity/me"]) assert.equal(idle.http[`GET ${path}`] ?? 0, 0, path);
  assert.ok((idle.http["GET /v1/identity/sessions"] ?? 0) <= polls(60_000), `sessions in 60 s: ${idle.http["GET /v1/identity/sessions"]}`);
  assert.deepEqual(win.app.failures, []);
  assert.deepEqual(win.unexpected, []);
  t.diagnostic(JSON.stringify({ startup, idle, milestones: win.milestones }));
  assert.deepEqual(exceeded(startup, baseline.startup), []);
  assert.deepEqual(exceeded(idle, baseline.idle), []);
});

test("NB-1: one organization, visible for 90 s: the connections menu is mounted and reads nothing; the plan at most once", async (t) => {
  const win = await windowAt(t, "network-budget-nb1");
  assert.ok(win.doc.querySelector("[data-mcp-trigger]"), "<ConexionesMenu> is mounted in the rail");
  await win.idle(90_000);
  if (INJECT) {
    await win.request(`${origin}/v1/messaging/channels`, { credentials: "include" });
    await win.request(`${origin}/v1/not-in-the-edge`, { credentials: "include" });
  }
  const total = win.snapshot();
  for (const route of CONNECTIONS) assert.equal(total.http[route] ?? 0, 0, `${route} while the menu is closed`);
  assert.ok((total.http["GET /v1/billing/organization"] ?? 0) <= 1, `GET /v1/billing/organization: ${total.http["GET /v1/billing/organization"]}`);
  assert.deepEqual(win.unexpected, []);
  assert.deepEqual(win.app.failures, []);
  t.diagnostic(JSON.stringify({ total, byContext: win.byContext }));
});

test("NB-2: three organizations, visible for 90 s: no connections read and the plan at most once per context", async (t) => {
  const win = await windowAt(t, "network-budget-nb2", { orgs: 3 });
  assert.ok(win.doc.querySelector("[data-mcp-trigger]"), "<ConexionesMenu> is mounted in the rail");
  await win.idle(90_000);
  const total = win.snapshot();
  for (const route of CONNECTIONS) assert.equal(total.http[route] ?? 0, 0, `${route} while the menu is closed`);
  for (const [context, n] of Object.entries(win.byContext["GET /v1/billing/organization"] ?? {})) assert.ok(n <= 1, `GET /v1/billing/organization for ${context}: ${n}`);
  assert.equal(total.http["GET /v1/capabilities"], 1, "capabilities are read once for the three organizations");
  assert.ok(total.http["GET /v1/identity/sessions"] <= 1 + polls(90_000), `one session set for the three organizations, backup-polled every 5 min: ${total.http["GET /v1/identity/sessions"]}`);
  assert.deepEqual(win.unexpected, []);
  assert.deepEqual(win.app.failures, []);
  t.diagnostic(JSON.stringify({ total, byContext: win.byContext }));
});

/** Lo único que una pestaña oculta manda: mantener viva la sesión del relay antes de `session_expires_at`. */
const RELAY_UPKEEP = /^POST \/v1\/machines\/[^/]+\/tickets$/;

test("NB-3: a hidden tab makes no control-plane HTTP or engine call for 90 s", async (t) => {
  const win = await windowAt(t, "network-budget-nb3");
  await win.idle(5_000);
  Object.defineProperty(win.doc, "visibilityState", { configurable: true, get: () => "hidden" });
  Object.defineProperty(win.doc, "hidden", { configurable: true, get: () => true });
  win.doc.dispatchEvent(new win.w.Event("visibilitychange"));
  await win.drain();
  const hidden = win.snapshot();
  await win.idle(90_000);
  const whileHidden = win.since(hidden);
  const polled = Object.fromEntries(Object.entries(whileHidden.http).filter(([k, n]) => n > 0 && !RELAY_UPKEEP.test(k)));
  assert.deepEqual(polled, {}, `HTTP while hidden: ${JSON.stringify(whileHidden.http)}`);
  const upkeep = Object.entries(whileHidden.http).filter(([k]) => RELAY_UPKEEP.test(k)).reduce((a, [, n]) => a + n, 0);
  assert.ok(upkeep <= 2, `relay ticket renewals while hidden (60 s sessions in this fixture): ${upkeep}`);
  // Deuda medida: el motor aún relee tras eventos del relay con la pestaña oculta. Trinquete: solo baja.
  assert.deepEqual(exceeded(whileHidden.rpc, baseline.hidden.rpc), [], `RPC while hidden: ${JSON.stringify(whileHidden.rpc)}`);
  assert.deepEqual(win.unexpected, []);
  assert.deepEqual(win.app.failures, []);
});

test("NB-4: the relay drops at 30 s: one reconnection, no control-plane rereads and no connections read", async (t) => {
  const win = await windowAt(t, "network-budget-nb4");
  await win.idle(30_000);
  const before = win.snapshot();
  win.fake.drop(1006, "relay restart");
  await win.idle(60_000);
  const after = win.since(before);
  assert.ok(win.fake.sockets.some((s) => s.readyState === 1), "the session reconnects");
  assert.ok(after.sockets >= 1 && after.sockets <= 2, `sockets after the drop: ${after.sockets}`);
  assert.ok((after.http["POST /v1/machines/m1/tickets"] ?? 0) <= 2, `tickets after the drop: ${after.http["POST /v1/machines/m1/tickets"]}`);
  for (const path of ["/v1/capabilities", "/v1/workspaces", "/v1/identity/me"]) assert.equal(after.http[`GET ${path}`] ?? 0, 0, `${path} after the drop`);
  assert.ok((after.http["GET /v1/identity/sessions"] ?? 0) <= polls(60_000), `the drop adds no session reads beyond the 5 min backup poll: ${after.http["GET /v1/identity/sessions"]}`);
  for (const route of CONNECTIONS) assert.equal(win.counts.http[route] ?? 0, 0, route);
  assert.deepEqual(win.unexpected, []);
  assert.deepEqual(win.app.failures, []);
  t.diagnostic(JSON.stringify({ after }));
});
