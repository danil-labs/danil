#!/usr/bin/env node
// Gate de `/billing` con dos cuentas en el navegador, en Chromium real y con el borde y Stripe simulados: lo que se
// enseña y lo que se cobra es siempre de la organización pedida, y si ninguna cuenta la tiene no se enseña ni se cobra nada.
// El borde simulado responde como el real: el contexto elige la organización; sin él, la de omisión de la primera cuenta.
// Un contexto vencido sigue en el conjunto y nombrarlo es 401; `POST /contexts` lo renueva o pide otro login (SSO, MFA).
// `BILLING_SHOTS=<carpeta>` guarda las pantallas en claro y oscuro.
import http from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const SKIPPED = 3;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const PARITY = join(ROOT, "scripts/verify-parity");
const DIST = join(ROOT, "apps/desktop/dist-web");
let chromium;
try { ({ chromium } = createRequire(join(PARITY, "package.json"))("playwright")); }
catch { console.log("falta Playwright: npm ci en scripts/verify-parity"); process.exit(SKIPPED); }
if (!existsSync(join(DIST, "index.html"))) { console.log("falta la web compilada: pnpm -C apps/desktop web:build"); process.exit(SKIPPED); }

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

const org = (context, id, name, plan, personal = false) => ({ context, id, name, plan, personal });
const ANA = { session: "fam_ana", sub: "user_ana", name: "Ana Pérez", email: "ana@acme.example", orgs: [org("ctx_ana", "org_ana", "Ana", "free", true), org("ctx_norte", "org_norte", "Norte", "enterprise"), org("ctx_acme_ana", "org_acme", "Acme", "pro")] };
const BEA = { session: "fam_bea", sub: "user_bea", name: "Bea Ruiz", email: "bea@acme.example", orgs: [org("ctx_bea", "org_bea", "Bea", "free", true), org("ctx_sur", "org_sur", "Sur", "free"), org("ctx_taller", "org_taller", "Taller", "pro"), org("ctx_acme_bea", "org_acme", "Acme", "pro")] };
const LINK = `plnk_${"a".repeat(32)}`;
const PAY = "https://checkout.stripe.com/c/pay/cs_test_1";
const PORTAL = "https://billing.stripe.com/p/session/test_1";
const mxn = (credits) => ({ currency: "MXN", amount_micro: String(credits * 1_000_000) });
const CATALOG = {
  catalog_version: 5,
  plans: [["free", false, null], ["pro", true, mxn(599)], ["team", true, mxn(1999)], ["enterprise", false, null]].map(([plan_key, sellable, price]) => ({ plan_key, sellable, price })),
  credit_packs: [{ pack_id: "pack_100", sellable: true, credits: mxn(100) }],
};

