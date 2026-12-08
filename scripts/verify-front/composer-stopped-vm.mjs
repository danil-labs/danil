#!/usr/bin/env node
// Gate E2E del compositor con VM detenida (`stopped` -> despertar -> enviar) en Danil Web (`/`) y Danil Móvil (`/m/`):
// 1. Web navegador frío + VM `stopped` (con Antigravity conectada en el motor):
//    - Nunca muestra «Conectar una cuenta» antes de despertar.
//    - El botón Enviar está habilitado tras escribir.
//    - Al enviar, despierta la VM, consulta cuentas/modelos y ejecuta `send_message` con `provider: "antigravity"` y su modelo.
// 2. Web recarga con caché + VM `stopped`:
//    - Hidrata Antigravity desde caché local por `(workspace, máquina)` sin mostrar «Conectar una cuenta».
//    - Al enviar, despierta la VM y ejecuta `send_message` con `provider: "antigravity"` y su modelo.
// 3. Web navegador frío + VM `stopped` sin cuentas reales en el motor:
//    - Antes de enviar no bloquea ni muestra «Conectar una cuenta».
//    - Al enviar, despierta la VM, el motor confirma 0 cuentas utilizables, no envía `send_message`, conserva el borrador y muestra «Conectar una cuenta».
// 4. Móvil (`/m/`) navegador frío + caché con VM `stopped` (cuando `dist-web/m/index.html` está compilado):
//    - El botón Enviar está habilitado con VM `stopped` (frío y caché).
//    - Al enviar, despierta la VM y ejecuta `send_message` con `provider: "antigravity"` y su modelo.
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
if (process.env.COMPOSER_VM_BUILD || !indexOf()) {
  execSync("pnpm -C apps/desktop web:build", {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, DANIL_WEB_API_ORIGIN: "https://edge.danil.ai", DANIL_WEB_BASE: "/" },
  });
}
const index = indexOf();
const webBase = /(?:src|href)="(\/(?:[^"/]+\/)*)assets\//.exec(readFileSync(index, "utf8"))?.[1] ?? "/";
const served = join(DIST, webBase);
const mobileIndex = join(served, "m", "index.html");
const hasMobileBuild = existsSync(mobileIndex);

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
  ".webmanifest": "application/manifest+json",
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
const webFallback = join(served, "index.html");
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
  let p = files.get(urlPath);
  if (!p && urlPath.endsWith("/")) p = files.get(`${urlPath}index.html`);
  if (!p) {
    p = hasMobileBuild && (urlPath === `${webBase}m` || urlPath.startsWith(`${webBase}m/`)) ? mobileIndex : webFallback;
  }
  res.writeHead(200, { "content-type": MIME[extname(p)] ?? "application/octet-stream" });
  createReadStream(p).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}${webBase}`;
const mobileUrl = `http://127.0.0.1:${port}${webBase}m/`;

const ORG_ID = "org_01M8VSAKV992K02DAYAPR9B42W";
const WS_ID = "ws_01test";
const MACHINE_ID = "mch_01m8vsbecfzqdm3c355bqm8xe4";

