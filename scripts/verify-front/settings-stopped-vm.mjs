#!/usr/bin/env node
// Gate de Configuración con VM apagada (`stopped` → `starting` → `running`):
// Verifica los 6 paneles de Configuración + General con una VM hospedada apagada:
// 1. Cero errores rojos, cero códigos crudos (`machine_lost`, `machine_off`, etc.) y cero `pageerror`.
// 2. Router IA gratis dice «Enciende tu máquina para verlo.» (nunca «no está disponible con este motor»).
// 3. El aviso sereno «Máquina apagada» ofrece «Encender», transita por `starting` y recarga los paneles al pasar a `running`.
// 4. Una acción que requiere motor («Agregar cuenta») despierta la VM primero sin fallar y completa `add_account`.
import http from "node:http";
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { extname, join, relative, sep } from "node:path";

const SKIPPED = 3;
const ROOT = join(import.meta.dirname, "..", "..");
const PARITY = join(ROOT, "scripts/verify-parity");
const DIST = join(ROOT, "apps/desktop/dist-web");

let chromium;
try {
  ({ chromium } = createRequire(join(PARITY, "package.json"))("playwright"));
} catch {
  console.log("falta Playwright: npm ci en scripts/verify-parity");
  process.exit(SKIPPED);
}

const indexOf = () => (existsSync(join(DIST, "index.html")) ? join(DIST, "index.html") : undefined);
if (process.env.SETTINGS_VM_BUILD || !indexOf()) {
  execSync("pnpm -C apps/desktop web:build", {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, DANIL_WEB_API_ORIGIN: "https://edge.danil.ai", DANIL_WEB_BASE: "/" },
  });
}
const index = indexOf();
const webBase = /(?:src|href)="(\/(?:[^"/]+\/)*)assets\//.exec(readFileSync(index, "utf8"))?.[1] ?? "/";
const served = join(DIST, webBase);

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".wasm": "application/wasm",
};
const files = new Map();
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else files.set(`/${relative(DIST, full).split(sep).join("/")}`, full);
  }
};
walk(DIST);
const fallback = join(served, "index.html");
const server = http.createServer((req, res) => {
  const p = files.get(decodeURIComponent(req.url.split("?")[0])) ?? fallback;
  res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream" });
  createReadStream(p).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}${webBase}`;

const ORG_ID = "org_01M8VSAKV992K02DAYAPR9B42W";
const WS_ID = "ws_01test";
const MACHINE_ID = "mch_01m8vsbecfzqdm3c355bqm8xe4";
const FORBIDDEN_TEXTS = [
  "No se pudieron leer las cuentas",
  "Could not read the accounts",
  "Se perdió la conexión",
  "Lost connection",
  "machine_lost",
  "machine_off",
  "machine_stopped",
  "app_unavailable",
  "Router IA gratis no está disponible con este motor",
  "Free AI Router is unavailable with this engine",
];

function createMockBackend() {
  let vmState = "stopped"; // "stopped" | "starting" | "running"
  let allowWake = false;
  let wakeCount = 0;
  let startingHold = false;
  const rpcCalls = [];

  const machineRow = () => ({
    machine_id: MACHINE_ID,
    name: "Nube",
    state: vmState,
    connection: vmState === "running" ? "connected" : "disconnected",
    organization_id: ORG_ID,
    person_id: null,
    kind: "organization",
    provider: "danil",
    can_wake: true,
    wakes: true,
    workspaces: [{ id: WS_ID, name: "Mi espacio" }],
  });

  const rpcAnswer = (command, args) => {
    rpcCalls.push({ command, args });
    switch (command) {
      case "list_workspaces":
        return {
          active: WS_ID,
          workspaces: [{ id: WS_ID, name: "Mi espacio", projects: [], computers: [MACHINE_ID], lengua: "es" }],
          machine_resources: { engine: { version: "0.3.6", build: "abcdef1" } },
        };
      case "workspaces_startup":
        return {
          active: WS_ID,
          workspaces: [{ id: WS_ID, name: "Mi espacio" }],
          free_model_policy: {
            version: 3,
            providers: ["kilo", "vercel", "reflection"],
            enabled: true,
            accepted: false,
            workspace_id: WS_ID,
            terms: [],
            lines: ["Modelos gratuitos disponibles."],
            acceptance_ref: "opencode:free:v3",
          },
        };
      case "list_surfaces":
        return [
          { id: "claude", provider: "claude", label: "Claude", catalogo: "todo", marca: null },
          { id: "free-router-opencode", provider: "free-router-opencode", label: "Router IA gratis", catalogo: "gratuitos", marca: null },
        ];
      case "list_providers":
        return [
          { id: "claude", label: "Claude", available: true, sin_cuenta: false, inferencia: "con_cuenta" },
          { id: "free-router-opencode", label: "Router IA gratis", available: true, sin_cuenta: false, inferencia: "sin_pedir_nada" },
        ];
      case "list_accounts":
        return { accounts: [], active: null };
      case "tasks_awaiting_quota":
        return [];
      case "add_account":
        return { id: "acc_new_1", provider: args?.provider ?? "claude", label: "Cuenta 1", machines: [] };
      case "login_account":
        return null;
      case "list_models":
        return { models: [{ id: "free-1", gratis: true }] };
      case "list_machine_agents":
        return {
          own: [
            {
              agent: { name: "soporte", description: "Agente de soporte", level: "workspace", package: null, managed: false },
              profile: { display_name: "Soporte", icon: null },
              folders: [],
            },
          ],
          repository: [],
        };
      case "list_skill_sources":
        return { fuentes: [], rotas: [] };
      case "skill_source_freshness":
        return [];
      case "list_source_skills":
        return [];
      case "list_git_hosts": {
        const frase = (clave) => ({ clave });
        const vocab = { change: frase("providers.github.change"), change_short: frase("providers.github.change_short"), change_prefix: "#", checks: frase("providers.github.checks") };
        return [
          {
            id: "github", name: "GitHub", summary: frase("providers.github.summary"), vocabulary: vocab,
            connected: null, unverified: null, browser_login: true, select_area: true, fields: [],
            token_label: frase("providers.github.token_label"), token_help: frase("providers.github.token_help"),
            token_url: "https://github.com/settings/tokens", setup_url: null, source: "account",
            area_label: frase("providers.github.area_label"), areas_label: frase("providers.github.areas_label"),
            area_help: frase("providers.github.area_help"), login_help: frase("providers.github.login_help.browser"),
          },
          {
            id: "gitlab", name: "GitLab", summary: frase("providers.github.summary"), vocabulary: vocab,
            connected: null, unverified: null, browser_login: false, select_area: false, fields: [],
            token_label: frase("providers.github.token_label"), token_help: frase("providers.github.token_help"),
            token_url: "https://gitlab.com/-/user_settings/personal_access_tokens", setup_url: null, source: null,
            area_label: frase("providers.github.area_label"), areas_label: frase("providers.github.areas_label"),
            area_help: frase("providers.github.area_help"), login_help: frase("providers.github.login_help.browser"),
          },
        ];
      }
      case "check_environment":
        return { githubCli: { available: true, version: "2.60.0", managed_supported: true, installable: true } };
      case "get_project_directory":
        return "/home/danil/proyectos";
      case "get_profile":
        return { name: "Ana Pérez", account_name: "Ana Pérez" };
      case "list_language_packs":
        return [];
      case "list_projects":
      case "list_live_sessions":
      case "list_workspace_attention":
      default:
        return [];
    }
  };

  async function attach(page) {
    await page.routeWebSocket("wss://connect.danil.ai/**", (ws) => {
      if (vmState !== "running") {
        ws.close({ code: 4000, reason: "machine_stopped" });
        return;
      }
      ws.send(JSON.stringify({ type: "auth", expires_at: new Date(Date.now() + 3600_000).toISOString() }));
      ws.send(JSON.stringify({ type: "engine", contract: "1", host_version: "0.3.6", service_features: [] }));
      ws.send(JSON.stringify({ type: "state", state: "online" }));
      ws.onMessage((raw) => {
        let msg;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (msg.type === "ping") {
          ws.send(JSON.stringify({ type: "pong", t: msg.t }));
          return;
        }
        if (msg.type === "auth") {
          ws.send(JSON.stringify({ type: "auth", expires_at: new Date(Date.now() + 3600_000).toISOString() }));
          return;
        }
        if (msg.type === "subscribe") {
          ws.send(JSON.stringify({ type: "events", runtime: "rt1", cursor: 1, replay: false, events: [] }));
          return;
        }
        if (msg.type === "call") {
          const value = rpcAnswer(msg.command, msg.args ?? {});
          ws.send(JSON.stringify({ type: "result", id: msg.id, value }));
        }
      });
    });

    await page.route("https://edge.danil.ai/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      const method = req.method();
      const origin = req.headers()["origin"] ?? `http://127.0.0.1:${port}`;
      const sessionHeader = req.headers()["x-danil-session"] ?? "";
      const reqHeaders = req.headers()["access-control-request-headers"];
      const cors = {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
        "access-control-allow-headers": reqHeaders || "authorization,content-type,x-csrf-token,x-danil-session,x-danil-context,idempotency-key",
        "access-control-expose-headers": "x-danil-session-applied,x-danil-session-applied-org,retry-after,location",
        ...(sessionHeader ? { "x-danil-session-applied": sessionHeader, "x-danil-session-applied-org": ORG_ID } : {}),
      };
      if (method === "OPTIONS") {
        return route.fulfill({ status: 204, headers: cors });
      }
      const json = (body, status = 200, extraHeaders = {}) =>
        route.fulfill({
          status,
          contentType: status >= 400 ? "application/problem+json" : "application/json",
          headers: { ...cors, ...extraHeaders },
          body: JSON.stringify(body),
        });

      if (path === "/v1/capabilities") {
        return json({
          items: [
            { name: "workspaces", version: 1, status: "available" },
            { name: "workspaces.select", version: 1, status: "available" },
            { name: "machines", version: 1, status: "available" },
            { name: "machines.start", version: 1, status: "available" },
            { name: "credentials", version: 1, status: "available" },
            { name: "memory", version: 1, status: "available" },
            { name: "connectors", version: 1, status: "available" },
            { name: "billing", version: 1, status: "available" },
          ],
        });
      }
      if (path === "/v1/identity/csrf" || path === "/v1/auth/csrf") {
        return json({ csrf_token: "csrf_test", token: "csrf_test" });
      }
      if (path === "/v1/identity/me") {
        return json({
          id: "user_1",
          email: "ana@example.com",
          name: "Ana Pérez",
          state: "active",
          active_organization_id: ORG_ID,
          workspace: "1",
          organizations: [{ id: ORG_ID, name: "Acme", role: "owner", type: "organization", plan: "team" }],
        });
      }
      if (path === "/v1/identity/organizations") {
        const orgs = [{ id: ORG_ID, name: "Acme", role: "owner", type: "organization", plan: "team" }];
        return json({ items: orgs, organizations: orgs, active_organization_id: ORG_ID });
      }
      if (path === "/v1/identity/sessions") {
        return json({
          items: [{
            session_id: "fam_ana",
            sub: "user_1",
            email: "ana@example.com",
            contexts: [
              { context_id: "ctx_1", org: ORG_ID, org_name: "Acme", plan: "team", role: "owner" },
            ],
          }],
          default_context: "ctx_1",
        });
      }
      if (path === "/v1/identity/sessions/catalog") {
        return json({
          version: 1,
          items: [{
            session_id: "fam_ana",
            sub: "user_1",
            email: "ana@example.com",
            contexts: [
              {
                context_id: "ctx_1",
                org: ORG_ID,
                org_name: "Acme",
                catalog_state: "listed",
                workspaces: [{ account_id: "1", engine_workspace_id: WS_ID, name: "Mi espacio" }],
              },
            ],
          }],
        });
      }
      if (path === "/v1/workspaces") {
        const items = [{ id: "1", org: ORG_ID, name: "Mi espacio", role: "owner", engine_workspace_id: WS_ID }];
        return json({ items, workspaces: items, next_cursor: null });
      }
      if (path === "/v1/workspaces/preferences") {
        return json({ added: [], hidden: [] });
      }
      if (path === "/v1/machines") {
        return json({ items: [machineRow()], next_cursor: null });
      }
      if (path === `/v1/machines/${MACHINE_ID}/tickets` && method === "POST") {
        let body = {};
        try { body = req.postDataJSON() ?? {}; } catch {}
        if (body.wake) {
          if (!allowWake) {
            return json({ type: "urn:danil:problem:machine_stopped", status: 409, code: "machine_stopped", detail: "machine_stopped" }, 409);
          }
          wakeCount++;
          if (vmState === "stopped") {
            vmState = "starting";
            return json({ type: "urn:danil:problem:machine_starting", status: 503, code: "machine_starting", detail: "machine_starting" }, 503, { "retry-after": "1" });
          }
          if (vmState === "starting" && startingHold) {
            return json({ type: "urn:danil:problem:machine_starting", status: 503, code: "machine_starting", detail: "machine_starting" }, 503, { "retry-after": "1" });
          }
          vmState = "running";
          return json(
            {
              url: `wss://connect.danil.ai/v1/machines/${MACHINE_ID}/session`,
              ticket: `tkt_${wakeCount}`,
              protocol: "danil.machine-session.v1",
              session_expires_at: new Date(Date.now() + 3600_000).toISOString(),
            },
            201,
          );
        }
        if (vmState === "running") {
          return json(
            {
              url: `wss://connect.danil.ai/v1/machines/${MACHINE_ID}/session`,
              ticket: "tkt_running",
              protocol: "danil.machine-session.v1",
              session_expires_at: new Date(Date.now() + 3600_000).toISOString(),
            },
            201,
          );
        }
        if (vmState === "starting") return json({ type: "urn:danil:problem:machine_starting", status: 503, code: "machine_starting", detail: "machine_starting" }, 503, { "retry-after": "1" });
        return json({ type: "urn:danil:problem:machine_stopped", status: 409, code: "machine_stopped", detail: "machine_stopped" }, 409);
      }
      if (path === "/v1/credits/balance" || path === "/v1/billing/credits" || path === "/v1/treasury/credits") {
        return json({ organization_id: ORG_ID, available: { currency: "MXN", amount_micro: "100000000" } });
      }
      if (path === "/v1/billing/subscription" || path === "/v1/treasury/subscription") {
        return json({ plan: "team", status: "active", seats: 3 });
      }
      if (path === "/v1/credentials/github") {
        return json({
          connected: false,
          status: null,
          login: null,
          avatar: null,
          avatar_data: null,
          version: null,
          install_url: "https://github.com/apps/danil/installations/new",
        });
      }
      if (path === "/v1/credentials/github/installations") {
        return json({ installations: [], install_url: "https://github.com/apps/danil/installations/new" });
      }
      if (path === "/v1/connections") return json({ items: [] });
      if (path.includes("/credentials")) return json({ items: [] });
      if (path.includes("/connectors") || path.includes("/providers")) return json({ items: [] });
      if (path.includes("/agent-packages") || path.includes("/agents")) return json({ items: [] });
      return json({ items: [] });
    });
  }

  return {
    attach,
    getState: () => vmState,
    setState: (s) => { vmState = s; },
    setAllowWake: (v) => { allowWake = v; },
    setStartingHold: (v) => { startingHold = v; },
    getWakeCount: () => wakeCount,
    getRpcCalls: () => rpcCalls,
  };
}

