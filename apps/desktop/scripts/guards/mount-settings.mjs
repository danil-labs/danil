#!/usr/bin/env node
/** Configuración: proveedores, conectores, lengua, agentes y workspaces. */
import assert from "node:assert/strict";
import { sleep } from "../../tests/helpers/jsdom-app.mjs";
import { RESPONSES, boot } from "../../tests/helpers/mount-guard.mjs";

let providerWorkspace = "ws-a";
let available = [{ key: "acme", name: "acme" }];
const selections = new Map([["ws-a", [{ key: "acme", installation_id: 42 }]]]);
let pendingAreas = null;
const providerCalls = [];
let authentications = 0;
const providerInfo = (scope) => ({
  id: "gitlab", name: "GitLab", fields: [], browser_login: true,
  select_area: true, setup_url: "https://github.com/apps/danil-app/installations/new",
  token_label: "Token", token_help: "", token_url: "", login_help: "",
  area_label: "organización", areas_label: "organizaciones", area_help: "",
  connected: { data: {}, workspace: "person", identity: { user: "person", name: "Person" },
    selected_area: null, selected_areas: selections.get(scope) ?? [], connected_at: 1 }, unverified: null,
});
const providers = await boot("listo", "provider-workspaces", {
  ...RESPONSES,
  list_workspaces: () => ({ workspaces: [{ id: "ws-a", name: "WS A", context_root: null }, { id: "ws-b", name: "WS B", context_root: null }], active: providerWorkspace }),
  workspaces_startup: () => ({ workspaces: [{ id: "ws-a", name: "WS A", context_root: null }, { id: "ws-b", name: "WS B", context_root: null }], active: providerWorkspace }),
  list_git_hosts: ({ scope }) => [providerInfo(scope)],
  check_git_host: ({ scope }) => providerInfo(scope),
  git_host_areas: ({ scope }) => (selections.get(scope) ?? []).map(({ key }) => ({ key, name: key })),
  git_host_available_areas: ({ scope }) => { providerCalls.push(scope); return scope === "ws-a" && pendingAreas ? pendingAreas : available; },
  select_git_host_area: ({ scope, area, enabled }) => {
    const next = (selections.get(scope) ?? []).filter(({ key }) => key !== area);
    if (enabled) next.push({ key: area, installation_id: area === "acme" ? 42 : 43 });
    selections.set(scope, next);
    return providerInfo(scope);
  },
  git_host_projects: ({ scope, area }) => {
    assert.ok(selections.get(scope)?.some(({ key }) => key === area));
    return [];
  },
  start_browser_login: () => {
    authentications += 1;
    return { code: "ABCD", url: "https://github.com/login/device", expires_at: 9999999999999 };
  },
  finish_browser_login: ({ scope }) => providerInfo(scope),
  git_host_pending_setup: null,
  open_external: ({ target }) => {
    assert.ok(["https://github.com/login/device", "https://github.com/apps/danil-app/installations/new"].includes(target));
    if (target.endsWith("/installations/new")) available = [{ key: "acme", name: "acme" }, { key: "other", name: "other" }];
  },
});
const providerButton = (text) => [...providers.w.document.querySelectorAll("button")]
  .find((button) => button.textContent?.trim() === text || button.getAttribute("aria-label") === text);
const providerAction = async (text) => {
  const button = providerButton(text);
  assert.ok(button, text);
  button.click();
  await sleep(30);
};
const areaButton = (key) => [...providers.w.document.querySelectorAll("li")]
  .find((li) => li.textContent?.startsWith(key))
  ?.querySelectorAll("button");
const clickArea = (key, text) => [...(areaButton(key) ?? [])]
  .find((button) => button.textContent?.trim() === text)?.click();