function createMockBackend() {
  let vmState = "stopped";
  let allowWake = false;
  let hasAccount = true;
  let wakeCount = 0;
  let sendSeq = 0;
  const sentMessages = [];
  const rpcCalls = [];
  const sockets = new Set();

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
        };
      case "list_surfaces":
        return hasAccount
          ? [{ id: "antigravity", provider: "antigravity", label: "Antigravity", catalogo: "todo", usable: true, marca: null, porque: null }]
          : [{ id: "claude", provider: "claude", label: "Claude", catalogo: "todo", usable: false, marca: null, porque: null }];
      case "list_providers":
        return hasAccount
          ? [{ id: "antigravity", label: "Antigravity", available: true, driver: true, path: null, version: null, limits: true }]
          : [];
      case "list_models":
        return hasAccount && args?.provider === "antigravity"
          ? {
              provider: "antigravity",
              models: [{ id: "antigravity-pro", label: "Antigravity Pro", efforts: ["low", "high"], default_effort: "low", gratis: false, note: null }],
              fallback: false,
            }
          : { provider: String(args?.provider ?? ""), models: [], fallback: false };
      case "list_permission_modes":
        return [{ id: "auto", label: { clave: "agents.mode.auto" }, falta: null, por_omision: true }];
      case "send_message": {
        sendSeq++;
        const sessionId = `sess_vm_wake_${sendSeq}`;
        sentMessages.push({
          sessionId,
          provider: args?.provider ?? null,
          model: args?.model ?? null,
          prompt: args?.prompt ?? "",
        });
        return sessionId;
      }
      case "load_session": {
        const last = sentMessages.at(-1);
        return {
          id: args?.id ?? last?.sessionId ?? "sess_vm_wake_1",
          project: args?.project ?? "",
          provider: last?.provider ?? "antigravity",
          model: last?.model ?? "antigravity-pro",
          turns: last ? [{ id: "t1", role: "user", text: last.prompt }] : [],
          updated_at: Date.now(),
        };
      }
      case "turn_authors":
        return { person: "Ana Pérez", agent: "Antigravity" };
      case "list_slash_menu":
        return { commands: [], skills: [] };
      case "list_agents":
        return { agents: [] };
      case "list_agent_profiles":
        return {};
      case "list_projects":
      case "list_live_sessions":
      case "list_active_turns":
      case "list_live_turns":
      case "list_workspace_attention":
      case "list_agent_status":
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
      sockets.add(ws);
      ws.onClose(() => sockets.delete(ws));
      ws.send(JSON.stringify({ type: "auth", expires_at: new Date(Date.now() + 3600_000).toISOString() }));
      ws.send(JSON.stringify({ type: "engine", contract: "1", host_version: "0.3.6", service_features: [] }));
      ws.send(JSON.stringify({ type: "state", state: "online" }));
      ws.onMessage((raw) => {
        let msg;
        try { msg = JSON.parse(String(raw)); } catch { return; }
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
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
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
            contexts: [{ context_id: "ctx_1", org: ORG_ID, org_name: "Acme", plan: "team", role: "owner" }],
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
            contexts: [{
              context_id: "ctx_1",
              org: ORG_ID,
              org_name: "Acme",
              catalog_state: "listed",
              workspaces: [{ account_id: "1", engine_workspace_id: WS_ID, name: "Mi espacio" }],
            }],
          }],
        });
      }
      if (path === "/v1/workspaces") {
        const items = [{ id: "1", org: ORG_ID, name: "Mi espacio", role: "owner", engine_workspace_id: WS_ID }];
        return json({ items, workspaces: items, next_cursor: null });
      }
      if (path === "/v1/workspaces/preferences") return json({ added: [], hidden: [] });
      if (path === "/v1/machines") return json({ items: [machineRow()], next_cursor: null });
      if (path === `/v1/machines/${MACHINE_ID}/tickets` && method === "POST") {
        let body = {};
        try { body = req.postDataJSON() ?? {}; } catch {}
        if (body.wake) {
          if (!allowWake) {
            return json({ type: "urn:danil:problem:machine_stopped", status: 409, code: "machine_stopped", detail: "machine_stopped" }, 409);
          }
          wakeCount++;
          vmState = "running";
          return json({
            url: `wss://connect.danil.ai/v1/machines/${MACHINE_ID}/session`,
            ticket: `tkt_${wakeCount}`,
            protocol: "danil.machine-session.v1",
            session_expires_at: new Date(Date.now() + 3600_000).toISOString(),
            expires_at: new Date(Date.now() + 600_000).toISOString(),
          }, 201);
        }
        if (vmState === "running") {
          return json({
            url: `wss://connect.danil.ai/v1/machines/${MACHINE_ID}/session`,
            ticket: `tkt_live_${Date.now()}`,
            protocol: "danil.machine-session.v1",
            session_expires_at: new Date(Date.now() + 3600_000).toISOString(),
            expires_at: new Date(Date.now() + 600_000).toISOString(),
          }, 201);
        }
        return json({ type: "urn:danil:problem:machine_stopped", status: 409, code: "machine_stopped", detail: "machine_stopped" }, 409);
      }
      if (path === "/v1/credits/balance" || path === "/v1/billing/credits" || path === "/v1/treasury/credits") {
        return json({ organization_id: ORG_ID, available: { currency: "MXN", amount_micro: "100000000" } });
      }
      if (path === "/v1/billing/subscription" || path === "/v1/treasury/subscription") {
        return json({ plan: "team", status: "active", seats: 3 });
      }
      if (path === "/v1/billing/status") {
        return json({ plan: "team", status: "active", seats: { used: 1, included: 3, extra: 0 }, credits: { balance_mxn: 100 } });
      }
      if (path === "/v1/billing/entitlements") {
        return json({ plan: "team", status: "active", features: { cloud_vm: true, credits: true } });
      }
      if (path === "/v1/billing/catalog") return json({ currency: "MXN", plans: [], packs: [] });
      if (path.endsWith("/projects")) return json({ items: [], projects: [], next_cursor: null });
      if (path.includes("/.agents/")) return json({ items: [], files: [] });
      return json({ items: [] });
    });
  }

  return {
    attach,
    setStopped: () => {
      vmState = "stopped";
      allowWake = false;
      for (const ws of sockets) {
        try { ws.close({ code: 4000, reason: "machine_stopped" }); } catch {}
      }
      sockets.clear();
    },
    enableWake: () => { allowWake = true; },
    setHasAccount: (v) => { hasAccount = v; },
    getWakeCount: () => wakeCount,
    sentMessages,
    rpcCalls,
  };
}

