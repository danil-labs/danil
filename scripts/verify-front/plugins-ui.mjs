#!/usr/bin/env node
// Gate de Configuración › Plugins (web de escritorio y ancho de teléfono), con el borde simulado y los manifiestos de
// primera parte (`plugins-ui-catalog.json`, copia mínima de los ejemplos de `danil-contracts`). En cada estado exige:
// 1. Ningún permiso técnico a la vista: ni el scope ni su nombre recortado, en el texto, en `title` o en `aria-label`.
// 2. Toda tarjeta y todo diálogo de plugin con su marca; los servicios de terceros, con la suya y no el respaldo.
// 3. Descripciones enteras (sin «…») y, en cada diálogo, un solo pie con las acciones juntas.
// 4. Sin jerga (tokens, MCP, manifiesto…) en lo que lee quien conecta una cuenta.
// `PLUGINS_SHOTS=<carpeta>` guarda una captura de cada estado; `PLUGINS_DIST=<carpeta>` prueba otra compilación.
import { availableParallelism } from "node:os";
import http from "node:http";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join, relative, sep } from "node:path";

const SKIPPED = 3;
const ROOT = join(import.meta.dirname, "..", "..");
const DIST = process.env.PLUGINS_DIST ?? join(ROOT, "apps/desktop/dist-web");
const SHOTS = process.env.PLUGINS_SHOTS ?? null;
const AUDIT = process.env.PLUGINS_AUDIT !== "0";
const ONLY = process.env.PLUGINS_ONLY ? new RegExp(process.env.PLUGINS_ONLY) : null;
const CATALOG = JSON.parse(readFileSync(join(import.meta.dirname, "plugins-ui-catalog.json"), "utf8"));

