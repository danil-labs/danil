#!/usr/bin/env node
// Gate de peticiones (plan front-move 3.2 y danil-workspace docs/plans/2026-12-05-front-estado-y-arranque.md): una carga
// real pide cada ruta del borde **una sola vez por carga de página, sin importar el contexto**.
// Sirve la build web de apps/desktop (`dist-web`, con la base con que se compiló) con el borde simulado de
// scripts/verify-parity/edge-fixtures.mjs: una persona con tres organizaciones (tres contextos `X-Danil-Session`),
// la activa es Danil (la última activa, `default_context` del conjunto) y hay máquinas en las tres. Abre la página con sesión,
// espera a que quede quieta, simula una vuelta a la pestaña (oculta → visible y `focus`) y sigue mirando hasta
// `REQUESTS_WATCH_MS` (20 s por omisión) para que se vean las lecturas tardías y las del regreso.
// Falla si alguna petición (o relé) lleva el contexto, la organización, un workspace o una máquina de otra organización
// (ADR danil-workspace 2026-12-06: una organización activa = un contexto; las demás no se cargan).
// Cuenta los GET por ruta normalizada (cada id es `{id}`, sin query): la misma ruta en dos organizaciones son dos
// lecturas y fallan, porque de las organizaciones que no se están viendo no se lee nada al arrancar.
// Imprime `ruta=N` de cada ruta y sale 1 si alguna pasa de 1 y no está en `ALLOWED` (con su razón). Sin Playwright
// sale 3 (SKIPPED de `pnpm verify`): `npm ci` en scripts/verify-parity.
// Sin build la compila con base `/`; REQUESTS_BUILD=1 recompila siempre:
//   DANIL_WEB_API_ORIGIN=https://edge.danil.ai TERMINUS_WEB_BASE=/ pnpm -C apps/desktop web:build
// Después del arranque (que no cambia), abre una tarea de una organización no activa (Acme) como lo hace el
// compositor: un comando a su máquina con las cabeceras de la tarea (`x-danil-context`, `x-terminus-machine`,
// `x-terminus-workspace`). Debe hacer exactamente una lectura de `/v1/machines` con el contexto de Acme y un ticket
// de su máquina, nada con la organización personal, y nunca `POST /v1/identity/organizations/select` (diseño
// danil-workspace «la máquina de una tarea se resuelve por la tarea»).
// REQUESTS_VERBOSE=1 lista todas las peticiones al borde y el detalle por contexto. REQUESTS_LATENCY_MS (800 por
// omisión, como `/v1/identity/me` en producción) retrasa cada respuesta del borde: con un borde instantáneo las
// lecturas que se solapan en producción no se solapan y una fuga por ventana de tiempo no se ve.
import http from "node:http";
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { extname, join, relative, sep } from "node:path";

const SKIPPED = 3;
const LATENCY_MS = Number(process.env.REQUESTS_LATENCY_MS ?? 800);
const ROOT = join(import.meta.dirname, "..", "..");
const PARITY = join(ROOT, "scripts/verify-parity");
const DIST = join(ROOT, "apps/desktop/dist-web");
let chromium;
try { ({ chromium } = createRequire(join(PARITY, "package.json"))("playwright")); }
catch { console.log("falta Playwright: npm ci en scripts/verify-parity"); process.exit(SKIPPED); }
const { ACTIVE, CONTEXT_ORG, attachFixtures, handleEdgeRoute, mockData } = await import(join(PARITY, "edge-fixtures.mjs"));

/**
 * ADR danil-workspace 2026-12-06 (una organización activa = un contexto): ninguna petición lleva el contexto, el id
 * de organización, ni el id de un workspace o máquina de una organización que no es la activa.
 */
const FOREIGN = new Set([
  ...Object.entries(CONTEXT_ORG).filter(([, org]) => org !== ACTIVE.org).flatMap(([context, org]) => [context, org]),
  ...mockData.workspaces.filter((w) => w.org !== ACTIVE.org).flatMap((w) => [w.id, `ws_${w.id}`]),
  ...mockData.machines.filter((m) => m.organization_id !== ACTIVE.org).map((m) => m.machine_id),
]);
/** Lo de otra organización que lleva una petición: encabezado de contexto, tramos de la ruta, query o cuerpo. */
function foreignIn(url, context, body) {
  const found = [];
  if (context && FOREIGN.has(context)) found.push(`X-Danil-Session ${context}`);
  for (const part of url.pathname.split("/")) if (FOREIGN.has(part)) found.push(`ruta ${part}`);
  for (const [, value] of url.searchParams) for (const part of value.split(/[/,]/)) if (FOREIGN.has(part)) found.push(`query ${part}`);
  for (const token of (body ?? "").match(/[A-Za-z0-9_]+/g) ?? []) if (!/^\d+$/.test(token) && FOREIGN.has(token)) found.push(`cuerpo ${token}`);
  return found;
}
const leaks = [];