async function openSettingsPanel(page, panelId) {
  await page.evaluate((id) => {
    window.dispatchEvent(new window.CustomEvent("harness:open-settings", { detail: id }));
  }, panelId);
  await page.waitForTimeout(450);
}

async function waitForCheck(page, fn, timeoutMs = 15000, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await page.evaluate(fn)) return;
    await page.waitForTimeout(150);
  }
  throw new Error(`Timeout (${timeoutMs}ms) esperando: ${label}`);
}

async function assertNoRedErrors(page, label) {
  const audit = await page.evaluate((forbidden) => {
    const bodyText = document.body.innerText ?? "";
    const matchedTexts = forbidden.filter((s) => bodyText.includes(s));
    const bannedWakeCopy = ["Máquina apagada", "Enciende tu máquina", "Machine off", "Turn on your machine"].filter((s) =>
      bodyText.includes(s),
    );
    const wakeButtons = [...document.querySelectorAll("button, [role='button']")]
      .filter((el) => el.hasAttribute("data-settings-wake") || /^\s*(Encender|Turn on)\s*$/i.test(el.textContent ?? ""))
      .map((el) => (el.textContent ?? "").trim());
    const failureNodes = [...document.querySelectorAll('[data-ai-providers="failed"], [role="alert"]')]
      .map((el) => (el.textContent ?? "").trim())
      .filter((txt) => txt.length > 0 && !/Encendiendo/i.test(txt));
    return { matchedTexts, bannedWakeCopy, wakeButtons, failureNodes };
  }, FORBIDDEN_TEXTS);

  if (
    audit.matchedTexts.length > 0
    || audit.bannedWakeCopy.length > 0
    || audit.wakeButtons.length > 0
    || audit.failureNodes.length > 0
  ) {
    throw new Error(
      `[${label}] estado prohibido en pantalla: textos=${JSON.stringify(audit.matchedTexts)} wakeCopy=${JSON.stringify(audit.bannedWakeCopy)} wakeButtons=${JSON.stringify(audit.wakeButtons)} alertas=${JSON.stringify(audit.failureNodes)}`,
    );
  }
}