let chromium;
try {
  ({ chromium } = createRequire(join(ROOT, "scripts/verify-parity/package.json"))("playwright"));
} catch {
  console.log("falta Playwright: npm ci en scripts/verify-parity");
  process.exit(SKIPPED);
}
if (!existsSync(join(DIST, "index.html"))) {
  console.error("falta la compilación web: pnpm -C apps/desktop web:build");
  process.exit(1);
}
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".wasm": "application/wasm" };
const files = new Map();
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else files.set(`/${relative(DIST, full).split(sep).join("/")}`, full);
  }
};
walk(DIST);
const server = http.createServer((req, res) => {
  const p = files.get(decodeURIComponent(req.url.split("?")[0])) ?? join(DIST, "index.html");
  res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream" });
  createReadStream(p).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}/`;

const ORG = "org_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const CTX = "ctx_1";
const bySlug = Object.fromEntries(CATALOG.map((p) => [p.slug, p]));
const scopesOf = (p) => (p.manifest.auth ?? []).flatMap((a) => a.scopes ?? []);

/** Una fila del catálogo (`GET /v1/extensions`) a partir de su manifiesto y de cómo está instalado. */
function row(slug, over = {}) {
  const p = bySlug[slug];
  const installed = over.status !== undefined;
  return {
    id: p.id,
    slug,
    version: p.version,
    publisher: { id: "danil", name: "Danil", tier: "first_party" },
    removable: slug !== "core",
    default_installed: slug === "core",
    plan_minimum: "free",
    install_scope: slug === "libreoffice" ? "personal" : "organization",
    display: p.display,
    installed,
    status: null,
    installation_id: installed ? `ins_${slug}` : null,
    tools_count: p.tools_count,
    has_channel_face: Boolean(p.manifest.agent_connector),
    has_ui_face: Boolean(p.manifest.ui),
    has_connections_face: Boolean(p.manifest.connections),
    manifest: p.manifest,
    workspace_ids: null,
    available_in_workspace: true,
    ...over,
  };
}

const PRIVATE = {
  id: "org.acme.erp",
  slug: "erp",
  version: "1.2.0",
  publisher: { id: ORG, name: "Acme", tier: "organization" },
  removable: true,
  default_installed: false,
  plan_minimum: "free",
  display: { name: { es: "ERP de Acme", en: "Acme ERP" }, summary: { es: "Consulta pedidos y existencias del ERP interno.", en: "Look up orders and stock in the internal ERP." } },
  installed: true,
  status: "active",
  installation_id: "ins_erp",
  tools_count: 2,
  has_channel_face: false,
  has_ui_face: false,
  has_connections_face: true,
  manifest: {
    auth: [{ id: "sso", kind: "oauth2", provider: "acme-sso", scopes: ["erp:orders.read", "erp:stock.write"] }],
    connections: [{ id: "sso", kind: "oauth_account", title: { es: "Cuenta de Acme" }, auth: "sso", providers: ["acme-sso"] }],
  },
  workspace_ids: ["1"],
};

/** Atlassian con su cuenta y la de Bitbucket, que es opcional. */
const TWO_ACCOUNTS = row("atlassian", {
  status: "active",
  manifest: {
    auth: [
      { id: "atlassian_oauth", kind: "oauth2", provider: "atlassian", scopes: ["read:jira-work"], permissions: [{ scopes: ["read:jira-work"], label: { es: "Ver tus proyectos y tickets de Jira", en: "See your Jira projects and issues" } }] },
      { id: "bitbucket_oauth", kind: "oauth2", provider: "bitbucket", scopes: ["repository:write"], permissions: [{ scopes: ["repository:write"], label: { es: "Ver y cambiar el código de tus repositorios", en: "See and change the code in your repositories" } }] },
    ],
    connections: [
      { id: "atlassian_account", kind: "oauth_account", title: { es: "Jira y Confluence", en: "Jira and Confluence" }, auth: "atlassian_oauth", providers: ["atlassian"] },
      { id: "bitbucket_account", kind: "oauth_account", title: { es: "Bitbucket", en: "Bitbucket" }, auth: "bitbucket_oauth", providers: ["bitbucket"] },
    ],
  },
});
const twoAccounts = (bitbucket, over) => ({
  items: [TWO_ACCOUNTS],
  // Bitbucket primero: la pantalla las busca por `id`, no por posición.
  connectionList: { atlassian: [["bitbucket_account", bitbucket, over], ["atlassian_account", "connected"]].map(([id, status, more]) => ({ ...connection("atlassian", status, more), prerequisite: undefined, id })) },
});

const INSTALLED = () => [
  row("core", { status: "active" }),
  row("messaging", { status: "active" }),
  row("inventory", { status: "active", workspace_ids: ["1", "2"] }),
  row("google-calendar", { status: "active", agent_oauth_subject: null }),
  row("google-drive", { status: "needs_review" }),
  row("cloudflare", { status: "active" }),
  PRIVATE,
];
const AVAILABLE = () => [
  row("gmail"),
  row("stripe"),
  row("atlassian"),
  row("notion"),
  row("github", { installable: false }),
  row("libreoffice"),
];

/** Una conexión resuelta (`GET /v1/extensions/{id}/connections`). */
function connection(slug, status, over = {}) {
  const p = slug === "erp" ? PRIVATE : bySlug[slug];
  const c = p.manifest.connections[0];
  return {
    id: c.id,
    title: c.title,
    provider: c.providers?.[0] ?? null,
    status,
    account_label: status === "connected" || status === "needs_reconnect" ? "ana@acme.example" : null,
    granted_scopes: status === "connected" ? scopesOf(p) : [],
    missing_scopes: [],
    can_connect: status !== "not_offered",
    can_disconnect: status === "connected" || status === "needs_reconnect",
    ...(c.prerequisite ? { prerequisite: c.prerequisite } : {}),
    ...over,
  };
}

const PROPOSALS = [
  { proposal_id: "prop_1", extension_id: "ai.danil.gmail", status: "pending", reason: "Para mandar las cotizaciones por correo.", requested_by_actor: "task" },
  { proposal_id: "prop_2", extension_id: "ai.danil.notion", status: "pending", reason: null, requested_by_actor: "person" },
];

async function attach(page, state) {
  await page.routeWebSocket("wss://connect.danil.ai/**", (ws) => ws.close({ code: 4000, reason: "machine_stopped" }));
  await page.route("https://edge.danil.ai/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    const session = req.headers()["x-danil-session"] ?? "";
    const cors = {
      "access-control-allow-origin": req.headers().origin ?? baseUrl.slice(0, -1),
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "access-control-allow-headers": req.headers()["access-control-request-headers"] || "content-type",
      "access-control-expose-headers": "x-danil-session-applied,x-danil-session-applied-org,retry-after",
      ...(session ? { "x-danil-session-applied": session, "x-danil-session-applied-org": ORG } : {}),
    };
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: cors, body: JSON.stringify(body) });
    const problem = (status, code) => json({ type: `urn:danil:problem:${code}`, status, code, detail: code }, status);
    const org = { id: ORG, name: "Acme", role: state.admin === false ? "member" : "owner", type: "organization", plan: state.plan ?? "team" };

    if (path === "/v1/capabilities") return json({ items: ["workspaces", "workspaces.select", "machines", "credentials", "memory", "connectors", "billing"].map((name) => ({ name, version: 1, status: "available" })) });
    if (path.endsWith("/csrf")) return json({ csrf_token: "csrf_test", token: "csrf_test" });
    if (path === "/v1/identity/me") return json({ id: "user_1", email: "ana@acme.example", name: "Ana Pérez", state: "active", active_organization_id: ORG, workspace: "1", organizations: [org] });
    if (path === "/v1/identity/organizations") return json({ items: [org], organizations: [org], active_organization_id: ORG });
    const family = { session_id: "fam_ana", sub: "user_1", email: "ana@acme.example" };
    if (path === "/v1/identity/sessions") return json({ items: [{ ...family, contexts: [{ context_id: CTX, org: ORG, org_name: "Acme", plan: org.plan, role: org.role }] }], default_context: CTX });
    if (path === "/v1/identity/sessions/catalog") {
      return json({ version: 1, items: [{ ...family, contexts: [{ context_id: CTX, org: ORG, org_name: "Acme", catalog_state: "listed", workspaces: [{ account_id: "1", engine_workspace_id: "ws_01test", name: "Ventas" }] }] }] });
    }
    if (path === "/v1/workspaces") {
      if (state.workspacesFail && req.headers().referer !== undefined && state.armed) return problem(503, "workspaces_unavailable");
      if (state.workspacesHold && state.armed) return new Promise(() => {});
      const items = [["1", "Ventas"], ["2", "Soporte"], ["3", "Administración y finanzas"]].map(([id, name]) => ({ id, org: ORG, name, role: "owner", engine_workspace_id: id === "1" ? "ws_01test" : `ws_0${id}test` }));
      return json({ items, workspaces: items, next_cursor: null });
    }
    if (path === "/v1/workspaces/preferences") return json({ added: [], hidden: [] });
    if (path === "/v1/credits/balance") return json({ organization_id: ORG, available: { currency: "MXN", amount_micro: "100000000" } });

    if (path === "/v1/extensions" && method === "GET") {
      if (state.hold === "catalog") return new Promise(() => {});
      if (state.catalogStatus) return problem(state.catalogStatus, state.catalogStatus === 429 ? "rate_limited" : "internal_error");
      return json({ organization_id: ORG, is_admin: state.admin !== false, plan: state.plan ?? "team", edition: null, items: state.items ?? [...INSTALLED(), ...AVAILABLE()] });
    }
    if (path === "/v1/extensions/proposals") return json({ items: state.proposals ?? [] });
    if (path === "/v1/extensions/resolved") return json({ document: { organization_id: ORG, issued_at: 1, expires_at: 4102444800, extensions: [] } });
    if (path === "/v1/extensions/private" && method === "POST") return problem(422, "extension_manifest_invalid");
    const conn = /^\/v1\/extensions\/([^/]+)\/connections(\/[^/]+)?$/.exec(path);
    if (conn) {
      const slug = conn[1].split(".").pop();
      if (method === "GET") {
        if (state.hold === slug) return new Promise(() => {});
        if (state.connStatus?.[slug]) return problem(state.connStatus[slug], "internal_error");
        const own = state.connections?.[slug] ?? (slug === "google-calendar" ? connection(slug, "connected") : slug === "cloudflare" ? connection(slug, "needs_reconnect") : connection(slug, "not_connected"));
        return json({ connections: state.connectionList?.[slug] ?? [own] });
      }
      if (method === "POST") return state.startFails ? problem(502, "provider_unavailable") : json({ authorize_url: "https://accounts.example.com/authorize", expires_at: null });
      return state.disconnectFails ? problem(502, "provider_unavailable") : json({});
    }
    if (path === "/v1/connectors/connections" && method === "POST") return problem(422, "invalid_credentials");
    if (path.endsWith("/installation") && method === "POST") return json({ organization_id: ORG, extension: "x", status: "active" });
    return json({ items: [] });
  });
}

/** Una propuesta de un plugin privado que el catálogo ya no trae: no puede llevar la marca de Stripe. */
const ORPHAN = { proposal_id: "prop_3", extension_id: "org.org01abc.stripe", status: "pending", reason: null, requested_by_actor: "agent" };

const failures = [];
const wait = (page, ms = 250) => page.waitForTimeout(ms);
const card = (slug) => `[data-extension-card="${slug === "erp" ? PRIVATE.id : bySlug[slug].id}"]`;
const click = async (page, scope, name) => {
  await page.locator(scope).getByRole("button", { name, exact: true }).first().click({ timeout: 4000 });
  await wait(page, 350);
};
const L = {
  es: { connect: /^Conectar$/, manage: /^Administrar$/, reconnect: /^(Reconectar|Volver a conectar)$/, token: /^(Token de API|Usar una clave)$/, remove: /^Quitar$/, change: /^Cambiar$/, register: /plugin privado$/, disconnect: /^Desconectar$/, submitToken: /^(Guardar e instalar|Conectar)$/, all: /^Todos los workspaces$/, registerSubmit: /^(Registrar e instalar|Agregar plugin)$/, optional: /^Opcional\./, connected: /^Conectado$/, optionalBody: /funciona sin ella/, code: /código de tus repositorios/, can: /^Qué puede hacer Danil/, will: /^Qué podrá hacer Danil/, retry: /^Reintentar$/, limit: /Demasiados intentos/, offered: /no habilitó/, check: /No se pudo revisar/, there: /te mostrará los permisos/, empty: /^Pega la clave/, json: /no es JSON/, sign: /^Conectar/, failed: /Hubo un error/, missing: /^Falta$/, back: /Abrir la página otra vez/ },
  en: { connect: /^Connect$/, manage: /^Manage$/, reconnect: /^Reconnect$/, token: /^(API token|Use a key)$/, remove: /^Remove$/, change: /^Change$/, register: /private plugin$/, disconnect: /^Disconnect$/, submitToken: /^(Save and install|Connect)$/, all: /^All workspaces$/, registerSubmit: /^(Register and install|Add plugin)$/, optional: /^Optional\./, connected: /^Connected$/, optionalBody: /works without it/, code: /code in your repositories/, can: /^What Danil can do/, will: /^What Danil will be able/, retry: /^(Retry|Try again)$/, limit: /Too many attempts/, offered: /disabled Google/, check: /Couldn.t check/, there: /will show you the permissions/, empty: /^Paste the key to/, json: /not valid JSON/, sign: /^Connect/, failed: /An error occurred/, missing: /^Missing$/, back: /Open the page again/ },
};

/**
 * Lo que tiene que verse, además de lo que no: un diálogo sin lista de permisos o sin su aviso tampoco enseña nombres
 * técnicos. `grants` pide los textos del manifiesto; `sees`, esas frases de `L`.
 */
/** Cada estado: qué responde el borde y qué se pulsa. `page: true` captura la página entera; si no, el diálogo. */
const only = (slug, over, conn) => ({ items: [row("core", { status: "active" }), row(slug, { status: "active", ...over })], ...(conn ? { connections: { [slug]: conn } } : {}) });
const calendar = (status, over) => only("google-calendar", {}, connection("google-calendar", status, over));
const FREEBUSY = "https://www.googleapis.com/auth/calendar.freebusy";
const STATES = [
  { name: "01-catalogo", page: true, state: {} },
  { name: "02-propuestas", page: true, state: { proposals: [...PROPOSALS, ORPHAN], items: [row("core", { status: "active" }), row("gmail"), row("notion")] }, orphan: true },
  { name: "03-sin-permiso-de-admin", page: true, state: { admin: false, proposals: PROPOSALS.slice(0, 1), items: [row("core", { status: "active" }), row("google-calendar", { status: "active" }), row("gmail"), row("stripe")] } },
  { name: "04-plan-free", page: true, state: { plan: "free", items: [row("core", { status: "active" }), row("gmail"), row("cloudflare")] } },
  { name: "05-vacio", page: true, state: { items: [] } },
  { name: "06-cargando", page: true, state: { hold: "catalog" } },
  { name: "07-error-al-cargar", page: true, state: { catalogStatus: 500 }, sees: ["failed", "retry"] },
  { name: "08-quitar", page: true, state: calendar("connected"), do: (p, l) => click(p, card("google-calendar"), l.remove) },
  { name: "09-limite-al-cargar", page: true, state: { catalogStatus: 429 }, sees: ["limit", "retry"] },
  { name: "10-conectar", sees: ["will"], grants: "google-calendar", state: calendar("not_connected"), do: (p, l) => click(p, card("google-calendar"), l.connect) },
  { name: "11-esperando", grants: "google-calendar", sees: ["back"], state: calendar("not_connected"), do: async (p, l) => { await click(p, card("google-calendar"), l.connect); await click(p, '[role="dialog"]', l.sign); } },
  { name: "12-conectado", sees: ["can"], grants: "google-calendar", state: calendar("connected"), do: (p, l) => click(p, card("google-calendar"), l.manage) },
  { name: "13-desconectar", state: calendar("connected"), do: async (p, l) => { await click(p, card("google-calendar"), l.manage); await click(p, '[role="dialog"]', l.disconnect); } },
  { name: "14-reconectar", grants: "google-calendar", state: calendar("needs_reconnect"), do: (p, l) => click(p, card("google-calendar"), l.reconnect) },
  { name: "15-faltan-permisos", grants: "google-calendar", sees: ["missing"], state: calendar("needs_reconnect", { missing_scopes: [FREEBUSY] }), do: (p, l) => click(p, card("google-calendar"), l.reconnect) },
  { name: "16-no-habilitado", sees: ["offered"], state: calendar("not_offered"), do: (p, l) => click(p, card("google-calendar"), l.connect) },
  { name: "17-revisando", state: { ...calendar("not_connected"), hold: "google-calendar" }, do: (p, l) => click(p, card("google-calendar"), l.connect) },
  { name: "18-no-se-pudo-revisar", sees: ["check", "failed"], state: { ...calendar("not_connected"), connStatus: { "google-calendar": 500 } }, do: (p, l) => click(p, card("google-calendar"), l.connect) },
  { name: "19-fallo-al-conectar", grants: "google-calendar", sees: ["failed"], state: { ...calendar("not_connected"), startFails: true }, do: async (p, l) => { await click(p, card("google-calendar"), l.connect); await click(p, '[role="dialog"]', l.sign); } },
  { name: "20-conectar-cloudflare", grants: "cloudflare", state: only("cloudflare", {}, connection("cloudflare", "not_connected")), do: (p, l) => click(p, card("cloudflare"), l.connect) },
  { name: "21-conectar-atlassian", grants: "atlassian", state: only("atlassian", {}, connection("atlassian", "not_connected")), do: (p, l) => click(p, card("atlassian"), l.connect) },
  { name: "22-conectar-sin-textos", sees: ["there"], state: { items: [PRIVATE], connections: { erp: connection("erp", "not_connected") } }, do: (p, l) => click(p, card("erp"), l.connect) },
  { name: "23-fallo-al-desconectar", sees: ["failed"], state: { ...calendar("connected"), disconnectFails: true }, do: async (p, l) => { await click(p, card("google-calendar"), l.manage); await click(p, '[role="dialog"]', l.disconnect); await click(p, '[role="dialog"]', l.disconnect); } },
  { name: "24-consulta-falla-esperando", grants: "google-calendar", sees: ["back"], state: calendar("not_connected"), do: async (p, l, state) => { await click(p, card("google-calendar"), l.connect); await click(p, '[role="dialog"]', l.sign); state.connStatus = { "google-calendar": 500 }; await wait(p, 2600); } },
  { name: "25-falta-identidad", sees: ["missing"], state: { items: [PRIVATE], connections: { erp: connection("erp", "needs_reconnect", { missing_scopes: ["email"] }) } }, do: (p, l) => click(p, card("erp"), l.reconnect) },
  { name: "26-cuenta-opcional", page: true, sees: ["optional", "connected"], state: twoAccounts("not_connected"), do: (p, l) => p.locator("[data-extension-optional-account=bitbucket_account]").getByRole("button", { name: l.connect }).waitFor({ timeout: 4000 }) },
  { name: "27-conectar-opcional", sees: ["optionalBody", "code"], state: twoAccounts("not_connected"), do: (p, l) => click(p, "[data-extension-optional-account=bitbucket_account]", l.connect) },
  { name: "28-opcional-conectada", sees: ["code"], state: twoAccounts("connected", { account_label: "ana-acme" }), do: (p, l) => click(p, "[data-extension-optional-account=bitbucket_account]", l.manage) },
  { name: "29-cambia-de-cuenta", sees: ["optionalBody", "code"], state: twoAccounts("not_connected"), notWaiting: true, do: async (p, l) => { await click(p, card("atlassian"), l.manage); await click(p, '[role="dialog"]', l.reconnect); await p.evaluate(() => window.dispatchEvent(new window.CustomEvent("harness:open-settings", { detail: "connect:bitbucket" }))); await wait(p, 600); } },
  { name: "30-token", state: only("cloudflare", {}, connection("cloudflare", "not_connected")), do: (p, l) => click(p, card("cloudflare"), l.token) },
  { name: "31-token-vacio", sees: ["empty"], state: only("cloudflare", {}, connection("cloudflare", "not_connected")), do: async (p, l) => { await click(p, card("cloudflare"), l.token); await p.locator('[role="dialog"] input').press("Enter"); await wait(p, 300); } },
  { name: "32-token-rechazado", sees: ["failed"], state: only("cloudflare", {}, connection("cloudflare", "not_connected")), do: async (p, l) => { await click(p, card("cloudflare"), l.token); await p.locator('[role="dialog"] input').fill("clave-de-prueba"); await click(p, '[role="dialog"]', l.submitToken); await wait(p, 500); } },
  { name: "40-workspaces-todos", state: calendar("connected"), do: (p, l) => click(p, card("google-calendar"), l.change) },
  { name: "41-workspaces-algunos", state: only("inventory", { workspace_ids: ["1", "2", "99"] }), do: (p, l) => click(p, card("inventory"), l.change) },
  { name: "42-workspaces-cargando", state: { ...only("inventory", { workspace_ids: ["1", "2"] }), workspacesHold: true }, do: (p, l) => click(p, card("inventory"), l.change) },
  { name: "43-workspaces-error", sees: ["failed"], state: { ...only("inventory", { workspace_ids: ["1", "2"] }), workspacesFail: true }, do: (p, l) => click(p, card("inventory"), l.change) },
  { name: "50-privado", state: { items: [row("core", { status: "active" })] }, do: (p, l) => click(p, "[data-extensions-private]", l.register) },
  { name: "51-privado-no-valido", sees: ["json"], state: { items: [row("core", { status: "active" })] }, do: async (p, l) => { await click(p, "[data-extensions-private]", l.register); await p.locator("[data-private-extension-manifest]").fill("{ esto no es"); await wait(p); } },
  { name: "52-privado-rechazado", sees: ["failed"], state: { items: [row("core", { status: "active" })] }, do: async (p, l) => { await click(p, "[data-extensions-private]", l.register); await p.locator("[data-private-extension-manifest]").fill(JSON.stringify({ manifest_version: 1, id: "org.acme.crm", version: "1.0.0", display: { name: { es: "CRM" }, summary: { es: "CRM" } }, servers: [{ id: "main", runtime: "remote_mcp" }] })); await click(p, '[role="dialog"]', l.registerSubmit); await wait(p, 500); } },
];

/** Los scopes de todos los plugins, enteros y como los recortaba la pantalla («calendar freebusy»). */
const RAW = [...new Set([...CATALOG.flatMap(scopesOf), ...scopesOf(PRIVATE)].flatMap((s) => {
  const tail = s.split("/").pop();
  return s.length > 7 && s !== "openid" ? [s, tail, tail.replace(/[._:-]+/g, " ")] : [];
}))].filter((s) => /[._: /-]/.test(s));
const THIRD_PARTY = ["google-calendar", "gmail", "google-drive", "cloudflare", "stripe", "atlassian", "notion", "github", "libreoffice"].map((s) => bySlug[s].id);

async function audit(page, spec, lang) {
  const found = await page.evaluate(({ raw, thirdParty, isPage }) => {
    const root = isPage ? document.querySelector("[data-extensions-panel]") : document.querySelector('[role="dialog"]:not([data-settings-dialog]) [data-dialog-footer]')?.closest('[role="dialog"]');
    if (!root) return ["no se encontró la superficie"];
    const out = [];
    const own = [...root.querySelectorAll("*")];
    const texts = [root.innerText, ...own.flatMap((el) => [el.getAttribute("title"), el.getAttribute("aria-label")])].filter(Boolean).join("\n").toLowerCase();
    for (const s of raw) if (texts.includes(s.toLowerCase())) out.push(`permiso técnico a la vista: ${s}`);
    for (const el of own) {
      if (!el.innerText?.trim() || el.matches("textarea, input, svg *") || el.closest(".sr-only")) continue;
      const { overflowX, overflowY } = getComputedStyle(el);
      const hidden = (value) => value === "hidden" || value === "clip";
      if ((hidden(overflowX) && el.scrollWidth > el.clientWidth + 1) || (hidden(overflowY) && el.scrollHeight > el.clientHeight + 1)) out.push(`texto cortado: ${el.textContent.slice(0, 60)}`);
    }
    for (const c of root.querySelectorAll("[data-extension-card]")) {
      const mark = c.querySelector("[data-plugin-mark]")?.getAttribute("data-plugin-mark");
      if (!mark) out.push(`tarjeta sin marca: ${c.dataset.extensionCard}`);
      else if (thirdParty.includes(c.dataset.extensionCard) && !mark.startsWith("brand:")) out.push(`servicio sin su marca: ${c.dataset.extensionCard} (${mark})`);
    }
    if (!isPage) {
      const footers = root.querySelectorAll("[data-dialog-footer]");
      if (footers.length !== 1) out.push(`el diálogo tiene ${footers.length} pies de acciones`);
      for (const b of root.querySelectorAll("button")) {
        if (/bg-primary/.test(b.className) && b.getAttribute("role") !== "switch" && !b.closest("[data-dialog-footer]")) out.push(`acción principal fuera del pie: ${b.textContent}`);
      }
      const lines = new Set([...root.querySelectorAll("[data-action-group] > button")].map((b) => Math.round(b.getBoundingClientRect().top)));
      if (lines.size > 1) out.push("un botón del pie cae solo a otra línea");
      const dialog = root.getBoundingClientRect();
      if (dialog.left < 0 || dialog.right > innerWidth || dialog.top < 0 || dialog.bottom > innerHeight) out.push("el diálogo se sale de la pantalla");
    }
    return out;
  }, { raw: RAW, thirdParty: THIRD_PARTY, isPage: Boolean(spec.page) });
  const jargon = spec.name.startsWith("5") ? null : await page.evaluate((isPage) => {
    const root = isPage ? document.querySelector("[data-extensions-panel]") : [...document.querySelectorAll('[role="dialog"]')].at(-1);
    return /tokens? en claro|raw tokens|remote_mcp|http_template|ai\.danil\.|\bMCP\b(?! )|manifiesto|scope/i.exec([...root.querySelectorAll("[data-extensions-proposals],[data-extensions-installed],[data-extensions-catalog],[data-extensions-private]")].map((e) => e.innerText).join("\n") || (isPage ? "" : root.innerText))?.[0] ?? null;
  }, Boolean(spec.page));
  if (jargon) found.push(`jerga a la vista: ${jargon}`);
  found.push(...(await expected(page, spec, lang)));
  found.push(...(await contrast(page, Boolean(spec.page))));
  if (!spec.page) found.push(...(await keyboard(page)));
  return found;
}

/** Lo que el estado tiene que enseñar (`grants`, `sees`, `orphan`). */
async function expected(page, spec, lang) {
  const root = spec.page ? page.locator("[data-extensions-panel]") : page.locator('[role="dialog"]').last();
  const out = [];
  if (spec.grants) {
    for (const group of bySlug[spec.grants].manifest.auth.flatMap((a) => a.permissions ?? [])) {
      if (!(await root.locator("[data-permission-list]").getByText(group.label[lang], { exact: true }).isVisible())) out.push(`no se lee el permiso: ${group.label[lang]}`);
    }
  }
  for (const key of spec.sees ?? []) {
    if (!(await root.getByText(L[lang][key]).first().isVisible())) out.push(`no se ve: ${L[lang][key].source}`);
  }
  if (spec.notWaiting && (await root.locator("[data-connector-waiting]").count()) > 0) out.push("la espera de una cuenta pasó a la otra");
  if (!spec.page && !["22", "25", "5"].some((n) => spec.name.startsWith(n)) && (await root.locator('[data-plugin-mark="fallback"]').count()) > 0) out.push("diálogo sin la marca del plugin");
  if (spec.orphan) {
    const orphan = root.locator(`[data-extension-proposal="${ORPHAN.proposal_id}"]`);
    if ((await orphan.locator("[data-plugin-mark]").getAttribute("data-plugin-mark")) !== "fallback") out.push("propuesta sin ficha con la marca de otro servicio");
    if ((await orphan.getByRole("button").count()) !== 1) out.push("propuesta sin ficha que se puede aprobar");
  }
  return out;
}

/** Texto activo con menos de 4.5:1 contra su fondo real (3:1 si es grande). Lo deshabilitado no cuenta (WCAG 1.4.3). */
function contrast(page, isPage) {
  return page.evaluate((isPage) => {
    const root = isPage ? document.querySelector("[data-extensions-panel]") : [...document.querySelectorAll('[role="dialog"]')].at(-1);
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
    const rgba = (color) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
    const background = (el) => {
      const layers = [];
      for (let e = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] === 1) break;
      }
      return layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255, 1]);
    };
    const light = (c) => {
      const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const out = new Set();
    for (const el of root.querySelectorAll("*")) {
      const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join("");
      if (!text || !el.getClientRects().length || el.closest(":disabled, [aria-disabled=true], .sr-only")) continue;
      const style = getComputedStyle(el);
      const bg = background(el);
      const [a, b] = [light(over(rgba(style.color), bg)), light(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      const size = parseFloat(style.fontSize);
      if (ratio < (size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5)) out.add(`contraste ${ratio.toFixed(2)}: ${text.slice(0, 50)}`);
    }
    return [...out];
  }, isPage);
}

/** El diálogo se usa entero con el teclado: Tab pasa por todas sus acciones sin salirse y Escape lo cierra. */
async function keyboard(page) {
  const out = [];
  const total = await page.evaluate(() => {
    const root = [...document.querySelectorAll('[role="dialog"]')].at(-1);
    root.setAttribute("data-kb", "");
    return root.querySelectorAll("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href]").length;
  });
  const seen = new Set();
  for (let i = 0; i < total + 2; i++) {
    const at = await page.evaluate(() => {
      const root = document.querySelector("[data-kb]");
      const el = document.activeElement;
      return root.contains(el) ? [...root.querySelectorAll("*")].indexOf(el) : null;
    });
    if (at === null) out.push(`el foco sale del diálogo tras ${i} Tab`);
    else if (at >= 0) seen.add(at);
    if (at === null) break;
    await page.keyboard.press("Tab");
  }
  if (seen.size < total) out.push(`con Tab se llega a ${seen.size} de ${total} controles`);
  await page.keyboard.press("Escape");
  await page.locator("[data-kb]").waitFor({ state: "detached", timeout: 2000 }).catch(() => out.push("Escape no cierra el diálogo"));
  return out;
}

const VIEWS = (process.env.PLUGINS_VIEWS ?? "es-light,en-dark,en-light-390,es-dark-320").split(",");
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
async function runState(view, spec) {
  const [lang, theme, width] = view.split("-");
  const viewport = width ? { width: Number(width), height: 844 } : { width: 1280, height: 900 };
  const context = await browser.newContext({ locale: lang === "en" ? "en-US" : "es-MX", colorScheme: theme, viewport, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await context.newPage();
  const label = `${view}/${spec.name}`;
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await context.route(/accounts\.example\.com/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "ok" }));
  const state = { ...spec.state };
  await attach(page, state);
  try {
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.locator("[data-app-ready], main, aside").first().waitFor({ timeout: 15000 }).catch(() => {});
    await wait(page, 1500);
    await page.evaluate(() => window.dispatchEvent(new window.CustomEvent("harness:open-settings", { detail: "connectors" })));
    await page.locator("[data-extensions-panel]").waitFor({ timeout: 10000 });
    if (state.hold !== "catalog" && !state.catalogStatus) await page.locator("[data-extensions-installed]").waitFor({ timeout: 10000 });
    await wait(page, 600);
    state.armed = true;
    if (spec.do) await spec.do(page, L[lang], state);
    await wait(page, 300);
    if (SHOTS) {
      if (spec.page) await tall(page, viewport);
      const target = page.locator('[role="dialog"]').last();
      await target.screenshot({ path: join(SHOTS, `${view}--${spec.name}.png`) });
    }
    if (AUDIT) for (const f of await audit(page, spec, lang)) failures.push(`${label}: ${f}`);
    if (errors.length) failures.push(`${label}: ${errors[0]}`);
  } catch (e) {
    failures.push(`${label}: ${String(e).split("\n")[0]}`);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${view}--${spec.name}--fallo.png`) });
  } finally {
    await context.close();
  }
}

