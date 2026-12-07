#!/usr/bin/env node
// Gate de montaje: abrir Danil Web con una tarea abierta no bloquea el hilo principal más de `MOUNT_LONG_TASK_MS`
// ni deja más de `MOUNT_MAX_NODES` nodos en el DOM. Sirve la build web de apps/desktop (`dist-web`) con el borde
// simulado de scripts/verify-parity/edge-fixtures.mjs cargado como quien usa la app a diario: 20 tareas en la barra
// lateral y una conversación larga en la tarea abierta. Abre la tarea (eso la deja guardada como la última) y recarga
// con la CPU 4× más lenta por CDP, como un portátil modesto; mide la tarea larga más larga de la recarga (Long Tasks
// API) y los nodos cuando la conversación ya está pintada. Repite `MOUNT_RUNS` veces y compara la mediana.
// Sin Playwright sale 3 (SKIPPED de `pnpm verify`): `npm ci` en scripts/verify-parity. Sin build la compila con base `/`;
// MOUNT_BUILD=1 recompila siempre. MOUNT_VERBOSE=1 imprime cada corrida y las tareas largas; MOUNT_TRACE=<ruta.json> guarda
// la traza de la recarga para abrirla en DevTools.
import http from "node:http";
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { extname, join, relative, sep } from "node:path";

const SKIPPED = 3;
const ROOT = join(import.meta.dirname, "..", "..");
const PARITY = join(ROOT, "scripts/verify-parity");
const DIST = process.env.MOUNT_DIST ?? join(ROOT, "apps/desktop/dist-web");
/**
 * Los topes salen de medir (README, «Montaje»): antes de partir el montaje, 261 ms y 2.377 nodos; después, 166 ms y
 * 1.731 nodos (VM de agentes, mediana de 5). Los nodos no dependen de la máquina: volver a montar todas las filas
 * del riel los pasa. El de tiempo sale del runner de CI (ubuntu-latest, 2026-12-07: 262–276 ms con esta rama) con
 * ~15 % de holgura; en la VM de agentes la misma build da 166 ms. El tope de nodos es el que detecta volver a montar
 * la barra entera; el de tiempo, que el montaje vuelva a crecer de golpe.
 */
const BUDGET_MS = Number(process.env.MOUNT_LONG_TASK_MS ?? 320);
const MAX_NODES = Number(process.env.MOUNT_MAX_NODES ?? 2000);
const RUNS = Number(process.env.MOUNT_RUNS ?? 3);
const CPU = Number(process.env.MOUNT_CPU_THROTTLE ?? 4);
const LOAD = { tasks: 20, turns: 60 };
const VERBOSE = Boolean(process.env.MOUNT_VERBOSE);
/** MOUNT_TRACE=<ruta.json>: guarda la traza de rendimiento de la recarga (la de la última corrida). */
const TRACE = process.env.MOUNT_TRACE;

let chromium;
try { ({ chromium } = createRequire(join(PARITY, "package.json"))("playwright")); }
catch { console.log("falta Playwright: npm ci en scripts/verify-parity"); process.exit(SKIPPED); }
const { attachFixtures } = await import(join(PARITY, "edge-fixtures.mjs"));