/** La tarea de otra organización que se abre tras el arranque: Acme, su VM y su workspace. */
const TASK = { context: "ctx_acme", org: "org_acme", machine: "mach_acme_vm", workspace: "ws_5" };
/** `boot` hasta que el arranque termina; después, lo que pide abrir la tarea de `TASK`. */
let phase = "boot";
const taskRequests = [];
const taskSockets = [];

const WATCH_MS = Number(process.env.REQUESTS_WATCH_MS ?? 20_000);

/**
 * Las rutas que pueden pedirse más de una vez en una carga, con su razón. Vacío: al arrancar, nada se lee dos veces.
 * Una entrada nueva necesita una razón que aguante revisión (p. ej. un sondeo cuyo periodo cae dentro de la ventana).
 * @type {Record<string, string>}
 */
const ALLOWED = {};

/**
 * Una relectura después de una escritura que cambia ese recurso no es una fuga: es la invalidación de la escritura.
 * Solo cuenta si la escritura (2xx) llegó entre la lectura anterior de esa ruta en ese contexto y esta.
 * - `/v1/machines`: encender una máquina apagada (`POST /v1/machines/{id}/tickets` con `wake: true`) cambia su
 *   estado; la ventana relee la lista de esa organización (`resolveWebWake` → `onRefresh`).
 */
const AFTER_WRITE = {
  "/v1/machines": (method, pathname, body) => method === "POST" && /^\/v1\/machines\/[^/]+\/tickets$/.test(pathname) && body?.wake === true,
};
/** contexto → ruta → instante de la última escritura que la invalida; ruta [contexto] → instante de la última lectura. */
const writes = new Map();
const lastRead = new Map();
let excused = 0;

/** Un tramo que es un id (numérico, `ws_…`, `mach_…`, `org_…`, `ctx_…`, uuid) se cuenta como `{id}`. */
const ID = /^(?:\d+|(?:ws|mach|org|ctx|tkt|fam|user|acc|p|t)_[A-Za-z0-9_-]+|[0-9a-f]{8}-[0-9a-f-]{27,})$/i;
const normalize = (pathname) => pathname.split("/").map((part) => (ID.test(part) ? "{id}" : part)).join("/");

