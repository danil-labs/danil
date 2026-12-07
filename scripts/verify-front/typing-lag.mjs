#!/usr/bin/env node
// Gate de typing lag (danil-workspace docs/plans/2026-12-07-rendimiento-desk-y-web-3-olas.md, entregable 3D): teclear en
// el composer de Danil Web mientras un turno escribe no puede notarse.
// Sirve `apps/desktop/dist-web` en loopback con el borde simulado de scripts/verify-parity/edge-fixtures.mjs y un relé
// RPC1 local (`typing-lag-engine.mjs`). Cero red externa: todo lo que no es el servidor local o el borde simulado se
// aborta, y cualquier otro WebSocket se cierra. Abre una tarea con 120 mensajes previos y mide:
//   1. referencia: 1 s quieto y una tanda de 100 teclas sin streaming (`p95_idle`);
//   2. carga: stream a 60 deltas/s (GFM, código, KaTeX; `tool`/`tool_done` cada 250 ms) en el hilo abierto y dos
//      hilos vivos en fondo; 20 teclas de calentamiento y 3 tandas de 100 teclas a 25 ms (CDP `Input.dispatchKeyEvent`
//      sobre el textarea real).
// Cada tecla: `keydown.timeStamp` → `requestAnimationFrame` → `MessageChannel` (el cuadro ya se pintó). Las long tasks
// salen de `PerformanceObserver('longtask')`. Tras cada tanda el valor del composer debe ser exactamente lo tecleado.
// Sale 0 si todo pasa; 1 si se incumple un umbral, hubo errores de la página, el entorno está mal escrito o el arnés
// se rompió; 3 sin Playwright (SKIPPED de `pnpm verify`). TYPING_LAG_REPORT_ONLY=1 (fase informativa) imprime todo y
// sale 0 ante umbrales o errores de la página, pero no ante un arnés roto. Ver scripts/verify-front/README.md.
import http from "node:http";
import { appendFileSync, createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { extname, join, relative, sep } from "node:path";
import { aggregate, configFrom, evaluate, flag, lastQuestion, summarizeBatch, thresholdsFrom } from "./typing-lag-stats.mjs";
import { createEngine, STREAM_MARK, TASK_TITLE } from "./typing-lag-engine.mjs";

const SKIPPED = 3;
const env = process.env;
/** Plazo para que el relé cargue el hilo activo: sin él, un arranque roto colgaría el job hasta su `timeout-minutes`. */
const READY_TIMEOUT_MS = 30_000;
// Entorno mal escrito (una bandera que no es 1/true/0/false, un número fuera de rango): error de uso, sale 1 antes de abrir nada.
let CONFIG, thresholds, REPORT_ONLY, BUILD, JSON_ONLY, VERBOSE;
try {
  CONFIG = configFrom(env);
  thresholds = thresholdsFrom(env);
  [REPORT_ONLY, BUILD, JSON_ONLY, VERBOSE] = ["TYPING_LAG_REPORT_ONLY", "TYPING_LAG_BUILD", "TYPING_LAG_JSON", "TYPING_LAG_VERBOSE"].map((name) => flag(env, name));
} catch (error) {
  console.log(`FALLA: ${error.message}`);
  process.exit(1);
}

const ROOT = join(import.meta.dirname, "..", "..");
const PARITY = join(ROOT, "scripts/verify-parity");
const DIST = join(ROOT, "apps/desktop/dist-web");
let chromium;
try { ({ chromium } = createRequire(join(PARITY, "package.json"))("playwright")); }
catch { console.log("falta Playwright: npm ci en scripts/verify-parity"); process.exit(SKIPPED); }
const { handleEdgeRoute, mockData } = await import(join(PARITY, "edge-fixtures.mjs"));
// La persona ya vio la bienvenida (`welcome_seen_at`): su recorrido taparía el composer y no es lo que se mide.
mockData.person.welcome_seen_at = "2026-11-21T00:00:00Z";

// La base sale del index compilado (`/` en web:build de despliegue, `/terminus/` por omisión), como requests.mjs.
const indexOf = () => [join(DIST, "index.html"), join(DIST, "terminus", "index.html")].find(existsSync);
if (BUILD || !indexOf()) {
  execSync("pnpm -C apps/desktop web:build", { cwd: ROOT, stdio: "inherit", env: { ...env, DANIL_WEB_API_ORIGIN: "https://edge.danil.ai", TERMINUS_WEB_BASE: "/" } });
}
const webBase = /(?:src|href)="(\/(?:[^"/]+\/)*)assets\//.exec(readFileSync(indexOf(), "utf8"))?.[1] ?? "/";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".wasm": "application/wasm" };
const files = new Map();
const list = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) list(full);
    else files.set(`/${relative(DIST, full).split(sep).join("/")}`, full);
  }
};
list(DIST);
const fallback = join(DIST, webBase, "index.html");
const server = http.createServer((req, res) => {
  const p = files.get(decodeURIComponent(req.url.split("?")[0])) ?? fallback;
  res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream" });
  createReadStream(p).pipe(res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const local = `http://127.0.0.1:${server.address().port}`;

let browser;
// PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH (como agent-dock-check.mjs) mide con otro Chromium; en CI va el de Playwright.
try { browser = await chromium.launch({ executablePath: env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined }); }
catch (error) {
  server.close();
  console.log(`falta el navegador de Playwright (npx playwright install chromium en scripts/verify-parity): ${String(error?.message ?? error).split("\n")[0]}`);
  process.exit(SKIPPED);
}

const engine = createEngine({ deltasPerSecond: CONFIG.deltas_per_s, backgroundDeltasPerSecond: CONFIG.background_deltas_per_s, toolEveryMs: CONFIG.tool_every_ms, historyCount: CONFIG.history, log: VERBOSE ? (line) => console.log(`[relé] ${line}`) : null });
const external = new Set();
const errors = [];
let exitCode = 0;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "es-MX", colorScheme: "dark" });
  const page = await ctx.newPage();
  page.on("pageerror", (error) => errors.push(String((VERBOSE ? error?.stack : error?.message) ?? error)));
  // Cero red externa: lo que no es el servidor local ni el borde simulado se aborta y se informa.
  await page.route(() => true, (route) => {
    const url = new URL(route.request().url());
    if (url.origin === local || url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.origin === "https://edge.danil.ai") return handleEdgeRoute(route);
    external.add(url.origin);
    return route.abort();
  });
  // Registrado después gana: el relé de cada máquina lo atiende el motor del gate; cualquier otro WebSocket se cierra.
  await page.routeWebSocket(/.*/, (ws) => ws.close());
  await page.routeWebSocket("**/v1/machines/**", (ws) => engine.attach(ws));

  await page.goto(local + webBase);
  await page.getByRole("button", { name: "Alpha, ana@danil.ai", exact: true }).click({ timeout: 30_000 });
  await page.getByText(TASK_TITLE, { exact: true }).first().click({ timeout: 30_000 });
  await engine.ready(READY_TIMEOUT_MS);
  await page.getByText(`Pregunta ${lastQuestion(CONFIG.history)}:`, { exact: false }).first().waitFor({ timeout: 30_000 });
  // El placeholder (y con él el nombre accesible) cambia con el turno en marcha: «Pregunta algo…» → «…siguiente».
  // El campo del composer es el textarea con `enterkeyhint="send"` (chat-composer-field.tsx).
  await page.getByRole("textbox", { name: /^Pregunta algo/ }).waitFor({ timeout: 15_000 });
  const composer = page.locator('textarea[enterkeyhint="send"]').first();
  await composer.click({ timeout: 15_000 });

  // Sonda en la página: latencia por tecla y long tasks, por tanda.
  await page.evaluate(() => {
    const probe = { latencies: [], longTasks: [], on: false };
    window.__typingLag = probe;
    new PerformanceObserver((list) => { if (probe.on) for (const e of list.getEntries()) probe.longTasks.push(e.duration); }).observe({ type: "longtask", buffered: false });
    document.addEventListener("keydown", (event) => {
      if (!probe.on) return;
      const start = event.timeStamp;
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => probe.latencies.push(performance.now() - start);
        channel.port2.postMessage(0);
      });
    }, { capture: true });
  });
  const cdp = await ctx.newCDPSession(page);
  const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789 ";
  const textFor = (seed, n) => Array.from({ length: n }, (_, i) => ALPHABET[(seed * 11 + i * 7) % ALPHABET.length]).join("");
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const settle = () => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 50)))));
  async function type(text) {
    const t0 = performance.now();
    for (let i = 0; i < text.length; i++) {
      const wait = t0 + i * CONFIG.key_interval_ms - performance.now();
      if (wait > 0) await sleep(wait);
      const ch = text[i];
      const code = ch === " " ? "Space" : /\d/.test(ch) ? `Digit${ch}` : `Key${ch.toUpperCase()}`;
      const vk = ch === " " ? 32 : ch.toUpperCase().charCodeAt(0);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    }
  }
  /** Una tanda: composer vacío, teclas a ritmo fijo, espera a que se asiente y compara lo que quedó. */
  async function batch(seed, keys, measured = true) {
    await composer.fill("");
    await settle();
    const text = textFor(seed, keys);
    await page.evaluate((on) => Object.assign(window.__typingLag, { latencies: [], longTasks: [], on }), measured);
    await type(text);
    await sleep(150);
    await settle();
    const probe = await page.evaluate(() => { const p = window.__typingLag; p.on = false; return { latencies: p.latencies, longTasks: p.longTasks }; });
    const actual = await composer.inputValue();
    return { ...summarizeBatch({ ...probe, expected: text, actual }), expected: text, actual };
  }

  await sleep(CONFIG.idle_ms);
  const idle = await batch(1, CONFIG.batch_keys);

  engine.streaming();
  // Sondeo con `evaluate`: `waitForFunction` evalúa texto y la CSP de la web (`script-src 'self'`) lo bloquea.
  try {
    for (const until = Date.now() + 60_000; !(await page.evaluate((mark) => document.body.textContent.includes(mark), STREAM_MARK));) {
      if (Date.now() > until) throw new Error(`el stream no se pintó en 60 s (${JSON.stringify(engine.state())})`);
      await sleep(100);
    }
  } catch (error) {
    if (VERBOSE) console.log(`texto al final: ${(await page.evaluate(() => document.body.innerText).catch(() => "(página cerrada)")).slice(-1500)}`);
    throw error;
  }
  engine.startTools();
  // Al pie del hilo, para que siga al stream (lo que ve quien escribe mientras el agente contesta).
  const unread = page.getByRole("button", { name: /mensajes? nuevos?/ });
  if (await unread.isVisible().catch(() => false)) await unread.click();
  await composer.click();
  await batch(2, CONFIG.warmup_keys, false);
  const runs = [];
  for (let n = 0; n < CONFIG.batches; n++) runs.push(await batch(3 + n, CONFIG.batch_keys));
  // TYPING_LAG_SCREENSHOT=<archivo.png>: cómo se ve el hilo al final de la última tanda, con el stream en marcha.
  if (env.TYPING_LAG_SCREENSHOT) await page.screenshot({ path: env.TYPING_LAG_SCREENSHOT });
  engine.stop();
  const streamed = { ...engine.counts };
  await composer.fill("");

  const metrics = aggregate(idle, runs);
  const verdict = evaluate(metrics, thresholds);
  const failed = verdict.filter((v) => !v.ok);
  const strip = ({ expected, actual, ...rest }) => (rest.dropped_chars ? { ...rest, expected, actual } : rest);
  // Un error de la página durante la medición invalida los números aunque pasen los umbrales.
  const report = {
    gate: "typing-lag",
    version: 1,
    ok: failed.length === 0 && errors.length === 0,
    report_only: REPORT_ONLY,
    metrics,
    thresholds,
    failed: failed.map((f) => f.key),
    config: CONFIG,
    idle: strip(idle),
    batches: runs.map(strip),
    stream: streamed,
    blocked_external_origins: [...external].sort(),
    page_errors: errors.length,
    page_error_messages: errors.slice(0, 10),
  };

  // TYPING_LAG_JSON=1: solo el JSON (una línea), para otra herramienta; sin ella, el resumen y `TYPING_LAG_JSON {…}`.
  const human = JSON_ONLY ? () => {} : console.log;
  human("typing lag (Danil Web, composer, ms)");
  human(`  referencia sin stream: p50=${idle.p50} p95=${idle.p95} p99=${idle.p99}`);
  runs.forEach((b, i) => human(`  tanda ${i + 1} con stream: p50=${b.p50} p95=${b.p95} p99=${b.p99} max=${b.max} long_tasks=${b.long_tasks} (>120ms: ${b.long_tasks_over_120ms}, la más larga ${b.longest_task_ms}) perdidos=${b.dropped_chars}`));
  human(`  stream: ${streamed.deltas} deltas en el hilo abierto, ${streamed.background} en fondo, ${streamed.tools} tools, ${streamed.frames} frames`);
  for (const v of verdict) human(`  ${v.ok ? "ok   " : "FALLA"} ${v.key}=${v.value} (máx ${v.limit})`);
  if (external.size) human(`  orígenes externos abortados: ${[...external].join(", ")}`);
  if (errors.length) human(`  FALLA errores de la página (${errors.length}):\n    ${errors.slice(0, 10).join("\n    ")}`);
  console.log(JSON_ONLY ? JSON.stringify(report) : `TYPING_LAG_JSON ${JSON.stringify(report)}`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summaryMarkdown(report));
  if (!report.ok) {
    const reasons = [...failed.map((f) => `${f.key}=${f.value} > ${f.limit}`), ...(errors.length ? [`${errors.length} error(es) de la página`] : [])];
    human(`${REPORT_ONLY ? "INFORME" : "FALLA"}: ${reasons.join("; ")}`);
    exitCode = REPORT_ONLY ? 0 : 1;
  }
} catch (error) {
  // El arnés o el escenario se rompió: no hay medición que informar, así que sale 1 también con TYPING_LAG_REPORT_ONLY
  // (que solo perdona umbrales). En CI el paso lleva `continue-on-error` y queda como advertencia visible.
  console.log(`FALLA: el escenario no corrió: ${String(error?.stack ?? error)}`);
  if (errors.length) console.log(`errores de la página:\n  ${errors.slice(0, 10).join("\n  ")}`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### Typing lag: el escenario no corrió\n\n\`${String(error?.message ?? error).split("\n")[0]}\`\n`);
  exitCode = 1;
} finally {
  // Cada recurso se libera por su cuenta: que uno falle no deja a los otros abiertos.
  try { engine.stop({ notify: false }); } catch {}
  await browser.close().catch(() => {});
  try { server.close(); } catch {}
}
process.exit(exitCode);

function summaryMarkdown(report) {
  const rows = evaluate(report.metrics, report.thresholds).map((v) => `| \`${v.key}\` | ${v.value} | ${v.limit} | ${v.ok ? "ok" : "**falla**"} |`);
  return [
    `### Typing lag (${report.report_only ? "informativo" : "bloqueante"}): ${report.ok ? "pasa" : "fuera de umbral"}`,
    "",
    `p95 sin stream: ${report.metrics.p95_idle} ms · ${report.config.batches} tandas de ${report.config.batch_keys} teclas a ${report.config.key_interval_ms} ms con ${report.config.deltas_per_s} deltas/s`,
    "",
    "| Métrica | Medido | Máximo | Estado |",
    "|---|---:|---:|---|",
    ...rows,
    `| errores de la página | ${report.page_errors} | 0 | ${report.page_errors ? "**falla**" : "ok"} |`,
    "",
    ...(report.page_errors ? ["```", ...report.page_error_messages, "```", ""] : []),
  ].join("\n");
}