const indexOf = () => [join(DIST, "index.html"), join(DIST, "terminus", "index.html")].find(existsSync);
if (process.env.MOUNT_BUILD || !indexOf()) {
  execSync("pnpm -C apps/desktop web:build", { cwd: ROOT, stdio: "inherit", env: { ...process.env, DANIL_WEB_API_ORIGIN: "https://edge.danil.ai", TERMINUS_WEB_BASE: "/" } });
}
const webBase = /(?:src|href)="(\/(?:[^"/]+\/)*)assets\//.exec(readFileSync(indexOf(), "utf8"))?.[1] ?? "/";

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".wasm": "application/wasm" };
const files = new Map();
const listar = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listar(full);
    else files.set(`/${relative(DIST, full).split(sep).join("/")}`, full);
  }
};
listar(DIST);
const fallback = join(DIST, webBase, "index.html");
const server = http.createServer((req, res) => {
  const p = files.get(decodeURIComponent(req.url.split("?")[0])) ?? fallback;
  res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream" });
  createReadStream(p).pipe(res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const local = `http://127.0.0.1:${server.address().port}${webBase}`;

let browser;
try { browser = await chromium.launch(); }
catch (error) {
  server.close();
  console.log(`falta el navegador de Playwright (npx playwright install chromium en scripts/verify-parity): ${String(error?.message ?? error).split("\n")[0]}`);
  process.exit(SKIPPED);
}

/** El último mensaje de la tarea `t1`: cuando se ve, la conversación está montada. */
const ULTIMO = "Respuesta del agente";

/** Una corrida: abre la tarea, recarga con la CPU lenta y mide. */
async function corrida() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "es-MX", colorScheme: "dark" });
  const page = await ctx.newPage();
  await page.routeWebSocket(/.*/, (ws) => ws.close());
  await attachFixtures(page, LOAD);
  // Las tareas largas desde el primer script de la página; `buffered` recoge las que pasaron antes de leer.
  await page.addInitScript(() => {
    window.__largas = [];
    new PerformanceObserver((lista) => {
      for (const e of lista.getEntries()) window.__largas.push({ inicio: Math.round(e.startTime), ms: Math.round(e.duration) });
    }).observe({ type: "longtask", buffered: true });
  });
  await page.goto(local);
  // La guía de bienvenida tapa la app la primera vez: se salta como lo haría la persona.
  const ahoraNo = page.getByRole("button", { name: "Ahora no", exact: true });
  await ahoraNo.click({ timeout: 15000 }).catch(() => {});
  await page.getByText("Tarea de prueba", { exact: true }).first().click({ timeout: 15000 });
  await page.getByText(ULTIMO, { exact: true }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);

  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  if (TRACE) await browser.startTracing(page, { path: TRACE, screenshots: false, categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-v8.cpu_profiler", "v8.execute", "blink.user_timing"] });
  await page.reload();
  // La recarga reabre la tarea guardada, que es lo que se mide: abrirla a mano mediría otra cosa.
  const abierta = page.getByText(ULTIMO, { exact: true });
  const reabrio = await abierta.waitFor({ timeout: 30000 }).then(() => true, () => false);
  if (!reabrio) throw new Error("la recarga no reabrió la tarea guardada: el gate no mide el montaje con una tarea abierta");
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(1500);
  if (TRACE) await browser.stopTracing();
  const { largas, nodos, filas } = await page.evaluate(() => ({
    largas: window.__largas,
    nodos: document.getElementsByTagName("*").length,
    filas: document.querySelectorAll("[data-sidebar-tasks] [role=link]").length,
  }));
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await ctx.close();
  const peor = largas.reduce((max, e) => Math.max(max, e.ms), 0);
  if (VERBOSE) console.log(`corrida: tarea larga ${peor} ms; ${nodos} nodos; ${filas} filas en la barra; largas ${JSON.stringify(largas)}`);
  return { peor, nodos };
}

const corridas = [];
try {
  for (let i = 0; i < RUNS; i++) corridas.push(await corrida());
} finally {
  await browser.close();
  server.close();
}
const mediana = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const ms = mediana(corridas.map((c) => c.peor));
const nodos = mediana(corridas.map((c) => c.nodos));
console.log(`montaje (CPU ${CPU}×, ${LOAD.tasks + 1} tareas, ${LOAD.turns * 2 + 2} mensajes): tarea larga ${ms} ms (tope ${BUDGET_MS}), ${nodos} nodos (tope ${MAX_NODES}); corridas ${corridas.map((c) => `${c.peor}ms/${c.nodos}`).join(", ")}`);
const fallas = [];
if (ms > BUDGET_MS) fallas.push(`la tarea larga del montaje dura ${ms} ms y el tope es ${BUDGET_MS} ms`);
if (nodos > MAX_NODES) fallas.push(`el DOM quedó con ${nodos} nodos y el tope es ${MAX_NODES}`);
if (fallas.length) {
  console.log(`FALLA: ${fallas.join("; ")}`);
  process.exit(1);
}