// La base sale del index compilado (`/` en web:build de despliegue, `/terminus/` por omisión).
const indexOf = () => [join(DIST, "index.html"), ...["terminus"].map((b) => join(DIST, b, "index.html"))].find(existsSync);
if (process.env.REQUESTS_BUILD || !indexOf()) {
  execSync("pnpm -C apps/desktop web:build", { cwd: ROOT, stdio: "inherit", env: { ...process.env, DANIL_WEB_API_ORIGIN: "https://edge.danil.ai", TERMINUS_WEB_BASE: "/" } });
}
const index = indexOf();
const webBase = /(?:src|href)="(\/(?:[^"/]+\/)*)assets\//.exec(readFileSync(index, "utf8"))?.[1] ?? "/";
const served = join(DIST, webBase);

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".wasm": "application/wasm" };
/** Los archivos servibles, por URL: se listan una vez y la petición solo elige entre ellos. */
const files = new Map();
const listar = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listar(full);
    else files.set(`/${relative(DIST, full).split(sep).join("/")}`, full);
  }
};
listar(DIST);
const fallback = join(served, "index.html");
const server = http.createServer((req, res) => {
  const p = files.get(decodeURIComponent(req.url.split("?")[0])) ?? fallback;
  res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream" });
  createReadStream(p).pipe(res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const local = `http://127.0.0.1:${server.address().port}`;

let browser;
try { browser = await chromium.launch(); }
catch (error) {
  server.close();
  console.log(`falta el navegador de Playwright (npx playwright install chromium en scripts/verify-parity): ${String(error?.message ?? error).split("\n")[0]}`);
  process.exit(SKIPPED);
}
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "es-MX", colorScheme: "dark" });
const page = await ctx.newPage();
/** ruta normalizada → peticiones, y su detalle «ruta real [contexto]» → peticiones. */
const counts = new Map();
const detail = new Map();
const seen = [];
const t0 = Date.now();
// REQUESTS_STACK=<texto>: cada `fetch` cuya URL lo contiene escribe su pila en la consola (con REQUESTS_CONSOLE=STACK).
if (process.env.REQUESTS_STACK) await page.addInitScript((needle) => {
  Error.stackTraceLimit = 40;
  const fetch = window.fetch;
  window.fetch = function (input, init) {
    if (String(input?.url ?? input).includes(needle)) console.log(`STACK ${needle} ${new Error().stack?.split("\n").slice(2, 24).map((l) => l.trim().replace(/https?:\/\/[^/]+\/assets\//, "")).join(" < ")}`);
    return fetch.call(this, input, init);
  };
}, process.env.REQUESTS_STACK);
// REQUESTS_CONSOLE=<texto>: intercala las líneas de consola que lo contienen (para rastrear quién pide).
if (process.env.REQUESTS_CONSOLE) page.on("console", (m) => { if (m.text().includes(process.env.REQUESTS_CONSOLE)) seen.push(`+${Date.now() - t0}ms console ${m.text()}`); });
// Ningún WebSocket sale a servicios reales; el del relé de cada máquina (`…/v1/machines/…`) lo atiende el motor simulado
// de `attachFixtures` (registrado después, gana), como en producción: con el relé cerrado el motor nunca dice qué
// workspace está abierto y lo que depende de él (el dock de agentes) no se pide.
await page.routeWebSocket(/.*/, (ws) => ws.close());
await attachFixtures(page);
// El borde es el origen con que se compiló la build: todo `/v1/…` que no sea el servidor local.
await page.route((url) => url.pathname.startsWith("/v1/") && url.origin !== local, (route) => {
  const req = route.request();
  const url = new URL(req.url());
  if (req.method() !== "OPTIONS" && phase === "task") {
    taskRequests.push({ method: req.method(), path: url.pathname, context: req.headers()["x-danil-session"] ?? "-" });
    seen.push(`+${Date.now() - t0}ms [tarea] ${req.method()} ${url.pathname}${url.search} [${req.headers()["x-danil-session"] ?? "-"}]`);
    // Abrir la tarea de Acme no puede tocar la organización personal.
    const leak = foreignIn(url, req.headers()["x-danil-session"], req.postData()).filter((found) => !found.includes(TASK.context) && !found.includes(TASK.org) && !found.includes(TASK.machine) && !found.endsWith(" 5") && !found.endsWith(TASK.workspace));
    if (leak.length) leaks.push(`[tarea] ${req.method()} ${url.pathname}: ${leak.join(", ")}`);
    return delayed(route);
  }
  if (req.method() !== "OPTIONS") {
    const context = req.headers()["x-danil-session"] ?? "-";
    const leak = foreignIn(url, req.headers()["x-danil-session"], req.postData());
    if (leak.length) leaks.push(`${req.method()} ${url.pathname}${url.search}: ${leak.join(", ")}`);
    seen.push(`+${Date.now() - t0}ms ${req.method()} ${url.pathname}${url.search} [${context}]`);
    if (req.method() === "GET") {
      // `agents/file?path=` es un recurso por archivo: cada archivo cuenta aparte; el mismo archivo dos veces falla.
      const file = url.pathname.endsWith("/agents/file") ? url.searchParams.get("path") : null;
      const key = normalize(url.pathname) + (file ? `?path=${file}` : "");
      const at = `${key} [${context}]`;
      const previous = lastRead.get(at);
      lastRead.set(at, Date.now());
      if (previous !== undefined && (writes.get(at) ?? -1) > previous) {
        excused++;
        seen.push(`  (relectura tras escritura: ${at})`);
        return delayed(route);
      }
      counts.set(key, (counts.get(key) ?? 0) + 1);
      const by = detail.get(key) ?? new Map();
      by.set(`${url.pathname} [${context}]`, (by.get(`${url.pathname} [${context}]`) ?? 0) + 1);
      detail.set(key, by);
    }
  }
  return delayed(route);
});
/** Responde con la latencia del borde; una escritura 2xx que invalida una ruta queda anotada por contexto. */
function delayed(route) {
  const req = route.request();
  const probe = { request: () => req, fulfill: (reply) => {
    const url = new URL(req.url());
    let body = null;
    try { body = req.postDataJSON(); } catch {}
    if (reply.status >= 200 && reply.status < 300) for (const [key, invalidates] of Object.entries(AFTER_WRITE)) {
      if (invalidates(req.method(), url.pathname, body)) writes.set(`${key} [${req.headers()["x-danil-session"] ?? "-"}]`, Date.now());
    }
    return route.fulfill(reply);
  } };
  return (LATENCY_MS > 0 ? new Promise((ok) => setTimeout(ok, LATENCY_MS)) : Promise.resolve()).then(() => handleEdgeRoute(probe)).catch(() => {});
}

// Los relés que se abren (uno por máquina, en su URL va su id) tampoco pueden ser de otra organización.
page.on("websocket", (ws) => {
  const url = new URL(ws.url());
  if (phase === "task") { taskSockets.push(url.pathname); return; }
  const leak = foreignIn(url, null, null);
  if (leak.length) leaks.push(`WS ${url.pathname}: ${leak.join(", ")}`);
});
await page.goto(local + webBase);
const loaded = Date.now();
await page.waitForLoadState("networkidle").catch(() => {});
// Una vuelta a la pestaña dentro de la carga: oculta, visible y foco, como al cambiar de pestaña y regresar.
await page.waitForTimeout(Math.max(0, WATCH_MS / 2 - (Date.now() - loaded)));
await page.evaluate(async () => {
  const set = (state) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => state === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  };
  set("hidden");
  window.dispatchEvent(new Event("blur"));
  await new Promise((ok) => setTimeout(ok, 1500));
  set("visible");
  window.dispatchEvent(new Event("focus"));
});
seen.push(`+${Date.now() - t0}ms (vuelta a la pestaña)`);
await page.waitForTimeout(Math.max(0, WATCH_MS - (Date.now() - loaded)) + LATENCY_MS * 2);
// Lo que abre la tarea de otra organización se cuenta aparte: el arranque ya quedó medido.
phase = "task";
const taskOutcome = await page.evaluate(async (task) => {
  const options = { headers: { "x-danil-context": task.context, "x-terminus-machine": task.machine, "x-terminus-workspace": task.workspace } };
  try { await window.__TAURI_INTERNALS__.invoke("load_session", { project: "", session: "t1" }, options); return "ok"; }
  catch (error) { return `error ${JSON.stringify(error)}`; }
}, TASK);
await page.waitForTimeout(LATENCY_MS * 3);
await browser.close();
server.close();

