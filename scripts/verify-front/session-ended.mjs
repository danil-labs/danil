#!/usr/bin/env node
// Gate de la sesión que termina con la web abierta (caducada, revocada o cerrada por la persona), en Chromium real:
// 1. Revocada: las dos pestañas abiertas vuelven al login y en el equipo no queda nada de la persona.
// 2. Un 401 pasajero de identity, un 503 suyo o un 401 de una sola organización no cierran nada ni borran nada.
// 3. «Cerrar sesión» deja el equipo igual de limpio que la sesión revocada.
// 5. `/m/` borra antes de irse al login.
// 6. `/m/` al abrir con el contexto por omisión cerrado: entra con otro vigente; con el conjunto vacío va al login una sola
//    vez; con identity caído ofrece reintentar y volver a entrar, y entra sola cuando vuelve.
// 7. La web al abrir con el conjunto vacío enseña el login, no «Conectando…».
// 4. Con la ventana abierta entra otra persona: se borra lo de la primera, se conserva lo de la segunda y la página abre con ella.
import http from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join, normalize } from "node:path";

const SKIPPED = 3;
const ROOT = join(import.meta.dirname, "..", "..");
const PARITY = join(ROOT, "scripts/verify-parity");
const DIST = join(ROOT, "apps/desktop/dist-web");
/** El sondeo de máquinas es cada 30 s (`POLL_MS`) y dispara confirmación ante 401; los cambios sin 401 se revisan al volver a la pestaña (`visibilitychange`) o en el respaldo de 5 min. */
const POLL_AND_CONFIRM_MS = 40_000;

let chromium;
try { ({ chromium } = createRequire(join(PARITY, "package.json"))("playwright")); }
catch { console.log("falta Playwright: npm ci en scripts/verify-parity"); process.exit(SKIPPED); }
if (!existsSync(join(DIST, "m/index.html"))) { console.log("falta /m/ compilada: pnpm -C apps/desktop web:phone"); process.exit(SKIPPED); }
if (!existsSync(join(DIST, "index.html"))) { console.log("falta la web compilada: pnpm -C apps/desktop web:build"); process.exit(SKIPPED); }
const { attachFixtures, handleEdgeRoute } = await import(join(PARITY, "edge-fixtures.mjs"));

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".wasm": "application/wasm" };
const server = http.createServer((req, res) => {
  // Una página vacía del mismo origen, para mirar el almacén sin abrir la app (que también borra).
  if (req.url === "/__vacia") { res.writeHead(200, { "content-type": "text/html" }); res.end("<!doctype html>"); return; }
  const phone = /^\/m(\/|$)/.test(req.url.split("?")[0]);
  const wanted = normalize(join(DIST, decodeURIComponent(req.url.split("?")[0])));
  const file = wanted.startsWith(DIST) && existsSync(wanted) && statSync(wanted).isFile() ? wanted : join(DIST, phone ? "m/index.html" : "index.html");
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const local = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});

