#!/usr/bin/env node
// Gate de peticiones (plan front-move 3.2): una carga real pide cada lectura del borde una sola vez por contexto.
// Sirve la build web de apps/desktop (`dist-web`, con la base con que se compiló) con el borde simulado de
// scripts/verify-parity/edge-fixtures.mjs, abre la página como persona con sesión, espera a que quede quieta
// (networkidle + 3 s) y cuenta los GET por (ruta, `X-Danil-Session`): la misma ruta en dos organizaciones son
// dos lecturas legítimas; la misma ruta dos veces en un contexto es una fuga.
// Imprime `machines=N … projects=N agents_files=N` (N es el máximo entre contextos y rutas del recurso) y sale 1
// si alguno pasa de 1. Sin Playwright sale 3 (SKIPPED de `pnpm verify`): `npm ci` en scripts/verify-parity.
// Sin build la compila con base `/`; REQUESTS_BUILD=1 recompila siempre:
//   DANIL_WEB_API_ORIGIN=https://edge.danil.ai TERMINUS_WEB_BASE=/ pnpm -C apps/desktop web:build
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
const { handleEdgeRoute } = await import(join(PARITY, "edge-fixtures.mjs"));

/**
 * Cada recurso y las rutas del borde que lo sirven (sin query: una página siguiente es otra petición).
 * Las rutas con id de workspace (`projects`, `agents/files`) se cuentan por ruta completa: dos workspaces
 * son dos lecturas.
 */
const RESOURCES = {
  machines: (p) => p === "/v1/machines",
  sessions: (p) => p === "/v1/identity/sessions",
  catalog: (p) => p === "/v1/identity/sessions/catalog",
  me: (p) => p === "/v1/identity/me",
  credits_balance: (p) => p === "/v1/credits/balance",
  preferences: (p) => p === "/v1/workspaces/preferences",
  billing_organization: (p) => p === "/v1/billing/organization",
  capabilities: (p) => p === "/v1/capabilities",
  projects: (p) => /^\/v1\/workspaces\/[^/]+\/projects$/.test(p),
  agents_files: (p) => /^\/v1\/workspaces\/[^/]+\/agents\/files$/.test(p),
};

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
/** recurso → «ruta [contexto]» → peticiones. */
const counts = Object.fromEntries(Object.keys(RESOURCES).map((k) => [k, new Map()]));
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
// El borde es el origen con que se compiló la build: todo `/v1/…` que no sea el servidor local.
await page.route((url) => url.pathname.startsWith("/v1/") && url.origin !== local, (route) => {
  const req = route.request();
  const url = new URL(req.url());
  if (req.method() !== "OPTIONS") {
    const context = req.headers()["x-danil-session"] ?? "-";
    seen.push(`+${Date.now() - t0}ms ${req.method()} ${url.pathname}${url.search} [${context}]`);
    for (const [name, match] of Object.entries(RESOURCES)) {
      if (req.method() !== "GET" || !match(url.pathname)) continue;
      const key = `${url.pathname} [${context}]`;
      counts[name].set(key, (counts[name].get(key) ?? 0) + 1);
    }
  }
  return (LATENCY_MS > 0 ? new Promise((ok) => setTimeout(ok, LATENCY_MS)) : Promise.resolve()).then(() => handleEdgeRoute(route)).catch(() => {});
});
// El relé (`wss://connect…`) no se abre: la carga no toca servicios reales.
await page.routeWebSocket(/.*/, (ws) => ws.close());
await page.goto(local + webBase);
await page.waitForLoadState("networkidle").catch(() => {});
await page.waitForTimeout(3000 + LATENCY_MS * 2);
await browser.close();
server.close();

if (process.env.REQUESTS_VERBOSE) {
  console.log(seen.join("\n"));
  for (const [k, by] of Object.entries(counts)) console.log(`${k}: ${[...by].map(([c, n]) => `${c}=${n}`).join(" ") || "ninguna"}`);
}
const most = Object.fromEntries(Object.entries(counts).map(([k, by]) => [k, Math.max(0, ...by.values())]));
console.log(Object.entries(most).map(([k, n]) => `${k}=${n}`).join(" "));
const over = Object.entries(most).filter(([, n]) => n > 1);
if (over.length) {
  console.log(`FALLA: se pide más de una vez por contexto ${over.map(([k]) => `${k} (${[...counts[k]].filter(([, n]) => n > 1).map(([c, n]) => `${c}×${n}`).join(", ")})`).join("; ")}`);
  process.exit(1);
}