async function visit(path, { people = [ANA, BEA], active = "ctx_norte", colorScheme = "light", linkOrg = "org_taller", expired = [], interactive = false, unopened = [] } = {}) {
  people = structuredClone(people);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "es-MX", colorScheme });
  const state = { active, seen: [], stripe: [], checkout: null };
  const headers = { "access-control-allow-origin": local, "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type, idempotency-key, x-csrf-token, x-danil-csrf, x-danil-session, x-request-id", "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE", "access-control-expose-headers": "x-danil-session-applied, x-danil-session-applied-org" };
  await context.routeWebSocket(/.*/, (ws) => ws.close());
  // Stripe: anota a dónde se llegó y devuelve a la app como lo hace treasury (pagos a `/`, portal a `/billing`).
  await context.route(/^https:\/\/(checkout|billing)\.stripe\.com\//, (route) => {
    state.stripe.push(route.request().url());
    const back = route.request().url() === PORTAL ? "/billing" : state.checkout?.link ? `/billing?payment_link=${LINK}&result=success` : state.checkout?.plan ? "/?checkout=bchk_0000000000000001&result=success" : "/billing";
    return route.fulfill({ status: 200, contentType: "text/html", body: `<script>location.replace(${JSON.stringify(local + back)})</script>` });
  });
  await context.route((url) => url.pathname.startsWith("/v1/") && url.origin !== local, (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname.slice(4);
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const sent = req.headers()["x-danil-session"] ?? null;
    // Persona recién registrada: identity abre su organización personal en la primera llamada sin contexto.
    if (!sent && p.startsWith("identity/") && !/sessions|csrf/.test(p)) unopened = [];
    const used = sent ?? state.active;
    const who = people.find((a) => a.orgs.some((o) => o.context === used));
    const at = who?.orgs.find((o) => o.context === used);
    state.seen.push({ method: req.method(), path: p, sent, org: at?.id, body: req.postData() });
    const json = (body, status = 200) => route.fulfill({ status, headers: { ...headers, "content-type": "application/json", ...(at ? { "x-danil-session-applied": used, "x-danil-session-applied-org": at.id } : {}) }, body: JSON.stringify(body) });
    const no = (status, code) => route.fulfill({ status, headers: { ...headers, "content-type": "application/problem+json" }, body: JSON.stringify({ code }) });
    if (p === "identity/csrf") return json({ csrf_token: "t" });
    if (p === "capabilities") return json({ version: 1, items: [{ name: "identity.organizations", version: 1, status: "available", state: "available", available: true }], capabilities: [{ name: "identity.organizations", version: 1, status: "available" }] });
    const contexts = (a, more) => a.orgs.filter((o) => more || !unopened.includes(o.id)).map((o) => ({ context_id: unopened.includes(o.id) ? null : o.context, org: o.id, org_name: o.name, plan: o.plan, personal: o.personal, role: "owner", ...more }));
    if (p === "identity/sessions") return json({ version: 1, items: people.map((a) => ({ session_id: a.session, sub: a.sub, email: a.email, contexts: contexts(a) })), primary: people[0].session, default_context: state.active });
    if (p === "identity/sessions/catalog") return json({ version: 1, items: people.map((a) => ({ session_id: a.session, sub: a.sub, email: a.email, contexts: contexts(a, { status: "active", catalog_state: "listed", workspaces: [] }) })) });
    if (p === "identity/contexts") {
      const { organization, session_id } = JSON.parse(req.postData());
      const renewed = people.find((a) => a.session === session_id)?.orgs.find((o) => o.id === organization);
      if (interactive || !renewed) return no(409, "organization_auth_required");
      renewed.context += "_2";
      return json({ context_id: renewed.context, org: organization }, 201);
    }
    if (sent && expired.includes(sent)) return no(401, "session_expired");
    if (!at || (unopened.includes(at.id))) return no(401, "session_not_in_set");
    const organizations = who.orgs.map((o) => ({ id: o.id, name: o.name, plan: o.plan, role: "owner", type: o.personal ? "personal" : "team" }));
    if (p === "identity/me") return json({ id: who.sub, name: who.name, email: who.email, workspace: null, organizations, active_organization_id: at.id, welcome_seen_at: "2027-01-01T00:00:00Z" });
    if (p === "identity/organizations") return json({ items: organizations, active_organization_id: at.id });
    if (p === "identity/organizations/select") { const wanted = organizations.find((o) => o.id === JSON.parse(req.postData()).organization_id); unopened = unopened.filter((id) => id !== wanted?.id); return wanted ? json({ organization: wanted, workspace: null }) : no(404, "organization_not_found"); }
    if (p === "billing/catalog") return json(CATALOG);
    if (p === "billing/organization") return json({ organization_id: at.id, plan_key: at.plan, state: "active", payer: { is_you: true } });
    if (p === "credits/balance") return json({ organization_id: at.id, balance: mxn(at.id.length), available: mxn(at.id.length), included: mxn(0), gift: mxn(0), purchased: mxn(0) });
    if (p === "credits/transactions") return json({ items: [], next_cursor: null });
    const page = { checkout_id: "bchk_0000000000000001", state: "open", url: PAY };
    if (p === "billing/checkout-sessions") { state.checkout = { plan: true, org: at.id }; return json(page, 201); }
    if (p === "billing/checkout-sessions/bchk_0000000000000001") return state.checkout?.org === at.id ? json({ checkout_id: page.checkout_id, kind: "plan", state: "active", terminal: true, url: null, expires_at: null, organization_id: at.id }) : no(404, "not_found");
    if (p === "credits/purchases") { state.checkout = { org: at.id }; return json({ purchase_id: "cpur_1", state: "open", url: PAY }, 201); }
    if (p === "billing/portal-sessions") return json({ url: PORTAL }, 201);
    // Como treasury: la organización es la del link y la persona tiene que administrarla.
    if (p.startsWith(`billing/payment-links/${LINK}`)) {
      if (!who.orgs.some((o) => o.id === linkOrg)) return no(404, "not_found");
      if (p.endsWith("/checkout")) { state.checkout = { link: true, org: linkOrg }; return json(page, 201); }
      return json({ payment_link_id: LINK, organization_id: linkOrg, plan_key: "team", price: mxn(1999), state: state.checkout ? "paid" : "open", expires_at: "2099-01-01T00:00:00Z" });
    }
    return json({ items: [] });
  });
  const page = await context.newPage();
  await page.goto(local + path, { waitUntil: "domcontentloaded" });
  // Al pagar la página navega: leer en ese momento no es un fallo, es que aún no hay texto.
  const text = () => page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
  // Se sondea desde fuera: la CSP de la página no deja evaluar dentro (`waitForFunction`).
  const says = async (words) => { for (let i = 0; i < 150; i++) { if ((await text()).includes(words)) return true; await settle(100); } return false; };
  const press = (name) => page.getByRole("button", { name, exact: true }).first().click({ timeout: 15_000 }).then(() => true, () => false);
  /** Lo que mueve dinero o lo enseña, con la organización a la que le tocó. */
  const money = () => state.seen.filter((s) => /^(billing|credits)\//.test(s.path) && s.path !== "billing/catalog");
  const writes = () => money().filter((s) => s.method !== "GET");
  return { context, page, state, text, says, press, money, writes };
}
const failures = [];
const check = (name, ok, detail) => { console.log(`  ${ok ? "ok   " : "FALLA"} ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`); if (!ok) failures.push(name); };
const brief = (v) => v.money().map((s) => [s.method, s.path, s.sent, s.org]);
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const all = (list, id) => list.length > 0 && list.every((s) => s.org === id);
const arrives = async (v, url) => { for (let i = 0; i < 150 && !v.state.stripe.includes(url); i++) await settle(100); return v.state.stripe.includes(url); };
const shot = (v, name) => (process.env.BILLING_SHOTS ? v.page.screenshot({ path: join(process.env.BILLING_SHOTS, `${name}.png`), fullPage: true }) : null);