/** Para la captura: la ventana de Configuración sin tope de alto, para que se vea la lista entera. */
async function tall(page, viewport) {
  const need = await page.evaluate(() => {
    const panel = document.querySelector("[data-extensions-panel]");
    for (let el = panel; el && el.getAttribute("role") !== "dialog"; el = el.parentElement) el.style.cssText += ";overflow:visible;max-height:none;height:auto";
    const dialog = panel.closest('[role="dialog"]');
    dialog.style.cssText += ";max-height:none;height:auto;overflow:visible";
    return dialog.scrollHeight;
  });
  await page.setViewportSize({ width: viewport.width, height: Math.min(Math.max(need + 60, viewport.height), 6000) });
  await wait(page, 400);
}

const jobs = VIEWS.flatMap((view) => STATES.filter((s) => !ONLY || ONLY.test(s.name)).map((s) => [view, s]));
const total = jobs.length;
await Promise.all(Array.from({ length: Number(process.env.PLUGINS_WORKERS ?? Math.max(4, Math.min(10, availableParallelism() / 1.5 | 0))) }, async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) await runState(...job);
}));
await browser.close();
server.close();
if (failures.length) {
  console.error(`Plugins: ${failures.length} fallo(s) en ${total} estados\n${failures.sort().join("\n")}`);
  process.exit(1);
}
console.log(`Plugins: ${total} estados sin permisos técnicos, sin plugins sin marca, con el pie estándar, buen contraste y teclado completo`);