const selectedKeys = (scope) => (selections.get(scope) ?? []).map(({ key }) => key);
providers.w.document.querySelector('button[aria-label="Configuración"]')?.click();
await sleep(100);
const navTabs = [...providers.w.document.querySelectorAll('[id^="cfg-tab-"]')].map((el) => el.id);
assert.equal(navTabs[0], "cfg-tab-general", "General debe ser la primera entrada de Configuración");
assert.equal(navTabs[1], "cfg-tab-appearance", "Apariencia va justo debajo de General");
assert.equal(providers.w.document.querySelector("#cfg-tab-general")?.textContent?.trim(), "General");
assert.equal(providers.w.document.querySelector("#cfg-tab-appearance")?.textContent?.trim(), "Apariencia");
assert.ok(providers.w.document.querySelector('[data-setting="notify-behavior"]'), "Notificaciones vive dentro de General");
assert.ok(navTabs.includes("cfg-tab-security"), "Login y seguridad debe aparecer como entrada propia en Configuración");
if (navTabs.includes("cfg-tab-account")) {
  assert.equal(navTabs.indexOf("cfg-tab-security"), navTabs.indexOf("cfg-tab-account") + 1, "Login y seguridad va justo después de Cuenta");
  providers.w.document.querySelector("#cfg-tab-account")?.click();
  await sleep(50);
  assert.equal(providers.w.document.querySelector("#cfg-sub-security"), null, "Seguridad ya no es pestaña dentro de Cuenta");
}
const securityTab = providers.w.document.querySelector("#cfg-tab-security");
assert.equal(securityTab?.textContent?.trim(), "Login y seguridad");
securityTab?.click();
await sleep(50);
assert.ok(providers.w.document.querySelector("[data-settings-security]"), "Login y seguridad monta su panel real");
assert.equal(providers.w.document.querySelector("#cfg-panel h2")?.textContent?.trim(), "Login y seguridad");
providers.w.document.querySelector("#cfg-tab-source-control")?.click();
await sleep(50);
providers.w.document.querySelector("#cfg-sub-fuentes")?.click();
await sleep(100);
assert.equal(providerButton("Quitar del workspace"), undefined, "la conexión previa muestra solo el resumen");
assert.ok(providers.w.document.body.textContent.includes("acme"));
assert.equal(providerButton("Usar en este workspace"), undefined, "agregar requiere abrir el selector");
await providerAction("Administrar permisos en GitHub");
await sleep(30);
providerButton("Actualizar acceso")?.click();
await sleep(100);
assert.equal(authentications, 0);
assert.ok(providerButton("Usar en este workspace"), "GitHub permite elegir las instalaciones disponibles");
assert.deepEqual(selectedKeys("ws-a"), ["acme"], "ampliar GitHub no cambia la selección");
clickArea("other", "Usar en este workspace");
await sleep(100);
assert.deepEqual(selectedKeys("ws-a"), ["acme", "other"]);
providerButton("Listo")?.click();
await sleep(50);
assert.equal(providerButton("Quitar del workspace"), undefined, "Listo oculta las acciones de selección");
providerButton("Cambiar")?.click();
await sleep(50);
clickArea("acme", "Quitar del workspace");
await sleep(100);
assert.deepEqual(selectedKeys("ws-a"), ["other"]);
providerButton("Listo")?.click();
await sleep(50);
assert.equal(providerButton("Usar en este workspace"), undefined, "Listo conserva la selección y oculta las opciones");
await providerAction("Administrar permisos en GitHub");
await sleep(30);
providerButton("Actualizar acceso")?.click();
await sleep(100);
let finishOldAreas;
pendingAreas = new Promise((resolve) => { finishOldAreas = resolve; });
providerButton("Cambiar")?.click();
await sleep(50);
providerWorkspace = "ws-b";
providers.w.dispatchEvent(new providers.w.CustomEvent("harness:workspace"));
await sleep(100);
assert.ok(providers.w.document.body.textContent.includes("Sin acceso seleccionado"));
await providerAction("Administrar permisos en GitHub");
await sleep(30);
providerButton("Actualizar acceso")?.click();
await sleep(100);
clickArea("acme", "Usar en este workspace");
await sleep(100);
finishOldAreas([{ key: "stale", name: "stale" }]);
await sleep(50);
assert.ok(!providers.w.document.body.textContent.includes("stale"), "una respuesta vieja no cruza de workspace");
assert.deepEqual(selectedKeys("ws-b"), ["acme"]);
assert.deepEqual(selectedKeys("ws-a"), ["other"]);
assert.equal(authentications, 0);
assert.ok(providerCalls.includes("ws-a") && providerCalls.includes("ws-b"));
assert.deepEqual(providers.failures, []);
/**
 * Configuración › Plugins (la página única de plugins; `extensions` en código): si `/v1/extensions` falla, los servidores MCP locales
 * siguen montados; al reintentar, GitHub instalado muestra su cuenta y «Administrar» abre su diálogo de cuenta.
 */