const scenarios = {
  async upgrade() {
    const v = await visit("/billing?org=org_sur");
    const shown = await v.says("Tu plan: Free");
    await settle(500);
    await shot(v, "dos-cuentas-claro");
    check("la organización de la segunda cuenta enseña su plan, no el de la primera", shown && all(v.money(), "org_sur"), { text: (await v.text()).slice(0, 200), calls: brief(v) });
    // Otra pestaña cambia la organización por omisión justo antes de pagar.
    v.state.active = "ctx_ana";
    await v.press("Elegir plan");
    await v.press("Continuar al pago");
    const paid = await arrives(v, PAY);
    await settle(4_000);
    check("comprar un plan se cobra a la organización que se ve, aunque otra pestaña cambie la de omisión", paid && all(v.writes(), "org_sur"), brief(v));
    const after = v.money().slice(v.money().findIndex((s) => s.method !== "GET") + 1);
    check("al volver del pago se lee el checkout con la organización que pagó", all(after, "org_sur") && after.some((s) => s.path.startsWith("billing/checkout-sessions/")), brief(v));
    await v.context.close();
  },
  async credits() {
    const v = await visit("/billing?org=org_taller");
    const shown = await v.says("Tu plan: Pro");
    await v.press("Comprar créditos");
    const paid = await arrives(v, PAY);
    check("comprar créditos se cobra a la organización pedida", shown && paid && v.writes().some((s) => s.path === "credits/purchases") && all(v.writes(), "org_taller"), brief(v));
    await v.context.close();
  },
  async portal() {
    const v = await visit("/billing?org=org_taller");
    await v.says("Tu plan: Pro");
    await v.press("Administrar suscripción");
    const opened = await arrives(v, PORTAL);
    await settle(3_000);
    const back = await v.says("Tu plan: Pro");
    check("el portal se abre para la organización pedida y al volver se sigue viendo esa", opened && back && all(v.writes(), "org_taller") && all(v.money(), "org_taller") && v.money().filter((s) => s.path === "billing/organization").length > 1, brief(v));
    await v.context.close();
  },
  async stranger() {
    for (const colorScheme of ["light", "dark"]) {
      for (const [name, options] of [["una cuenta", { people: [ANA] }], ["dos cuentas", {}]]) {
        const v = await visit("/billing?org=org_ajena", { ...options, colorScheme });
        const asked = await v.says("La cuenta con la que entraste no tiene esa organización");
        await settle(1_000);
        const link = await v.page.locator('a[href*="/v1/identity/login"]').first().getAttribute("href").catch(() => null);
        const text = await v.text();
        await shot(v, `organizacion-ajena-${name.replace(" ", "-")}-${colorScheme}`);
        check(`organización que ninguna cuenta tiene (${name}, ${colorScheme}): pide entrar y no lee ni cobra nada`, asked && !!link?.includes("add") && !text.includes("Tu plan") && !v.money().length, { link, calls: brief(v), text: text.slice(0, 200) });
        await v.context.close();
      }
    }
  },
  async shared() {
    const v = await visit("/billing?org=org_acme&account=user_bea");
    await v.says("Tu plan: Pro");
    await settle(500);
    check("dos cuentas en la misma organización: manda la que dice la dirección", v.money().length > 0 && v.money().every((s) => s.sent === "ctx_acme_bea"), brief(v));
    await v.context.close();
  },
  async link() {
    const v = await visit(`/billing?payment_link=${LINK}`);
    await v.press("Pagar con tarjeta");
    const paid = await arrives(v, PAY);
    check("el link de pago se paga con la cuenta que administra su organización", paid && v.writes().length === 1 && v.writes()[0].sent?.startsWith("ctx_") && BEA.orgs.some((o) => o.context === v.writes()[0].sent), brief(v));
    await v.context.close();
    const other = await visit(`/billing?payment_link=${LINK}`, { people: [ANA] });
    const missing = await other.page.locator('a[href*="/v1/identity/login"]').first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
    await shot(other, "link-sin-cuenta");
    check("un link de pago que ninguna cuenta administra no se puede pagar y ofrece entrar", missing && !other.writes().length && !(await other.text()).includes("Pagar con tarjeta"), brief(other));
    await other.context.close();
  },
  async expired() {
    const v = await visit("/billing?org=org_norte", { people: [ANA], expired: ["ctx_norte"] });
    const shown = await v.says("Tu plan: Enterprise");
    check("una organización con la sesión vencida se renueva sola, sin pedir entrar", shown && v.money().some((s) => s.sent === "ctx_norte_2"), { calls: brief(v), text: (await v.text()).slice(0, 200) });
    await v.context.close();
    const locked = await visit("/billing?org=org_norte", { people: [ANA], expired: ["ctx_norte"], interactive: true });
    const link = await locked.page.locator('a[href*="/v1/identity/login"]').first().getAttribute("href", { timeout: 15_000 }).catch(() => null);
    check("si la organización pide otro login, se entra directo a esa", !!link?.includes("org_norte") && !(await locked.text()).includes("Tu plan"), { link });
    await locked.context.close();
    // Lo que deja ese login: otra sesión de la misma persona, con la vencida todavía en el conjunto.
    const again = { ...ANA, session: "fam_ana_2", orgs: [org("ctx_norte_nuevo", "org_norte", "Norte", "enterprise")] };
    const back = await visit("/billing?org=org_norte", { people: [ANA, again], expired: ["ctx_norte"], interactive: true });
    const entered = await back.says("Tu plan: Enterprise");
    check("al volver de entrar se usa la sesión nueva y no vuelve a pedirla", entered && back.money().some((s) => s.sent === "ctx_norte_nuevo"), { calls: brief(back), text: (await back.text()).slice(0, 200) });
    await back.context.close();
  },
  async unopened() {
    const v = await visit("/billing?org=org_taller", { unopened: ["org_taller"] });
    const shown = await v.says("Tu plan: Pro");
    await settle(500);
    check("una organización de la segunda cuenta que aún no se había abierto se abre y se enseña", shown && all(v.money(), "org_taller"), { calls: brief(v), text: (await v.text()).slice(0, 200) });
    await v.context.close();
  },
  async newcomer() {
    const free = { ...ANA, orgs: [org("ctx_ana", "org_ana", "Ana", "free", true)] };
    const v = await visit("/billing", { people: [free], active: "ctx_ana", unopened: ["org_ana"] });
    await v.says("Tu plan: Free");
    await v.press("Elegir plan");
    await v.press("Continuar al pago");
    const paid = await arrives(v, PAY);
    check("una persona recién registrada puede comprar Pro sin recargar", paid && all(v.writes(), "org_ana"), { calls: brief(v), text: (await v.text()).slice(0, 300) });
    await v.context.close();
  },
  async unasked() {
    const v = await visit("/billing");
    const shown = await v.says("Tu plan: Enterprise");
    check("con dos cuentas y sin pedir nada, se dice con qué cuenta se está viendo", shown && (await v.text()).includes("Norte · ana@acme.example"), (await v.text()).slice(0, 200));
    await v.context.close();
  },
  async alone() {
    const v = await visit("/billing", { people: [ANA] });
    const shown = await v.says("Tu plan: Enterprise");
    await settle(500);
    check("con una sola cuenta y sin pedir nada, la organización activa de siempre", shown && all(v.money(), "org_norte"), brief(v));
    await v.context.close();
  },
};
try {
  const only = process.env.ONLY?.split(",");
  await Promise.all(Object.entries(scenarios).filter(([name]) => !only || only.includes(name)).map(([, run]) => run()));
} finally { await browser.close(); server.close(); }
if (failures.length) { console.log(`\n${failures.length} fallan`); process.exit(1); }
console.log("\n/billing cobra siempre a la organización pedida");