const failures = [];
const check = (cond, msg) => {
  if (!cond) {
    failures.push(msg);
    console.error(`  FAIL: ${msg}`);
  } else {
    console.log(`  OK:   ${msg}`);
  }
};

const waitUntil = async (fn, timeoutMs = 15_000, stepMs = 100) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return false;
};

const browser = await chromium.launch({ headless: true });

try {
  // === WEB TESTS (/) ===
  console.log("=== Danil Web (/): compositor con VM detenida ===");
  const webBackend = createMockBackend();
  const webCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "es-MX" });
  const webPage = await webCtx.newPage();
  const webPageErrors = [];
  webPage.on("pageerror", (e) => webPageErrors.push(e.message));
  await webBackend.attach(webPage);

  // 1. Navegador frío + VM stopped (Antigravity conectada en el motor)
  await webPage.goto(baseUrl, { waitUntil: "domcontentloaded" });
  const webInput = webPage.locator("textarea").first();
  await webInput.waitFor({ state: "visible", timeout: 15_000 });
  await webPage.waitForTimeout(800);

  const connectBtnCold = await webPage.locator("button", { hasText: /Conectar una cuenta|Connect an account/i }).count();
  check(connectBtnCold === 0, "Web frío + VM stopped: nunca muestra «Conectar una cuenta»");

  await webInput.fill("Hola con Antigravity en frío");
  const webSendBtn = webPage.locator('button[type="submit"]').first();
  await webSendBtn.waitFor({ state: "visible", timeout: 5_000 });
  const coldDisabled = await webSendBtn.isDisabled();
  check(!coldDisabled, "Web frío + VM stopped: botón Enviar habilitado tras escribir");

  webBackend.enableWake();
  await webSendBtn.click();
  const coldSent = await waitUntil(() => webBackend.sentMessages.length >= 1, 15_000);
  check(coldSent, "Web frío + VM stopped: enviar despierta la VM y ejecuta send_message");
  if (coldSent) {
    const msg = webBackend.sentMessages.at(-1);
    check(msg.provider === "antigravity", `Web frío: send_message usa provider real (antigravity), recibido=${msg.provider}`);
    check(msg.model === "antigravity-pro", `Web frío: send_message usa modelo real (antigravity-pro), recibido=${msg.model}`);
    check(webBackend.getWakeCount() >= 1, `Web frío: despertó VM (wakeCount=${webBackend.getWakeCount()})`);
  }

  // 2. Recarga con caché + VM stopped de nuevo
  const prevSendCount = webBackend.sentMessages.length;
  const prevWakeCount = webBackend.getWakeCount();
  webBackend.setStopped();
  await webPage.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await webInput.waitFor({ state: "visible", timeout: 15_000 });
  await webPage.waitForTimeout(800);

  const connectBtnCached = await webPage.locator("button", { hasText: /Conectar una cuenta|Connect an account/i }).count();
  check(connectBtnCached === 0, "Web caché + VM stopped: nunca muestra «Conectar una cuenta»");
  const bodyCached = await webPage.locator("body").innerText();
  check(/Antigravity/i.test(bodyCached), "Web caché + VM stopped: hidrata y muestra Antigravity desde caché");

  await webInput.fill("Hola con Antigravity desde caché");
  const cachedDisabled = await webSendBtn.isDisabled();
  check(!cachedDisabled, "Web caché + VM stopped: botón Enviar habilitado");

  webBackend.enableWake();
  await webSendBtn.click();
  const cachedSent = await waitUntil(() => webBackend.sentMessages.length > prevSendCount, 15_000);
  check(cachedSent, "Web caché + VM stopped: enviar despierta la VM y ejecuta send_message");
  if (cachedSent) {
    const msg = webBackend.sentMessages.at(-1);
    check(msg.provider === "antigravity", `Web caché: send_message usa antigravity (recibido=${msg.provider})`);
    check(msg.model === "antigravity-pro", `Web caché: send_message usa antigravity-pro (recibido=${msg.model})`);
    check(webBackend.getWakeCount() > prevWakeCount, "Web caché: despertó VM al enviar");
  }
  check(webPageErrors.length === 0, `Web escenarios 1-2 sin pageerror (${webPageErrors.join("; ")})`);
  await webCtx.close();

  // 3. Web navegador frío + VM stopped con 0 cuentas reales en el motor
  const emptyBackend = createMockBackend();
  emptyBackend.setHasAccount(false);
  const emptyCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "es-MX" });
  const emptyPage = await emptyCtx.newPage();
  const emptyPageErrors = [];
  emptyPage.on("pageerror", (e) => emptyPageErrors.push(e.message));
  await emptyBackend.attach(emptyPage);

  await emptyPage.goto(baseUrl, { waitUntil: "domcontentloaded" });
  const emptyInput = emptyPage.locator("textarea").first();
  await emptyInput.waitFor({ state: "visible", timeout: 15_000 });
  await emptyPage.waitForTimeout(800);

  const connectBeforeWake = await emptyPage.locator("button", { hasText: /Conectar una cuenta|Connect an account/i }).count();
  check(connectBeforeWake === 0, "Web sin cuentas + VM stopped: NO muestra «Conectar una cuenta» antes de despertar");

  await emptyInput.fill("Borrador que debe conservarse");
  const emptySendBtn = emptyPage.locator('button[type="submit"]').first();
  check(!(await emptySendBtn.isDisabled()), "Web sin cuentas + VM stopped: botón Enviar habilitado antes de despertar");

  emptyBackend.enableWake();
  await emptySendBtn.click();
  const confirmedEmpty = await waitUntil(
    async () => (await emptyPage.locator("button", { hasText: /Conectar una cuenta|Connect an account/i }).count()) > 0,
    15_000,
  );
  check(confirmedEmpty, "Web sin cuentas: tras despertar y confirmar 0 cuentas en el motor, SÍ muestra «Conectar una cuenta»");
  const draftRestored = await waitUntil(
    async () => (await emptyInput.inputValue()) === "Borrador que debe conservarse",
    5_000,
  );
  const restoredText = await emptyInput.inputValue();
  check(draftRestored && restoredText === "Borrador que debe conservarse", `Web sin cuentas: restaura borrador (recibido=${JSON.stringify(restoredText)})`);
  check(emptyBackend.sentMessages.length === 0, "Web sin cuentas: nunca emite send_message sin cuenta");
  check(emptyPageErrors.length === 0, `Web escenario 3 sin pageerror (${emptyPageErrors.join("; ")})`);
  await emptyCtx.close();

  // === MOBILE TESTS (/m/) ===
  if (hasMobileBuild) {
    console.log("=== Danil Móvil (/m/): compositor con VM detenida ===");
    const mobBackend = createMockBackend();
    const mobCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: "es-MX",
      isMobile: true,
      hasTouch: true,
    });
    const mobPage = await mobCtx.newPage();
    const mobPageErrors = [];
    mobPage.on("pageerror", (e) => mobPageErrors.push(e.message));
    await mobBackend.attach(mobPage);

    // 4a. Móvil navegador frío + VM stopped
    await mobPage.goto(mobileUrl, { waitUntil: "domcontentloaded" });
    const mobInput = mobPage.locator("textarea").first();
    await mobInput.waitFor({ state: "visible", timeout: 20_000 });
    await mobPage.waitForTimeout(800);

    const mobBodyCold = await mobPage.locator("body").innerText();
    check(
      !/no tiene ningún proveedor listo|has no provider ready/i.test(mobBodyCold),
      "Móvil frío + VM stopped: no muestra falso aviso de sin proveedor",
    );

    await mobInput.fill("Hola desde móvil en frío");
    const mobSendBtn = mobPage.locator('[data-testid="send"], [aria-label*="Enviar"], [aria-label*="Send"]').first();
    await mobSendBtn.waitFor({ state: "visible", timeout: 5_000 });
    const mobColdDisabled = await mobSendBtn.evaluate((el) => el.getAttribute("aria-disabled") === "true" || el.hasAttribute("disabled"));
    check(!mobColdDisabled, "Móvil frío + VM stopped: botón Enviar habilitado tras escribir");

    mobBackend.enableWake();
    await mobSendBtn.click();
    const mobColdSent = await waitUntil(() => mobBackend.sentMessages.length >= 1, 15_000);
    check(mobColdSent, "Móvil frío + VM stopped: enviar despierta la VM y ejecuta send_message");
    if (mobColdSent) {
      const msg = mobBackend.sentMessages.at(-1);
      check(msg.provider === "antigravity", `Móvil frío: send_message usa antigravity (recibido=${msg.provider})`);
      check(msg.model === "antigravity-pro", `Móvil frío: send_message usa antigravity-pro (recibido=${msg.model})`);
      check(mobBackend.getWakeCount() >= 1, "Móvil frío: despertó VM al enviar");
    }

    // 4b. Móvil recarga con caché + VM stopped de nuevo
    const mobPrevSend = mobBackend.sentMessages.length;
    const mobPrevWake = mobBackend.getWakeCount();
    mobBackend.setStopped();
    await mobPage.goto(mobileUrl, { waitUntil: "domcontentloaded" });
    await mobInput.waitFor({ state: "visible", timeout: 20_000 });
    await mobPage.waitForTimeout(800);

    await mobInput.fill("Hola desde móvil con caché");
    const mobCachedDisabled = await mobSendBtn.evaluate((el) => el.getAttribute("aria-disabled") === "true" || el.hasAttribute("disabled"));
    check(!mobCachedDisabled, "Móvil caché + VM stopped: botón Enviar habilitado");

    mobBackend.enableWake();
    await mobSendBtn.click();
    const mobCachedSent = await waitUntil(() => mobBackend.sentMessages.length > mobPrevSend, 15_000);
    check(mobCachedSent, "Móvil caché + VM stopped: enviar despierta la VM y ejecuta send_message");
    if (mobCachedSent) {
      const msg = mobBackend.sentMessages.at(-1);
      check(msg.provider === "antigravity", `Móvil caché: send_message usa antigravity (recibido=${msg.provider})`);
      check(mobBackend.getWakeCount() > mobPrevWake, "Móvil caché: despertó VM al enviar");
    }
    check(mobPageErrors.length === 0, `Móvil sin pageerror (${mobPageErrors.join("; ")})`);
    await mobCtx.close();
  } else {
    console.log("  SKIP: dist-web/m/index.html no existe (corre pnpm -C apps/desktop web:phone para validar /m/)");
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`\ncomposer-stopped-vm: ${failures.length} fallos`);
  process.exit(1);
}
console.log("\ncomposer-stopped-vm: OK");