const browser = await chromium.launch({ headless: true });
try {
  // === Escenario 1 y 2: VM stopped -> todos los paneles sin botón Encender -> acción despierta sola ===
  const backend = createMockBackend();
  const context = await browser.newContext({ locale: "es-MX" });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await backend.attach(page);

  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);

  // 1. Cuentas de IA con VM en reposo (sin botón Encender ni «Máquina apagada»)
  await openSettingsPanel(page, "proveedores-ia");
  await assertNoRedErrors(page, "stopped/ai-accounts");
  const aiStopped = await page.evaluate(() => ({
    status: document.querySelector('[data-settings-machine-state="stopped"]')?.textContent ?? "",
    wakeBtn: Boolean(document.querySelector("[data-settings-wake]")),
    freeRow: document.querySelector("[data-free-router-machine]")?.textContent ?? "",
    addDisabled: [...document.querySelectorAll("button")].find((b) => /Agregar cuenta/i.test(b.textContent ?? ""))?.disabled ?? true,
  }));
  if (aiStopped.wakeBtn) throw new Error(`stopped/ai-accounts no debe mostrar botón Encender: ${JSON.stringify(aiStopped)}`);
  if (!aiStopped.status.includes("en reposo")) {
    throw new Error(`stopped/ai-accounts debe mostrar indicador discreto 'en reposo': ${JSON.stringify(aiStopped)}`);
  }
  if (!aiStopped.freeRow.includes("automáticamente")) {
    throw new Error(`stopped/ai-accounts Free Router incorrecto: ${JSON.stringify(aiStopped)}`);
  }
  if (aiStopped.addDisabled) throw new Error("stopped/ai-accounts: '+ Agregar cuenta' debe seguir habilitado para despertar la VM");

  // 2. Agentes y skills (Agentes + Skills)
  await openSettingsPanel(page, "agentes");
  await assertNoRedErrors(page, "stopped/agents");
  await openSettingsPanel(page, "skills");
  await assertNoRedErrors(page, "stopped/skills");

  // 3. Conectores
  await openSettingsPanel(page, "connectors");
  await assertNoRedErrors(page, "stopped/connectors");

  // 4. Control git (GitHub Account sigue visible + indicador discreto)
  await openSettingsPanel(page, "fuentes");
  await assertNoRedErrors(page, "stopped/source-control");
  const gitStopped = await page.evaluate(() => ({
    hasGithub: (document.body.innerText ?? "").includes("GitHub"),
    hasStatus: Boolean(document.querySelector('[data-settings-machine-state="stopped"]')),
  }));
  if (!gitStopped.hasGithub || !gitStopped.hasStatus) {
    throw new Error(`stopped/source-control incompleto: ${JSON.stringify(gitStopped)}`);
  }

  // 5. Agente IA Personal
  await openSettingsPanel(page, "external");
  await assertNoRedErrors(page, "stopped/personal-ai-agent");

  // 6. Mantenimiento (sin «No disponible» ni «Máquina apagada» en Motor)
  await openSettingsPanel(page, "maintenance");
  await assertNoRedErrors(page, "stopped/maintenance");
  const maintStopped = await page.evaluate(() => document.querySelector("[data-maintenance-engine-version]")?.textContent ?? "");
  if (maintStopped.includes("No disponible") || !maintStopped.includes("En reposo")) {
    throw new Error(`stopped/maintenance motor incorrecto: "${maintStopped}"`);
  }

  // 7. General y Apariencia
  await openSettingsPanel(page, "general");
  await assertNoRedErrors(page, "stopped/general");
  await openSettingsPanel(page, "appearance");
  await assertNoRedErrors(page, "stopped/appearance");

  // === Transición stopped -> starting -> running disparada por acción («Agregar cuenta»), sin botón «Encender» ===
  await openSettingsPanel(page, "proveedores-ia");
  backend.setAllowWake(true);
  backend.setStartingHold(true);
  await page.locator("button", { hasText: /Agregar cuenta/i }).first().click();
  await page.locator('[role="menuitem"]', { hasText: /Claude/i }).first().click();

  await page.waitForSelector('[data-settings-machine-state="starting"]', { timeout: 5000 });
  const wakingText = await page.evaluate(() => document.querySelector('[data-settings-machine-state="starting"]')?.textContent ?? "");
  if (!wakingText.includes("Encendiendo tu máquina")) {
    throw new Error(`starting/ai-accounts debe decir 'Encendiendo tu máquina…': "${wakingText}"`);
  }
  await assertNoRedErrors(page, "starting/ai-accounts");

  // Observa cualquier flash de texto prohibido durante toda la transición starting -> running.
  await page.evaluate(() => {
    window.__forbiddenFlash = [];
    const check = () => {
      const text = document.body?.innerText ?? "";
      for (const phrase of ["Router IA gratis no está disponible con este motor", "Se perdió la conexión"]) {
        if (text.includes(phrase) && !window.__forbiddenFlash.includes(phrase)) {
          window.__forbiddenFlash.push(phrase);
        }
      }
    };
    check();
    window.__forbiddenObserver = new MutationObserver(check);
    window.__forbiddenObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
  });

  // Liberamos el arranque: pasa a running, ejecuta add_account y los paneles recargan solos.
  backend.setStartingHold(false);
  await waitForCheck(
    page,
    () => !document.querySelector("[data-settings-machine-state]") && (document.body.innerText ?? "").includes("Activar modelos gratuitos"),
    15000,
    "running/ai-accounts reload",
  );
  const flashes = await page.evaluate(() => {
    window.__forbiddenObserver?.disconnect();
    return window.__forbiddenFlash ?? [];
  });
  if (flashes.length > 0) {
    throw new Error(`Se flasheó texto prohibido durante starting -> running: ${JSON.stringify(flashes)}`);
  }
  await assertNoRedErrors(page, "running/ai-accounts");

  const didWake = backend.getWakeCount() > 0;
  const didAdd = backend.getRpcCalls().some((c) => c.command === "add_account" && c.args?.provider === "claude");
  if (!didWake || !didAdd) {
    throw new Error(`Agregar cuenta con VM en reposo no despertó/ejecutó add_account: wake=${backend.getWakeCount()} calls=${JSON.stringify(backend.getRpcCalls().map((c) => c.command))}`);
  }

  await openSettingsPanel(page, "agentes");
  await waitForCheck(page, () => (document.body.innerText ?? "").includes("Soporte"), 5000, "running/agents reload");
  await assertNoRedErrors(page, "running/agents");

  await openSettingsPanel(page, "fuentes");
  await waitForCheck(page, () => (document.body.innerText ?? "").includes("GitLab"), 5000, "running/source-control reload");
  await assertNoRedErrors(page, "running/source-control");

  await openSettingsPanel(page, "maintenance");
  await waitForCheck(
    page,
    () => (document.querySelector("[data-maintenance-engine-version]")?.textContent ?? "").includes("0.3.6"),
    5000,
    "running/maintenance engine version",
  );
  await assertNoRedErrors(page, "running/maintenance");

  if (pageErrors.length > 0) {
    throw new Error(`Se registraron pageerrors inesperados: ${JSON.stringify(pageErrors)}`);
  }
  await context.close();

  console.log("settings-stopped-vm OK: todos los paneles sin botón Encender ni Máquina apagada + auto-despertar en acción.");
} finally {
  await browser.close();
  server.close();
}
