#!/usr/bin/env node
// Gate de la segunda cuenta del navegador, en Chromium real con el borde simulado: la ventana enseña el nombre y el
// correo de la cuenta que se está viendo, y pasar a una organización suya la elige con su contexto, no con la primera.
import http from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const SKIPPED = 3;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const PARITY = join(ROOT, "scripts/verify-parity");
const DIST = process.env.SECOND_DIST ?? join(ROOT, "apps/desktop/dist-web");
let chromium;
try { ({ chromium } = createRequire(join(PARITY, "package.json"))("playwright")); }
catch { console.log("falta Playwright: npm ci en scripts/verify-parity"); process.exit(SKIPPED); }
if (!existsSync(join(DIST, "index.html"))) { console.log("falta la web compilada: pnpm -C apps/desktop web:build"); process.exit(SKIPPED); }
const { attachFixtures, handleEdgeRoute } = await import(join(PARITY, "edge-fixtures.mjs"));

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".wasm": "application/wasm" };
const server = http.createServer((req, res) => {
  const wanted = normalize(join(DIST, decodeURIComponent(req.url.split("?")[0])));
  const file = wanted.startsWith(DIST) && existsSync(wanted) && statSync(wanted).isFile() ? wanted : join(DIST, "index.html");
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const local = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});

const org = (context, id, name, personal, workspace) => ({ context, id, name, plan: personal ? "free" : "team", personal, workspace });
// La primera cuenta es la de las respuestas comunes (`edge-fixtures`), con su organización activa.
const PEOPLE = [
  { session: "fam_ana", sub: "user_ana_perez", name: "Ana Pérez", email: "ana@acme.example", orgs: [org("ctx_personal", "org_personal", "Personal", true, "801"), org("ctx_danil", "org_danil", "Norte", false, "802")] },
  { session: "fam_bea", sub: "user_bea", name: "Bea Ruiz", email: "bea@acme.example", orgs: [org("ctx_bea", "org_bea", "Bea", true, "901"), org("ctx_estudio", "org_estudio", "Estudio", false, "902")] },
];
const headers = { "content-type": "application/json", "access-control-allow-origin": local, "access-control-allow-credentials": "true", "access-control-expose-headers": "x-danil-session-applied, x-danil-session-applied-org" };