if (process.env.REQUESTS_VERBOSE) {
  console.log(seen.join("\n"));
  for (const [k, by] of detail) console.log(`${k}: ${[...by].map(([c, n]) => `${c}=${n}`).join(" ")}`);
}
const sorted = [...counts].sort(([a], [b]) => (a < b ? -1 : 1));
console.log(sorted.map(([k, n]) => `${k}=${n}`).join("\n"));
if (excused) console.log(`(${excused} relectura(s) tras una escritura que las invalida, sin contar: REQUESTS_VERBOSE=1 las lista)`);
if (leaks.length) {
  console.log(`FALLA: peticiones con una organización que no es la activa (${ACTIVE.org}):\n  ${[...new Set(leaks)].join("\n  ")}`);
  process.exit(1);
}
const machineReads = taskRequests.filter((r) => r.method === "GET" && r.path === "/v1/machines");
const tickets = taskRequests.filter((r) => r.method === "POST" && r.path === `/v1/machines/${TASK.machine}/tickets`);
const selects = taskRequests.filter((r) => r.path.endsWith("/identity/organizations/select"));
console.log(`tarea de ${TASK.org}: ${taskOutcome}; /v1/machines=${machineReads.map((r) => r.context).join(",") || 0} tickets=${tickets.map((r) => r.context).join(",") || 0} relés=${taskSockets.length}`);
const taskFailures = [];
if (machineReads.length !== 1 || machineReads[0].context !== TASK.context) taskFailures.push(`se esperaba 1 lectura de /v1/machines con ${TASK.context}: ${JSON.stringify(machineReads)}`);
if (tickets.length !== 1 || tickets[0].context !== TASK.context) taskFailures.push(`se esperaba 1 ticket de ${TASK.machine} con ${TASK.context}: ${JSON.stringify(tickets)}`);
if (selects.length) taskFailures.push(`abrir la tarea cambió la organización activa (${selects.length}× organizations/select)`);
if (!taskOutcome.startsWith("ok") && /unknown_machine/.test(taskOutcome)) taskFailures.push(`la tarea falló con unknown_machine: ${taskOutcome}`);
if (taskFailures.length) {
  console.log(`FALLA: abrir una tarea de una organización no activa:\n  ${taskFailures.join("\n  ")}`);
  process.exit(1);
}
const over = sorted.filter(([k, n]) => n > 1 && !(k in ALLOWED));
if (over.length) {
  console.log(`FALLA: más de una lectura por carga: ${over.map(([k, n]) => `${k}×${n} (${[...detail.get(k)].map(([c, m]) => `${c}×${m}`).join(", ")})`).join("; ")}`);
  process.exit(1);
}
