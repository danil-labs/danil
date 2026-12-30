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
const CODE = "DANIL-AB12-CD34";
const COMPANY = "org_empresa";
const AGREEMENT = { plan_key: "enterprise", members: 10, monthly_credits_micro: "2000000000", machine: { count: 1, ram_mib: 8192, vcpu: 2, disk_gib: 120 }, duration_months: 6, price: { currency: "MXN", amount_micro: "10000000000", period: "month" }, discount: { percent: 100, months: 6 }, due_today: { currency: "MXN", amount_micro: "0" }, at_end: "ends", payment_method: "external_contract" };
const PAY = "https://checkout.stripe.com/c/pay/cs_test_1";
const PORTAL = "https://billing.stripe.com/p/session/test_1";
const mxn = (credits) => ({ currency: "MXN", amount_micro: String(credits * 1_000_000) });
const CATALOG = {
  catalog_version: 5,
  plans: [["free", false, null], ["pro", true, mxn(599)], ["team", true, mxn(1999)], ["enterprise", false, null]].map(([plan_key, sellable, price]) => ({ plan_key, sellable, price })),
  credit_packs: [{ pack_id: "pack_100", sellable: true, credits: mxn(100) }],
};

const leaked = [];
/** Abre la página del código y lo escribe, como quien lo recibió. */
async function redeem({ code = CODE, ...options }) {
  const v = await visit("/billing?agreement=1", options);
  await enterCode(v, code);
  return v;
}
async function enterCode(v, code = CODE) {
  const field = v.page.getByLabel(/^(Código de Enterprise|Enterprise code)$/);
  await field.fill(code, { timeout: 15_000 });
  await field.press("Enter");
}
async function visit(path, { people = [ANA, BEA], active = "ctx_norte", colorScheme = "light", linkOrg = "org_taller", expired = [], interactive = false, unopened = [], lang = "es-MX", width = 1280, agreement = null } = {}) {
  people = structuredClone(people);
  const context = await browser.newContext({ viewport: { width, height: agreement ? 1500 : 900 }, locale: lang, colorScheme });
  // `agreement`: `state`, `terms`, `owner` (la única cuenta que lo ve), `late` (intentos hasta que la empresa se puede abrir), `lost` (la respuesta de aceptar se pierde), `busy` (cuántas veces contesta 429).
  const state = { active, seen: [], stripe: [], checkout: null, people, agreement: agreement && { state: "open", late: 0, busy: 0, ...agreement } };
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
    // El login del borde: entra la persona que toque y se vuelve a la raíz, como WorkOS.
    if (p === "identity/login") { people = state.people = structuredClone(state.arriving ?? people); return route.fulfill({ status: 200, contentType: "text/html", body: `<script>location.replace(${JSON.stringify(local + "/")})</script>` }); }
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
    if (!people.length && p !== "capabilities") return no(401, "no_session");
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
    if (p === "identity/organizations/select") { const wanted = organizations.find((o) => o.id === JSON.parse(req.postData()).organization_id); unopened = unopened.filter((id) => id !== wanted?.id); if (wanted?.id === COMPANY && state.agreement.late-- > 0) return no(404, "organization_not_found"); return wanted ? json({ organization: wanted, workspace: null }) : no(404, "organization_not_found"); }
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
    // Como treasury: un código de otro correo o ya usado por otra persona no se distingue de uno que no existe.
    if (p.startsWith("billing/agreement-codes/")) {
      const at = state.agreement;
      const { code, organization_name } = JSON.parse(req.postData());
      if (at && at.busy-- > 0) return no(429, "workspace_rate_limited");
      if (code !== CODE) return no(404, "agreement_code_not_found");
      if (!at || (at.owner && at.owner !== who.sub)) return no(404, "agreement_code_not_found");
      const mine = () => ({ code: CODE, state: at.state, code_expires_at: "2027-01-31T18:00:00Z", agreement: { ...AGREEMENT, ...at.terms }, organization_id: at.state === "redeemed" ? COMPANY : null, ends_at: at.state === "redeemed" ? "2027-07-01T18:00:00Z" : null });
      if (p.endsWith("/lookup")) return json(mine());
      if (at.state !== "open") return no(409, `agreement_code_${at.state}`);
      at.state = "redeemed"; at.owner = who.sub;
      who.orgs.push(org("ctx_empresa", COMPANY, organization_name, "enterprise"));
      return at.lost ? route.abort("connectionreset") : json({ organization_id: COMPANY, state: "active", ends_at: "2027-07-01T18:00:00Z" }, 201);
    }
    return json({ items: [] });
  });
  const page = await context.newPage();
  // El código de Enterprise no puede ir en ninguna dirección: quedaría en los registros.
  page.on("request", (req) => { if (req.url().toUpperCase().includes(CODE)) leaked.push(req.url()); });
  page.on("framenavigated", (frame) => { if (frame.url().toUpperCase().includes(CODE)) leaked.push(frame.url()); });
  await page.goto(local + path, { waitUntil: "domcontentloaded" });
  // Al pagar la página navega: leer en ese momento no es un fallo, es que aún no hay texto.
  const text = () => page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
  // Se sondea desde fuera: la CSP de la página no deja evaluar dentro (`waitForFunction`).
  const says = async (words) => { for (let i = 0; i < 150; i++) { if ((await text()).includes(words)) return true; await settle(100); } return false; };
  const press = (name) => page.getByRole("button", { name, exact: true }).first().click({ timeout: 15_000 }).then(() => true, () => false);
  /** Lo que mueve dinero o lo enseña, con la organización a la que le tocó. */
  const money = () => state.seen.filter((s) => /^(billing|credits)\//.test(s.path) && s.path !== "billing/catalog");
  const writes = () => money().filter((s) => s.method !== "GET" && !s.path.endsWith("/lookup"));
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
  /** El convenio gratis, de punta a punta: qué incluye, nombre, aceptar y la empresa abierta, sin hablar de cobro. */
  async agreement() {
    const words = { "es-MX": { name: "Nombre de tu empresa", accept: "Aceptar y activar", months: "6 meses", free: "Gratis", money: /tarjeta|cobr|pag[ao]|factur/i, done: "Tu empresa ya está en Danil" }, "en-US": { name: "Company name", accept: "Accept and activate", months: "6 months", free: "Free", money: /\bcard\b|charged|\bpay|billing/i, done: "Your company is now on Danil" } };
    for (const [lang, colorScheme, width] of [["es-MX", "light", 1280], ["en-US", "dark", 1280], ["es-MX", "dark", 390], ["en-US", "light", 320]]) {
      const w = words[lang];
      const v = await redeem({ people: [ANA], agreement: { late: 1 }, lang, colorScheme, width });
      const shown = await v.says(w.accept);
      const text = await v.text();
      const wide = await v.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await shot(v, `convenio-gratis-${lang}-${width}`);
      check(`código de Enterprise gratis (${lang}, ${width}): dice qué incluye y no habla de pagar`, shown && [w.free, w.months, "10", "2,000", "8 GB", "120 GB"].every((s) => text.includes(s)) && !w.money.test(text) && wide <= 0, { text, wide });
      await v.press(w.accept);
      check(`sin nombre no se acepta (${lang}, ${width})`, !v.writes().length && await v.page.locator("[data-field-error]").count() === 1, brief(v));
      if (width === 390) await shot(v, "convenio-sin-nombre");
      await v.page.getByLabel(w.name).fill("  Acme  ");
      await v.press(w.accept);
      const entered = await v.says(w.done);
      await settle(300);
      await shot(v, `convenio-abierto-${lang}-${width}`);
      const [sent, ...more] = v.writes();
      check(`aceptar crea una sola empresa y la abre (${lang}, ${width})`, entered && !more.length && sent?.body === JSON.stringify({ code: CODE, organization_name: "Acme", accepted: true }) && v.state.seen.at(-1).sent === "ctx_empresa", { calls: brief(v), last: v.state.seen.at(-1), url: v.page.url(), text: (await v.text()).slice(0, 300) });
      await v.context.close();
    }
  },
  async agreement_price() {
    const v = await redeem({ code: CODE.toLowerCase(), people: [ANA], agreement: { terms: { price: { currency: "MXN", amount_micro: "10000000000", period: "month", plus_tax: true }, discount: { percent: 100, months: 3 }, machine: { count: 2, ram_mib: 16384, vcpu: 4, disk_gib: 200 } } } });
    await v.says("Aceptar y activar");
    const text = await v.text();
    await shot(v, "convenio-con-precio");
    check("con precio, dice cuánto cuesta cada tramo y que aquí no hace falta tarjeta", ["Gratis por 3 meses", "Después, $10,000 MXN al mes + IVA", "Aquí no necesitas tarjeta", "2, cada uno con 16 GB"].every((s) => text.includes(s)), text);
    await v.context.close();
    const yearly = await redeem({ people: [ANA], agreement: { terms: { discount: null, duration_months: 12, price: { currency: "MXN", amount_micro: "120000000000", period: "year" } } } });
    check("un precio por año se dice por año, y sin IVA si el convenio no lo dice", await yearly.says("$120,000 MXN al año") && !(await yearly.text()).includes("IVA"), await yearly.text());
    await yearly.context.close();
    // El primer convenio real: sin créditos, cada quien con su cuenta de IA.
    for (const [lang, width, words] of [["es-MX", 1280, ["No incluidos", "sus propias cuentas de IA"]], ["en-US", 320, ["Not included", "its own AI accounts"]]]) {
      const none = await redeem({ people: [ANA], lang, width, agreement: { terms: { monthly_credits_micro: "0" } } });
      await none.says(words[0]);
      const said = await none.text();
      await shot(none, `convenio-sin-creditos-${lang}`);
      check(`sin créditos dice «no incluidos», nunca 0 (${lang})`, words.every((s) => said.includes(s)) && !/\b0 (al mes|a month)/.test(said), said);
      await none.context.close();
    }
    const odd = await redeem({ people: [ANA], agreement: { terms: { at_end: "renews" } } });
    await odd.says("No pudimos completar la solicitud");
    check("un convenio que la página no sabe explicar no se puede aceptar", !(await odd.text()).includes("Aceptar y activar"), await odd.text());
    await odd.context.close();
  },
  /** La respuesta se pierde, la empresa tarda o se recarga a la mitad: se retoma y no se crea otra. */
  async agreement_resume() {
    const v = await redeem({ people: [ANA], agreement: { lost: true, late: 2 } });
    await v.says("Aceptar y activar");
    await v.page.getByLabel("Nombre de tu empresa").fill("Acme");
    await v.press("Aceptar y activar");
    const opening = await v.says("La estamos abriendo") && (await v.text()).includes("1 de julio de 2027");
    await shot(v, "convenio-abriendo");
    await v.page.reload({ waitUntil: "domcontentloaded" });
    const entered = await v.says("Tu empresa ya está en Danil");
    check("si la respuesta se pierde y se recarga, entra a la empresa sin aceptar otra vez", opening && entered && v.writes().length === 1, { calls: brief(v), text: (await v.text()).slice(0, 300) });
    await v.context.close();
  },
  async agreement_closed() {
    for (const [name, agreement, words] of [["vencido", { state: "expired" }, "Este código venció"], ["anulado", { state: "revoked" }, "Este código se anuló"], ["de-otro-correo", { owner: "user_bea" }, "No encontramos este código"], ["inexistente", null, "No encontramos este código"]]) {
      const v = await redeem({ people: [ANA], agreement, width: name === "anulado" ? 390 : 1280, colorScheme: name === "vencido" ? "dark" : "light" });
      const shown = await v.says(words);
      await shot(v, `convenio-${name}`);
      check(`código ${name}: lo dice, da el contacto y no deja aceptar`, shown && (await v.text()).includes("hola@danil.ai") && !v.writes().length && !(await v.text()).includes("Aceptar y activar"), await v.text());
      // Volver a la página en la misma pestaña no puede dejar a nadie en el código viejo.
      await v.page.goto(v.page.url(), { waitUntil: "domcontentloaded" });
      await v.says(words);
      await v.press("Escribir otro código");
      check(`código ${name}: se puede escribir otro`, await v.says("Código de Enterprise"), await v.text());
      await v.context.close();
    }
    const v = await redeem({ code: "no-es-un-codigo", people: [ANA] });
    const shown = await v.says("Revisa el código");
    await shot(v, "convenio-codigo-mal");
    check("algo que no es un código no llega al servidor", shown && !v.money().length, brief(v));
    await v.context.close();
    // Se anuló con la página abierta: aceptar enseña el estado nuevo, no un error.
    const late = await redeem({ people: [ANA], agreement: {} });
    await late.says("Aceptar y activar");
    late.state.agreement.state = "revoked";
    await late.page.getByLabel("Nombre de tu empresa").fill("Acme");
    await late.press("Aceptar y activar");
    check("anulado con la página abierta: aceptar dice que se anuló", await late.says("Este código se anuló"), await late.text());
    await late.context.close();
  },
  /** Demasiados intentos, un código equivocado y el que se escribió donde van los de descuento. */
  async agreement_retry() {
    const busy = await redeem({ people: [ANA], agreement: { busy: 1 } });
    const waits = await busy.says("Reintentar");
    await shot(busy, "convenio-demasiados-intentos");
    const promised = (await busy.text()).includes("a intentar solos");
    await busy.press("Reintentar");
    check("con demasiados intentos se puede reintentar", waits && !promised && await busy.says("Aceptar y activar"), await busy.text());
    busy.state.agreement.busy = 1;
    const reads = () => busy.state.seen.filter((s) => s.path.endsWith("/lookup")).length;
    const before = reads();
    await busy.page.getByLabel("Nombre de tu empresa").fill("Acme");
    await busy.press("Aceptar y activar");
    await settle(1_500);
    check("un 429 al aceptar no provoca otra consulta", reads() === before && busy.writes().length === 1, brief(busy));
    await busy.context.close();
    const wrong = await redeem({ code: "DANIL-ZZ99-ZZ99", people: [ANA], agreement: {} });
    const missing = await wrong.says("No encontramos este código");
    await wrong.press("Escribir otro código");
    await enterCode(wrong);
    check("con un código equivocado se puede escribir otro", missing && await wrong.says("Aceptar y activar"), await wrong.text());
    await wrong.context.close();
  },
  async agreement_accounts() {
    const v = await visit("/billing?agreement=1", { people: [], agreement: {} });
    v.state.arriving = [ANA];
    const asked = await v.says("Inicia sesión o crea tu cuenta para usar tu código de Enterprise");
    await shot(v, "convenio-sin-sesion");
    await v.page.locator('a[href*="/v1/identity/login"]').first().click();
    const back = await v.says("Código de Enterprise");
    await shot(v, "convenio-pide-codigo");
    await enterCode(v);
    check("sin sesión, entra, escribe el código y ve lo que incluye", asked && back && await v.says("Aceptar y activar"), { url: v.page.url(), text: (await v.text()).slice(0, 200) });
    await v.context.close();
    const two = await redeem({ agreement: {} });
    await two.says("Aceptar y activar");
    await shot(two, "convenio-dos-cuentas");
    await two.page.getByRole("button", { name: /^Cuenta a cargo/ }).click();
    await settle(400);
    await shot(two, "convenio-dos-cuentas-abierto");
    await two.page.getByRole("menuitem", { name: BEA.email }).click();
    await settle(1_500);
    await two.says("Aceptar y activar");
    await two.page.getByLabel("Nombre de tu empresa").fill("Acme");
    await two.press("Aceptar y activar");
    check("con dos cuentas, la empresa queda en la que se eligió", await two.says("Tu empresa ya está en Danil") && two.state.agreement.owner === BEA.sub, brief(two));
    await two.context.close();
    const bound = await redeem({ agreement: { owner: BEA.sub } });
    check("con dos cuentas, un código atado a la segunda se abre con ella", await bound.says("Aceptar y activar") && (await bound.page.getByRole("button", { name: /^Cuenta a cargo/ }).innerText()).trim() === BEA.email, brief(bound));
    await bound.context.close();
    // «Usar otra cuenta» teniendo una fijada: al volver manda la nueva, con el mismo código y también al recargar.
    const added = await redeem({ people: [ANA], agreement: {} });
    await added.says("Aceptar y activar");
    added.state.arriving = [ANA, BEA];
    await added.page.getByRole("link", { name: "Usar otra cuenta" }).click();
    const owner = async () => (await added.page.getByRole("button", { name: /^Cuenta a cargo/ }).innerText({ timeout: 15_000 })).trim();
    const first = await owner();
    await added.page.reload({ waitUntil: "domcontentloaded" });
    check("al añadir otra cuenta se sigue con ella y con el mismo código", first === BEA.email && await owner() === BEA.email, { first, url: added.page.url() });
    await added.context.close();
    // Con una cuenta fijada en la dirección, un código que es de la otra también se abre.
    const pinned = await visit(`/billing?agreement=1&account=${ANA.sub}&org=${ANA.orgs[0].id}`, { agreement: { owner: BEA.sub } });
    await enterCode(pinned);
    check("la cuenta fijada no decide de quién es el código nuevo", await pinned.says("Aceptar y activar") && (await pinned.page.getByRole("button", { name: /^Cuenta a cargo/ }).innerText()).trim() === BEA.email, brief(pinned));
    await pinned.context.close();
    // Un pago a medias en esta pestaña no decide la cuenta.
    const paying = await visit("/billing?agreement=1", { agreement: { owner: BEA.sub } });
    await paying.page.evaluate(([org, account]) => { sessionStorage.setItem("danil.billing.scope", JSON.stringify({ org, account, expires: Date.now() + 60_000 })); sessionStorage.setItem("danil.billing.return", "bchk_0000000000000001"); }, [ANA.orgs[0].id, ANA.sub]);
    await enterCode(paying);
    check("un pago a medias no decide con qué cuenta se canjea", await paying.says("Aceptar y activar") && (await paying.page.getByRole("button", { name: /^Cuenta a cargo/ }).innerText()).trim() === BEA.email, brief(paying));
    await paying.context.close();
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
  check("el código de Enterprise no va en ninguna dirección", !leaked.length, leaked.slice(0, 3));
} finally { await browser.close(); server.close(); }
if (failures.length) { console.log(`\n${failures.length} fallan`); process.exit(1); }
console.log("\n/billing cobra siempre a la organización pedida y el código de Enterprise abre una sola empresa");