const failures = [];
const check = (name, ok, detail) => { console.log(`  ${ok ? "ok   " : "FALLA"} ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`); if (!ok) failures.push(name); };
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function open(path, expired = []) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "es-MX" });
  const page = await context.newPage();
  const seen = [];
  await page.routeWebSocket(/.*/, (ws) => ws.close());
  await attachFixtures(page);
  await page.route((url) => url.pathname.startsWith("/v1/") && url.origin !== local, (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    if (req.method() === "OPTIONS") return handleEdgeRoute(route);
    const sent = req.headers()["x-danil-session"] ?? null;
    const used = sent ?? "ctx_danil";
    const who = PEOPLE.find((a) => a.orgs.some((o) => o.context === used));
    const at = who?.orgs.find((o) => o.context === used);
    seen.push({ method: req.method(), path: p, sent, body: req.postData() });
    const json = (body) => route.fulfill({ status: 200, headers: { ...headers, ...(sent && at ? { "x-danil-session-applied": sent, "x-danil-session-applied-org": at.id } : {}) }, body: JSON.stringify(body) });
    if (sent && expired.includes(sent)) return route.fulfill({ status: 401, headers: { ...headers, "content-type": "application/problem+json" }, body: JSON.stringify({ code: "session_expired" }) });
    const contexts = (a, more = () => ({})) => a.orgs.map((o) => ({ context_id: o.context, org: o.id, org_name: o.name, plan: o.plan, personal: o.personal, role: "owner", ...more(o) }));
    if (p === "/v1/identity/sessions") return json({ version: 1, items: PEOPLE.map((a) => ({ session_id: a.session, sub: a.sub, email: a.email, contexts: contexts(a) })), primary: "fam_ana", default_context: "ctx_danil" });
    if (p === "/v1/identity/sessions/catalog") return json({ version: 1, items: PEOPLE.map((a) => ({ session_id: a.session, sub: a.sub, email: a.email, contexts: contexts(a, (o) => ({ status: "active", catalog_state: "listed", workspaces: [{ account_id: o.workspace, engine_workspace_id: `ws_${o.workspace}`, name: `Taller ${o.name}`, role: "owner" }] })) })) });
    const organizations = who?.orgs.map((o) => ({ id: o.id, name: o.name, plan: o.plan, role: "owner", type: o.personal ? "personal" : "team" })) ?? [];
    if (p === "/v1/identity/me") return json({ id: who.sub, name: who.name, email: who.email, workspace: null, organizations, active_organization_id: at.id, welcome_seen_at: "2027-01-01T00:00:00Z" });
    if (p === "/v1/identity/organizations/select") return json({ organization: organizations.find((o) => o.id === JSON.parse(req.postData()).organization_id) ?? null, workspace: null });
    if (who?.sub === "user_bea") return json({ items: [] });
    return handleEdgeRoute(route);
  });
  await page.goto(local + path, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("[data-workspace-column]", { timeout: 30_000 });
  await settle(3_000);
  await page.click("[data-welcome-skip]", { timeout: 1_000 }).catch(() => {});
  /** Configuración › Cuenta: ahí se enseña quién es la persona. */
  const profile = async () => { await page.getByRole("button", { name: "Configuración" }).first().click({ timeout: 5_000 }).catch(() => {}); await page.getByText("Ir a Cuenta").click({ timeout: 5_000 }).catch(() => {}); await settle(1_500); return page.evaluate(() => document.body.innerText); };
  return { context, page, seen, profile };
}

async function shows() {
  const v = await open("/");
  await v.page.locator('[aria-label*="Taller Estudio"]').first().click({ timeout: 5_000 }).catch(() => {});
  await settle(2_000);
  const text = await v.profile();
  if (process.env.SECOND_SHOTS) await v.page.screenshot({ path: join(process.env.SECOND_SHOTS, "segunda-cuenta.png") });
  check("Configuración › Cuenta con la segunda cuenta abierta enseña su nombre y su correo, no los de la primera", text.includes("Bea Ruiz") && !text.includes("Ana Pérez"), { bea: text.includes("Bea Ruiz"), ana: text.includes("Ana Pérez"), me: v.seen.filter((s) => s.path === "/v1/identity/me").map((s) => s.sent) });
  await v.context.close();
}
async function switches() {
  const v = await open("/");
  await v.page.locator('[aria-label*="Taller Estudio"]').first().click({ timeout: 5_000 }).catch(() => {});
  await settle(3_000);
  const selected = v.seen.filter((s) => s.path === "/v1/identity/organizations/select").map((s) => [s.sent, JSON.parse(s.body).organization_id]);
  check("pasar a la organización de la segunda cuenta la elige con su contexto", selected.length === 1 && selected[0][0] === "ctx_estudio" && selected[0][1] === "org_estudio", selected);
  await v.context.close();
}
async function oneExpired() {
  const v = await open("/", ["ctx_bea"]);
  const kept = await v.page.locator('[aria-label*="Taller Estudio"]').count();
  const text = await v.page.evaluate(() => document.body.innerText);
  check("una organización vencida de la segunda cuenta no esconde las demás", kept > 0 && !text.includes("Vuelve a iniciar sesión"), { kept, text: text.slice(0, 200), me: v.seen.filter((s) => s.path === "/v1/identity/me").map((s) => s.sent) });
  await v.context.close();
}
try { await Promise.all([shows(), switches(), oneExpired()]); } finally { await browser.close(); server.close(); }
if (failures.length) { console.log(`\n${failures.length} fallan`); process.exit(1); }
console.log("\nsegunda cuenta: ok");