const problem = (status, code) => ({ status, headers: { "content-type": "application/problem+json", "access-control-allow-origin": local, "access-control-allow-credentials": "true" }, body: JSON.stringify({ code }) });
/** Un navegador aparte, con su borde simulado; `edge.fail(ruta, contexto)` decide qué petición falla y con qué. */
async function visit(device = { viewport: { width: 1280, height: 800 } }) {
  const context = await browser.newContext({ ...device, locale: "es-MX" });
  const edge = { fail: () => null, asked: 0, as: null };
  const open = async (path = "/", ready = "[data-workspace-column]") => {
    const page = await context.newPage();
    await page.routeWebSocket(/.*/, (ws) => ws.close());
    await attachFixtures(page);
    await page.route((url) => url.pathname.startsWith("/v1/") && url.origin !== local, (route) => {
      const req = route.request();
      const { pathname } = new URL(req.url());
      if (req.method() === "OPTIONS") return handleEdgeRoute(route);
      if (pathname === "/v1/identity/sessions") edge.asked++;
      const answer = edge.fail(pathname, req.headers()["x-danil-session"] ?? null);
      if (answer) return route.fulfill(answer);
      // Otra persona en la cookie: las mismas respuestas del borde, con su id.
      if (edge.as && pathname.startsWith("/v1/identity/")) return handleEdgeRoute({ request: () => req, abort: (why) => route.abort(why), continue: () => route.continue(), fulfill: (sent) => route.fulfill({ ...sent, body: typeof sent.body === "string" ? Object.entries(edge.as).reduce((body, [from, to]) => body.replaceAll(from, to), sent.body) : sent.body }) });
      return handleEdgeRoute(route);
    });
    await page.goto(local + path, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(ready, { timeout: 30_000 });
    return page;
  };
  return { context, edge, open };
}
/** Lo que deja usar la web: de la persona, de la ventana, borradores y copias de conversaciones. Y lo de otra persona. */
const seed = (page) => page.evaluate(async () => {
  const person = Object.keys(localStorage).map((k) => /^danil\.web\.([^.]+)\.[^.]+/.exec(k)?.[1]).find(Boolean) ?? "sin-persona";
  localStorage.setItem(`danil.web.${person}.11.tasks`, "privado");
  localStorage.setItem(`danil.web.${person}.preferences.chat.outbox`, "privado");
  for (const key of ["harness:shell-cache.context.x", "harness.layout.rail.projects", "harness:roster:p", "danil.workspace_projects.w", "danil.fleet.slices:o:p"]) localStorage.setItem(key, "privado");
  localStorage.setItem("danil.web.user_otra.11.tasks", "ajeno");
  sessionStorage.setItem("danil.web.drafts-kept", "privado");
  await new Promise((resolve, reject) => {
    const request = indexedDB.open("danil-offline-copies", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("copies", { keyPath: "key" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const write = request.result.transaction("copies", "readwrite");
      write.objectStore("copies").put({ key: "k", session: "privado" });
      write.oncomplete = () => { request.result.close(); resolve(); };
    };
  });
  return person;
});
const left = (page, person) => page.evaluate(async (who) => ({
  login: !!document.querySelector('a[href*="/v1/identity/login"]'),
  open: !!document.querySelector("[data-workspace-column]"),
  keys: Object.keys(localStorage).filter((k) => k.startsWith(`danil.web.${who}.`) || /^(harness:(shell-cache|roster:)|harness\.layout\.rail\.|danil\.(workspace_projects|fleet\.slices))/.test(k)),
  drafts: sessionStorage.getItem("danil.web.drafts-kept"),
  copies: (await indexedDB.databases()).some((db) => db.name === "danil-offline-copies"),
  other: localStorage.getItem("danil.web.user_otra.11.tasks"),
}), person);

const failures = [];
const check = (name, ok, detail) => { console.log(`  ${ok ? "ok   " : "FALLA"} ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`); if (!ok) failures.push(name); };
const clean = (state) => state.login && !state.open && !state.keys.length && !state.drafts && !state.copies && state.other === null;
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const login = (page) => page.waitForSelector('a[href*="/v1/identity/login"]', { timeout: POLL_AND_CONFIRM_MS });

async function revoked() {
  const { context, edge, open } = await visit();
  const [first, second] = [await open(), await open()];
  const person = await seed(first);
  await seed(second);
  const asked = edge.asked;
  edge.fail = () => problem(401, "session_expired");
  await Promise.race([login(first), login(second)]).catch(() => {});
  const since = Date.now();
  await Promise.all([login(first), login(second)]).catch(() => {});
  // Lo que la ventana tenía por guardar con retraso no puede volver a aparecer.
  await settle(4_000);
  for (const [name, page] of [["revocada: la pestaña vuelve al login y no deja nada", first], ["revocada: la otra pestaña también", second]]) { const state = await left(page, person); check(name, clean(state), state); }
  check("revocada: la segunda pestaña se cierra por el aviso, sin esperar su sondeo", Date.now() - since < 4_000 + 8_000, { ms: Date.now() - since });
  // Por pestaña: el sondeo o el aviso, su relectura y la confirmación. Un 401 no puede ponerse a preguntar en bucle.
  check("revocada: pocas preguntas a identity", edge.asked - asked <= 8, { asked: edge.asked - asked });
  await context.close();
}
async function replaced(shared) {
  const { context, edge, open } = await visit();
  const page = await open();
  const person = await seed(page);
  const entry = (id, context) => ({ id, seq: 1, context, workspace: "w", machine: "m", project: "p", task: "t", text: id, args: {}, afterTurn: null, createdAt: Date.now(), state: "queued", attempts: 0, sendingAt: null, error: null });
  await page.evaluate(([who, entries]) => localStorage.setItem(`danil.web.${who}.preferences.chat.outbox`, JSON.stringify(entries)), [person, [entry("de-quien-sigue", "ctx_danil"), entry("de-quien-salio", "ctx_cerrado")]]);
  await page.click("[data-welcome-skip]", { timeout: 3_000 }).catch(() => {});
  await page.locator("textarea").first().fill("borrador a medias");
  await settle(500);
  // La cuenta que sigue conserva la organización abierta (`shared`), o tiene otra y la de la primera se cerró.
  edge.as = shared ? { [person]: "user_otra" } : { [person]: "user_otra", ctx_danil: "ctx_otra" };
  const reloaded = page.waitForEvent("load", { timeout: POLL_AND_CONFIRM_MS }).then(() => true, () => false);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const again = await reloaded;
  await page.waitForSelector("[data-workspace-column]", { timeout: 20_000 }).catch(() => {});
  await settle(3_000);
  const state = await left(page, person);
  const own = state.keys.filter((k) => k.startsWith(`danil.web.${person}.`));
  const outbox = await page.evaluate(() => localStorage.getItem("danil.web.user_otra.preferences.chat.outbox") ?? "");
  const draft = await page.evaluate(() => [...document.querySelectorAll("textarea")].some((box) => box.value.includes("borrador a medias")) || (sessionStorage.getItem("danil.web.drafts-kept") ?? "").includes("borrador a medias"));
  check(shared ? "entró otra persona: el borrador de una organización que sigue vuelve al recargar" : "entró otra persona: el borrador de una organización cerrada no queda", again && draft === shared, { draft });
  if (shared) check("entró otra persona: los mensajes sin enviar de una organización que sigue pasan con ella; los demás se borran", outbox.includes("de-quien-sigue") && !outbox.includes("de-quien-salio"), { outbox });
  else check("entró otra persona: con su organización cerrada, tampoco quedan mensajes sin enviar", !outbox, { outbox });
  check(`entró otra persona (${shared ? "misma organización" : "otra organización"}): se borra lo de la primera y sigue la segunda`, again && state.open && !state.login && !own.length && state.other === "ajeno", { again, own, ...state });
  await context.close();
}
/** `/m/` se va al login en cuanto se queda sin sesión: lo que no se borró antes, se queda. */
async function phone() {
  const { context, edge, open } = await visit({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await open("/m/", "textarea");
  await settle(3_000);
  await seed(page);
  const gone = page.waitForURL(/\/v1\/identity\/login/, { timeout: 20_000 }).then(() => true, () => false);
  edge.fail = () => problem(401, "session_expired");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const login = await gone;
  const blank = await context.newPage();
  await blank.goto(`${local}/__vacia`);
  await settle(1_000);
  const state = await blank.evaluate(async () => ({ keys: Object.keys(localStorage).filter((k) => /^(danil\.web\.|harness:(shell-cache|roster:)|danil\.(workspace_projects|fleet\.slices|taskQueue))/.test(k)), copies: (await indexedDB.databases()).some((db) => db.name === "danil-offline-copies") }));
  check("/m/ revocada: va al login y no deja nada", login && !state.keys.length && !state.copies, { login, ...state });
  await context.close();
}
async function opensEmpty() {
  const { context, edge, open } = await visit();
  edge.fail = (path) => {
    if (path === "/v1/identity/sessions") return { status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": local, "access-control-allow-credentials": "true" }, body: JSON.stringify({ version: 1, items: [], primary: null, default_context: null }) };
    return path === "/v1/identity/me" ? problem(401, "session_not_in_set") : null;
  };
  const page = await open("/", 'a[href*="/v1/identity/login"]').catch(() => null);
  check("la web con el conjunto vacío enseña el login", !!page);
  await context.close();
}
/** Abrir `/m/` con la cookie de una sesión que ya no sirve entera. `PHONE_SHOTS=<carpeta>` guarda la pantalla en claro y oscuro. */
async function phoneOpens(colorScheme) {
  const device = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme };
  const json = (body) => ({ status: 200, headers: { "content-type": "application/json", "access-control-allow-origin": local, "access-control-allow-credentials": "true" }, body: JSON.stringify(body) });
  const closed = (path, context) => !context && (path === "/v1/identity/me" || path === "/v1/identity/organizations");
  {
    const { context, edge, open } = await visit(device);
    let bare = 0;
    edge.fail = (path, session) => (closed(path, session) ? (bare++, problem(401, "session_not_in_set")) : null);
    const page = await open("/m/", "textarea").catch(() => null);
    await settle(4_000);
    check(`/m/ (${colorScheme}) con la organización por omisión cerrada entra con otra vigente, sin bucle`, page && !page.url().includes("login") && bare <= 3, { url: page?.url(), bare });
    await context.close();
  }
  {
    const { context, edge, open } = await visit(device);
    // WorkOS devuelve sin sesión: la primera vez se abre solo; la segunda espera a la persona.
    let logins = 0;
    edge.fail = (path) => {
      if (path === "/v1/identity/login") { logins++; return { status: 200, headers: { "content-type": "text/html" }, body: `<script>location.replace(${JSON.stringify(`${local}/m/`)})</script>` }; }
      if (path === "/v1/identity/sessions") return json({ version: 1, items: [], primary: null, default_context: null });
      return path === "/v1/identity/me" ? problem(401, "session_not_in_set") : null;
    };
    const page = await open("/m/", '[data-testid="signin-submit"]').catch(() => null);
    await settle(3_000);
    check(`/m/ (${colorScheme}) con el conjunto vacío va al login una vez y no gira`, page && logins === 1 && (await page.locator('[data-testid="signin-submit"]').count()) === 1, { logins });
    await context.close();
  }
  {
    const { context, edge, open } = await visit(device);
    let down = true;
    edge.fail = (path) => (down && path.startsWith("/v1/identity/") ? problem(503, "unavailable") : null);
    const page = await open("/m/", '[data-testid="signin-retry"]').catch(() => null);
    const both = page && (await page.locator('[data-testid="signin-submit"]').count()) === 1;
    if (page && process.env.PHONE_SHOTS) await page.screenshot({ path: join(process.env.PHONE_SHOTS, `m-sin-respuesta-${colorScheme}.png`) });
    await settle(2_500);
    const stays = page && (await page.locator('[data-testid="signin-retry"]').count()) === 1;
    down = false;
    const back = page && (await page.waitForSelector("textarea", { timeout: 20_000 }).then(() => true, () => false));
    // Deja asentar el arranque de `/m/` (relés de máquinas) antes de cerrar el contexto; si no, `routeWebSocket` choca con `context.close()`.
    if (back) await settle(2_000);
    const openAfter = back && !page.url().includes("login");
    check(`/m/ (${colorScheme}) con identity caído ofrece reintentar y volver a entrar, y entra sola cuando vuelve`, both && stays && openAfter, { both, stays, back, url: page?.url() });
    await context.close();
  }
}
async function survives(name, arm) {
  const { context, edge, open } = await visit();
  const page = await open();
  const person = await seed(page);
  const before = edge.asked;
  arm(edge);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await settle(POLL_AND_CONFIRM_MS);
  const state = await left(page, person);
  check(name, edge.asked > before && state.open && !state.login && state.copies && state.drafts === "privado" && state.keys.length >= 7, { ...state, asked: edge.asked - before });
  await context.close();
}
async function signedOut() {
  const { context, edge, open } = await visit();
  const page = await open();
  const person = await seed(page);
  await page.click("[data-welcome-skip]", { timeout: 3_000 }).catch(() => {});
  await page.click("[data-profile-menu] button");
  edge.fail = (path) => (path === "/v1/identity/logout" ? { status: 204, headers: { "access-control-allow-origin": local, "access-control-allow-credentials": "true" } } : null);
  await page.click("[data-sign-out]");
  await login(page).catch(() => {});
  await settle(4_000);
  const state = await left(page, person);
  check("«Cerrar sesión» no deja nada en el equipo", clean(state), state);
  await context.close();
}

const once = (edge) => { let left = 1; edge.fail = (path) => (path === "/v1/identity/sessions" && left-- > 0 ? problem(401, "session_expired") : null); };
try {
  await Promise.all([
    revoked(),
    survives("un 401 pasajero no cierra ni borra", once),
    survives("un 503 de identity no cierra ni borra", (edge) => { edge.fail = (path) => (path === "/v1/identity/sessions" ? problem(503, "unavailable") : null); }),
    survives("un 401 de una organización o de su máquina no cierra ni borra", (edge) => { edge.fail = (path, context) => (context && /^\/v1\/(machines|workspaces|credits)/.test(path) ? problem(401, "session_expired") : null); }),
    signedOut(),
    opensEmpty(),
    replaced(true),
    replaced(false),
    phone(),
    phoneOpens("light"),
    phoneOpens("dark"),
  ]);
} finally {
  await browser.close();
  server.close();
}
console.log(failures.length ? `\n  session-ended: ${failures.length} fallas` : "\n  session-ended: ok");
process.exit(failures.length ? 1 : 0);