let mcpServers = [
  { name: "danil", detalle: "https://mcp.danil.ai/mcp (Danil session)", managed: true },
  { name: "crm-inicial", detalle: "https://crm.danil.ai/mcp?token=secret", managed: false },
];
const addedMcpBlocks = [];
const removedMcpNames = [];
let extensionsReads = 0;
const GITHUB_EXTENSION = {
  id: "ai.danil.github",
  slug: "github",
  version: "1.0.0",
  publisher: { id: "danil", name: "Danil", tier: "first_party" },
  removable: true,
  default_installed: false,
  plan_minimum: "free",
  display: { name: { es: "GitHub", en: "GitHub" }, summary: { es: "Repositorios y PRs.", en: "Repos and PRs." }, icon: "github" },
  installed: true,
  status: "active",
  installation_id: "inst_github",
  tools_count: 4,
  has_channel_face: false,
  has_ui_face: false,
  has_connections_face: true,
  manifest: {
    auth: [{ id: "github_oauth", kind: "oauth2", provider: "github" }],
    connections: [{ id: "github_oauth", kind: "oauth_account", auth: "github_oauth", providers: ["github"] }],
  },
};
// Cloudflare declara OAuth (Pipes) y token: «Conectar» abre la cuenta por OAuth, nunca pide pegar un token.
const CLOUDFLARE_EXTENSION = {
  ...GITHUB_EXTENSION,
  id: "ai.danil.cloudflare",
  slug: "cloudflare",
  display: { name: { es: "Cloudflare", en: "Cloudflare" }, summary: { es: "Sitios, datos y dominios.", en: "Sites, data and domains." }, icon: "cloud" },
  installation_id: "inst_cloudflare",
  manifest: {
    auth: [
      { id: "cloudflare_oauth", kind: "oauth2", provider: "cloudflare" },
      { id: "cloudflare_token", kind: "secret" },
    ],
    connections: [{ id: "cloudflare_oauth", kind: "oauth_account", auth: "cloudflare_oauth", providers: ["cloudflare"] }],
  },
};
// Un plugin solo OAuth que `credentials` no ofrece: instalar abre su diálogo (que explica por qué), nunca el token.
const NOTES_EXTENSION = {
  ...GITHUB_EXTENSION,
  id: "ai.danil.notes",
  slug: "notes",
  display: { name: { es: "Notas", en: "Notes" }, summary: { es: "Notas del equipo.", en: "Team notes." }, icon: "file-text" },
  installed: false,
  status: null,
  installation_id: null,
  manifest: {
    auth: [{ id: "notes_oauth", kind: "oauth2", provider: "notes" }],
    connections: [{ id: "notes_oauth", kind: "oauth_account", auth: "notes_oauth", providers: ["notes"] }],
  },
};
const connectorsApp = await boot("listo", "settings-connectors", {
  ...RESPONSES,
  list_language_packs: [],
  list_bundled_language_packs: [],
  list_mcp_servers: () => structuredClone(mcpServers),
  add_mcp_servers: ({ bloque }) => {
    addedMcpBlocks.push(bloque);
    const parsed = JSON.parse(bloque);
    const entries = parsed.mcpServers ?? parsed;
    for (const [name, cfg] of Object.entries(entries)) {
      mcpServers = mcpServers.filter((s) => s.name !== name);
      mcpServers.push({ name, detalle: cfg.url ?? "", managed: false });
    }
    return Object.keys(entries).length;
  },
  remove_mcp_server: ({ name }) => {
    removedMcpNames.push(name);
    mcpServers = mcpServers.filter((s) => s.name !== name);
    return null;
  },
  account_credentials_list: () => ({ workspace: "w", recipients: [], credentials: [], local_only: [] }),
  danil_edge_fetch: (args) => {
    if (args.method === "GET" && args.path === "/v1/extensions") {
      extensionsReads += 1;
      if (extensionsReads === 1) return { status: 503, body: { code: "hub_unavailable" } };
      return { status: 200, body: { is_admin: true, plan: "pro", items: [GITHUB_EXTENSION, CLOUDFLARE_EXTENSION, NOTES_EXTENSION] } };
    }
    if (args.method === "POST" && args.path === "/v1/extensions/ai.danil.notes/install") {
      Object.assign(NOTES_EXTENSION, { installed: true, status: "active", installation_id: "inst_notes" });
      return { status: 200, body: { installation_id: "inst_notes", status: "active" } };
    }
    if (args.method === "GET" && args.path === "/v1/extensions/ai.danil.github/connections") {
      return {
        status: 200,
        body: {
          connections: [
            { id: "github_oauth", title: "GitHub", provider: "github", status: "connected", account_label: "octocat", granted_scopes: [], missing_scopes: [], can_connect: true, can_disconnect: true, prerequisite: null },
          ],
        },
      };
    }
    if (args.method === "GET" && args.path === "/v1/extensions/ai.danil.cloudflare/connections") {
      return {
        status: 200,
        body: {
          connections: [
            { id: "cloudflare_oauth", title: "Cloudflare", provider: "cloudflare", status: "not_connected", account_label: null, granted_scopes: [], missing_scopes: [], can_connect: true, can_disconnect: false, prerequisite: null },
          ],
        },
      };
    }
    if (args.method === "GET" && args.path === "/v1/extensions/ai.danil.notes/connections") {
      return {
        status: 200,
        body: {
          connections: [
            { id: "notes_oauth", title: "Notas", provider: "notes", status: "not_offered", account_label: null, granted_scopes: [], missing_scopes: [], can_connect: false, can_disconnect: false, prerequisite: null },
          ],
        },
      };
    }
    if (args.method === "GET" && args.path === "/v1/credentials/providers") {
      return {
        status: 200,
        body: {
          items: [
            { provider: "cloudflare", enabled: true, kind: "oauth", modes: ["personal"], expiring_tokens: true, connection: { state: "not_connected", account: null, email: null, connected_at: null } },
            { provider: "github", enabled: true, kind: "oauth", modes: ["personal"], expiring_tokens: false, connection: { state: "connected", account: "octocat", email: null, connected_at: "2026-12-01T00:00:00Z" } },
          ],
        },
      };
    }
    return { status: 404, body: {} };
  },
});
const cDoc = connectorsApp.w.document;
const cPanel = () => cDoc.querySelector("#cfg-panel");
cDoc.querySelector('button[aria-label="Configuración"]')?.click();
await sleep(100);
cDoc.querySelector("#cfg-tab-extensions")?.click();
await sleep(150);
assert.equal(cDoc.querySelector("#cfg-tab-connections"), null, "la entrada Conectores ya no existe");
const extPanel = () => cPanel()?.querySelector("[data-extensions-panel]");
assert.ok(extPanel(), "Plugins monta su panel");
const mcpSection = extPanel().querySelector("[data-mcp-servers-section]");
assert.ok(mcpSection, "Servidores MCP se monta aunque /v1/extensions falle");
[...extPanel().querySelectorAll("button")].find((b) => b.textContent?.trim() === "Reintentar")?.click();
await sleep(150);
const ghCard = [...extPanel().querySelectorAll("[data-extensions-installed] li")].find((li) => li.textContent.includes("GitHub"));
assert.ok(ghCard, "GitHub instalado aparece en Instalados");
assert.ok(ghCard.textContent.includes("octocat"), "la tarjeta dice la cuenta conectada");
[...ghCard.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Administrar")?.click();
await sleep(60);
const ghDialog = cDoc.querySelector('[data-connector-dialog="ai.danil.github"]');
assert.ok(ghDialog, "Administrar abre el diálogo de cuenta de GitHub");
[...ghDialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Listo")?.click();
await sleep(60);
const cfCard = [...extPanel().querySelectorAll("[data-extensions-installed] li")].find((li) => li.textContent.includes("Cloudflare"));
assert.ok(cfCard, "Cloudflare instalado aparece en Instalados");
[...cfCard.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Conectar")?.click();
await sleep(80);
const cfDialog = cDoc.querySelector('[data-connector-dialog="ai.danil.cloudflare"]');
assert.ok(cfDialog, "Conectar abre la cuenta de Cloudflare por OAuth (Pipes)");
assert.equal(cDoc.querySelector("[data-extension-secret-dialog]"), null, "no pide pegar un token");
assert.ok(!/[{}]/.test(cfDialog.textContent), "ninguna llave sin reemplazar en el diálogo");
[...cfDialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancelar")?.click();
await sleep(60);
// Enlace del chat `danil://connect?provider=cloudflare` → `connect:cloudflare`: abre la conexión OAuth.
connectorsApp.w.dispatchEvent(new connectorsApp.w.CustomEvent("harness:open-settings", { detail: "connect:cloudflare" }));
await sleep(120);
const cfFromLink = cDoc.querySelector('[data-connector-dialog="ai.danil.cloudflare"]');
assert.ok(cfFromLink, "connect:cloudflare abre la conexión OAuth de Cloudflare");
[...cfFromLink.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancelar")?.click();
await sleep(60);
const notesCard = [...extPanel().querySelectorAll("[data-extensions-catalog] li")].find((li) => li.textContent.includes("Notas"));
assert.ok(notesCard, "el plugin solo OAuth aparece en el catálogo");
[...notesCard.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Instalar")?.click();
for (let i = 0; i < 40 && !cDoc.querySelector('[data-connector-dialog="ai.danil.notes"]'); i++) await sleep(50);
assert.ok(cDoc.querySelector('[data-connector-dialog="ai.danil.notes"]'), "instalar un plugin OAuth ofrece conectarlo");
assert.equal(cDoc.querySelector("[data-extension-secret-dialog]"), null, "instalar un plugin OAuth no pide token");
[...cDoc.querySelector('[data-connector-dialog="ai.danil.notes"]').querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancelar")?.click();
await sleep(60);
assert.ok(extPanel().querySelector("[data-mcp-servers-section]") === mcpSection, "la sección MCP no se vuelve a montar al recargar el catálogo");
const managedRow = mcpSection.querySelector('[data-mcp-server="danil"]');
const customRow = mcpSection.querySelector('[data-mcp-server="crm-inicial"]');
assert.ok(managedRow && customRow, "both managed and custom MCP rows render");
assert.ok(managedRow.textContent.includes("Integrado"), "managed MCP shows built-in badge");
assert.equal(managedRow.querySelector("button"), null, "managed MCP cannot be removed");
assert.ok(!customRow.textContent.includes("secret"), "custom MCP masks secrets in URL");
[...mcpSection.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Agregar MCP")?.click();
await sleep(80);
const mcpDialog = cDoc.querySelector("[data-custom-mcp-dialog]");
assert.ok(mcpDialog, "Agregar MCP opens custom MCP dialog");
const typeVal = (el, val) => { el.value = val; el.dispatchEvent(new connectorsApp.w.InputEvent("input", { bubbles: true })); };
typeVal(mcpDialog.querySelector("#custom-mcp-name"), "danil-crm");
typeVal(mcpDialog.querySelector("#custom-mcp-url"), "https://crm-mcp.danil.ai/mcp");
const authSel = mcpDialog.querySelector("#custom-mcp-auth");
authSel.value = "bearer";
authSel.dispatchEvent(new connectorsApp.w.Event("change", { bubbles: true }));
await sleep(40);
typeVal(mcpDialog.querySelector("#custom-mcp-token"), "dnl_crm_test_123");
[...mcpDialog.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Agregar servidor")?.click();
await sleep(120);
assert.equal(addedMcpBlocks.length, 1, "add_mcp_servers was called once");
assert.deepEqual(JSON.parse(addedMcpBlocks[0]), {
  mcpServers: {
    "danil-crm": {
      url: "https://crm-mcp.danil.ai/mcp",
      headers: { Authorization: "Bearer dnl_crm_test_123" },
    },
  },
});
const newRow = mcpSection.querySelector('[data-mcp-server="danil-crm"]');
assert.ok(newRow, "newly added MCP server appears after store invalidation");
[...newRow.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Quitar")?.click();
await sleep(60);
const confirmBox = newRow.querySelector('[data-mcp-remove-confirm="danil-crm"]');
assert.ok(confirmBox, "removing shows inline confirmation");
[...confirmBox.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Quitar servidor")?.click();
await sleep(120);
assert.deepEqual(removedMcpNames, ["danil-crm"]);
assert.equal(mcpSection.querySelector('[data-mcp-server="danil-crm"]'), null, "removed MCP server leaves list");
assert.deepEqual(connectorsApp.failures, []);
/**
 * El selector de lengua dice la lengua que se acaba de poner, también
 * mientras el disco no ha terminado de guardarla. Si cambiar de lengua
 * remonta General, el selector nuevo relee la anterior y queda un paso atrás.
 */
let savedLanguage = null;
const languageSaves = [];
const languageApp = await boot("listo", "language-select", {
  ...RESPONSES,
  list_workspaces: () => ({ workspaces: [{ id: "w", name: "W", context_root: null, lengua: savedLanguage }], active: "w" }),
  list_language_packs: [], list_bundled_language_packs: [],
  set_workspace_language: ({ lengua: language }) =>
    new Promise((resolve) => languageSaves.push(() => { savedLanguage = language; resolve(null); })),
});
const languageDoc = languageApp.w.document;
languageDoc.querySelector('button[aria-label="Configuración"]')?.click();
await sleep(100);
languageDoc.querySelector("#cfg-tab-general")?.click();
await sleep(50);
const languageSelect = () =>
  [...languageDoc.querySelectorAll("select")].find((s) => s.querySelector('option[value="en"]') && s.querySelector('option[value=""]'));
const pickLanguage = async (code) => {
  const select = languageSelect();
  select.value = code;
  select.dispatchEvent(new languageApp.w.Event("change", { bubbles: true }));
  await sleep(80);
};
assert.equal(languageDoc.querySelector("#cfg-sub-languages"), null, "Languages tab was removed from Preferences");
assert.ok(languageSelect(), "General shows the language select");
assert.equal(languageSelect().querySelector("optgroup"), null, "no uninstalled language pack optgroup");
assert.equal(languageSelect().querySelector('option[value="yua"]')?.textContent, "Maayatʼaan", "Maayatʼaan is available out of the box");
await pickLanguage("yua");
assert.equal(languageDoc.documentElement.lang, "yua");
assert.equal(languageSelect().value, "yua", "the select names Maayatʼaan right after switching");
assert.equal(languageSelect().getAttribute("aria-label"), "Tʼaan", "UI switches to Maayatʼaan");
await pickLanguage("en");
assert.equal(languageDoc.documentElement.lang, "en");
assert.equal(languageSelect().value, "en", "the select names the language just applied");
await pickLanguage("es");
assert.equal(languageDoc.documentElement.lang, "es");
assert.equal(languageSelect().value, "es");
languageSaves.splice(0).forEach((save) => save());
assert.deepEqual(languageApp.failures, []);
/** Configuración global administra solo agentes del workspace, incluso sin carpetas. */
const ownAgents = [
  { name: "giskard-po", scope: { kind: "project", id: "app" }, description: "Proyecto." },
  { name: "notas-de-version", scope: { kind: "workspace" }, description: "Escribe las notas." },
  { name: "ventas", scope: { kind: "workspace" }, package: "business", description: "Ventas." },
];
const declaration = a => ({ name: a.name, description: a.description, instructions: "Trabaja.", tools: [], model: null, origin: `/ws/.agents/agents/${a.name}/agent.md`, folder: `/ws/.agents/agents/${a.name}`, providers: ["claude"], own: true, own_scope: a.scope, package: a.package });
const createdItems = [];
const deletedItems = [];
const agentsApp = await boot("listo", "settings-agents", {
  ...RESPONSES,
  list_projects: [],
  list_language_packs: [], list_bundled_language_packs: [],
  list_agent_profiles: {},
  list_machine_agents: () => structuredClone({
    own: ownAgents.map(a => ({ agent: declaration(a), profile: {}, folders: [], all_folders: true, blocked: [], catalog_taken: null })),
    repository: [{ agent: { ...declaration({ name: "repo-qa", description: "Repositorio." }), own: false, own_scope: null }, profile: {}, folders: ["app"] }],
  }),
  create_agent: ({ name, description, scope }) => {
    createdItems.push([name, scope]);
    const a = { name, scope, description };
    ownAgents.push(a);
    return { agent: declaration(a), eclipsado_por: null };
  },
  delete_agent: args => { deletedItems.push(args); ownAgents.splice(ownAgents.findIndex(a => a.name === args.name), 1); return null; },
  save_agent_profile: () => null,
});
const agDoc = agentsApp.w.document;
await sleep(150);
assert.ok(agDoc.querySelector('[role="group"][aria-label="Danil Bots"] button[aria-label="Nuevo Danil Bot"]'), "el alta permanece disponible sin agentes ni proyectos");
assert.equal(agDoc.querySelector('[data-dock-loading]'), null, "el workspace vacío termina de cargar");
const buttonWith = (root, text) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
const ownItem = name => [...agDoc.querySelectorAll('section[aria-labelledby="agents-own"] [role="listitem"]')].find(li => li.dataset.agentEntry === name || li.textContent.includes(name));
const settingsPanel = () => agDoc.querySelector("#cfg-panel");
agDoc.querySelector('button[aria-label="Configuración"]').click();
await sleep(100);
agDoc.querySelector("#cfg-tab-agents-skills").click();
for (let i = 0; i < 120 && !ownItem("notas-de-version"); i++) await sleep(25);
assert.ok(ownItem("notas-de-version"));
assert.ok(ownItem("ventas"));
assert.equal(ownItem("giskard-po"), undefined, "los instalados en proyectos no aparecen en configuración global");
assert.doesNotMatch(settingsPanel().textContent, /repo-qa|\.agents|\/ws\//, "ni repositorios ni rutas internas");
assert.equal(buttonWith(ownItem("ventas"), "Eliminar agente"), undefined, "Business no ofrece eliminar");
buttonWith(settingsPanel(), "Agregar nuevo agente").click();
await sleep(100);
const newItem = [...agDoc.querySelectorAll('[role="dialog"]')].find(d => d.textContent.includes("Nuevo agente"));
assert.ok(newItem, "crear funciona sin ningún proyecto");
assert.equal([...newItem.querySelectorAll("option")].some(o => o.value === "project"), false, "configuración solo crea en workspace");
const typeText = (field, text) => { field.value = text; field.dispatchEvent(new agentsApp.w.InputEvent("input", { bubbles: true })); };
const [nameInput, descriptionInput] = newItem.querySelectorAll("input");
typeText(nameInput, "Revisor");
typeText(descriptionInput, "Revisa antes de que aterrice.");
typeText(newItem.querySelector("textarea"), "Con criterio.");
buttonWith(newItem, "Crear").click();
await sleep(200);
assert.deepEqual(createdItems, [["revisor", { kind: "workspace" }]]);
assert.ok(ownItem("revisor"), "crear refresca la lista");
buttonWith(ownItem("revisor"), "Eliminar agente").click();
await sleep(80);
let deletion = agDoc.querySelector('[role="alertdialog"]');
assert.ok(deletion, "eliminar pide confirmar");
assert.match(deletion.textContent, /memoria/);
buttonWith(deletion, "Cancelar").click();
await sleep(80);
assert.equal(deletedItems.length, 0, "cancelar conserva el agente");
buttonWith(ownItem("revisor"), "Eliminar agente").click();
await sleep(80);
deletion = agDoc.querySelector('[role="alertdialog"]');
buttonWith(deletion, "Eliminar").click();
await sleep(200);
assert.deepEqual(deletedItems, [{ project: "", name: "revisor" }]);
assert.equal(ownItem("revisor"), undefined);
assert.ok(ownItem("ventas"));
assert.deepEqual(agentsApp.failures, []);
/**
 * El selector de workspace en Configuración muestra el workspace activo, quita
 * la división «Tú» / «Este workspace» y la pestaña retirada «Barra de workspaces»,
 * cierra su menú con Escape sin cerrar Configuración, y cambiar de workspace
 * recarga los datos de la sección activa manteniendo abierto el diálogo.
 */
let selectorSpaces = {
  workspaces: [
    { id: "w", name: "Acme", context_root: null, sessions: 0, account: { org: "org-w", account_id: "ctx-w" } },
    { id: "w2", name: "Beta", context_root: null, sessions: 0, account: { org: "org-w2", account_id: "ctx-w2" } },
  ],
  active: "w",
};
const workspaceChanges = [];
const agentsReads = [];
const selectorContexts = [
  { context_id: "ctx-w", org: "org-w", org_name: "Acme", plan: "pro", workspaces: "all", role: "owner" },
  { context_id: "ctx-w2", org: "org-w2", org_name: "Beta", plan: "pro", workspaces: "all", role: "owner" },
];
const selectorApp = await boot("listo", "settings-workspace-selector", {
  ...RESPONSES,
  machine_list: [{ id: "local", local: true, active: true, on: true, hosts: true }],
  list_workspaces: () => selectorSpaces,
  workspaces_startup: () => selectorSpaces,
  list_language_packs: [], list_bundled_language_packs: [],
  danil_session_status: () => ({
    state: "connected",
    default_context: "ctx-w",
    sessions: [{ family: "fam-1", email: "user@example.com", contexts: selectorContexts }],
  }),
  danil_edge_fetch: (args) => {
    if (args.path === "/v1/identity/me") return { status: 200, body: { id: "person" } };
    if (args.path === "/v1/workspaces") {
      return {
        status: 200,
        body: {
          items: [
            { id: "acc-w", org: "org-w", name: "Acme", engine_workspace_id: "w" },
            { id: "acc-w2", org: "org-w2", name: "Beta", engine_workspace_id: "w2" },
          ],
        },
      };
    }
    return { status: 404, body: {} };
  },
  set_active_workspace: ({ id }) => {
    workspaceChanges.push(id);
    selectorSpaces = { ...selectorSpaces, active: id };
  },
  list_machine_agents: () => {
    agentsReads.push(selectorSpaces.active);
    return {
      workspace: selectorSpaces.active,
      own: [{
        agent: {
          name: selectorSpaces.active === "w2" ? "beta-agent" : "acme-agent",
          description: "Agente del workspace",
          package: null,
          managed: selectorSpaces.active === "w2",
          own_scope: { kind: "workspace" },
        },
        profile: { display_name: null },
        folders: [],
      }],
    };
  },
});
for (let i = 0; i < 80 && !selectorApp.w.document.querySelector('[data-workspace-context="ctx-w2"]'); i++) await sleep(25);
const sDoc = selectorApp.w.document;
sDoc.querySelector('button[aria-label="Configuración"]')?.click();
await sleep(120);
const railText = sDoc.querySelector('aside[aria-label="Secciones de configuración"]')?.textContent ?? "";
assert.ok(!railText.includes("Este workspace"), "el riel ya no separa «Este workspace»");
assert.ok(![...sDoc.querySelectorAll('aside p')].some((p) => p.textContent?.trim() === "Tú"), "el riel ya no muestra el encabezado «Tú»");
assert.equal(sDoc.querySelector("#cfg-tab-preferences"), null, "la entrada «Preferencias» quedó vacía y fue retirada");
assert.equal(sDoc.querySelector("#cfg-sub-workspaces"), null, "la pestaña «Barra de workspaces» fue retirada");
sDoc.querySelector("#cfg-tab-agents-skills")?.click();
for (let i = 0; i < 60 && !sDoc.querySelector("#cfg-panel")?.textContent?.includes("acme-agent"); i++) await sleep(25);
assert.ok(sDoc.querySelector("#cfg-panel")?.textContent?.includes("acme-agent"), "Agentes muestra los del workspace inicial");
const selectorTrigger = () => sDoc.querySelector("aside [data-settings-workspace-trigger]");
assert.ok(selectorTrigger(), "el selector de workspace vive en el encabezado del riel");
assert.ok(selectorTrigger().textContent.includes("Acme"), "el selector muestra el workspace activo");
selectorTrigger().click();
await sleep(80);
assert.ok(sDoc.querySelector("[data-settings-workspace-menu]"), "el clic despliega el menú de workspaces");
sDoc.dispatchEvent(new selectorApp.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
await sleep(80);
assert.equal(sDoc.querySelector("[data-settings-workspace-menu]"), null, "Escape cierra el menú del selector");
assert.ok(sDoc.querySelector("#cfg-panel"), "Escape sobre el selector no cierra Configuración");
selectorTrigger().click();
await sleep(80);
const betaOption = sDoc.querySelector('[data-settings-workspace-option="w2"]');
assert.ok(betaOption, "el menú lista el otro workspace");
workspaceChanges.length = 0;
betaOption.click();
for (let i = 0; i < 80 && !sDoc.querySelector("#cfg-panel")?.textContent?.includes("beta-agent"); i++) await sleep(25);
assert.deepEqual(workspaceChanges, ["w2"], "elegir otro workspace cambia el activo");
assert.ok(sDoc.querySelector("#cfg-panel"), "cambiar de workspace mantiene Configuración abierta");
assert.ok(selectorTrigger().textContent.includes("Beta"), "el selector refleja el workspace nuevo");
assert.ok(sDoc.querySelector("#cfg-panel").textContent.includes("beta-agent"), "la sección activa recarga los datos del nuevo workspace");
assert.ok(sDoc.querySelector("#cfg-panel").textContent.includes("Organización"), "un elemento gestionado muestra insignia discreta de organización");
assert.ok(agentsReads.includes("w") && agentsReads.includes("w2"), "se consultaron los datos de ambos workspaces");
assert.deepEqual(selectorApp.failures, []);

// Los árboles montados conservan sus relojes: el proceso no termina solo.
process.exit(0);
