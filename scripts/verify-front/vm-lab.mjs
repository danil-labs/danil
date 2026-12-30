// Lo que comparten los gates con una VM de mentira: sirve `dist-web` y simula el borde, el relay y el motor.
import http from "node:http";
import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { extname, join, relative, sep } from "node:path";

const SKIPPED = 3;
const ROOT = join(import.meta.dirname, "..", "..");
const PARITY = join(ROOT, "scripts/verify-parity");
const DIST = join(ROOT, "apps/desktop/dist-web");

export let chromium;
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
export const hasMobileBuild = existsSync(mobileIndex);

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
export const server = http.createServer((req, res) => {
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
export const baseUrl = `http://127.0.0.1:${port}${webBase}`;
export const mobileUrl = `http://127.0.0.1:${port}${webBase}m/`;

export const ORG_ID = "org_01ARZ3NDEKTSV4RRFFQ69G5FAV";
export const WS_ID = "ws_01test";
export const MACHINE_ID = "mch_01arz3ndektsv4rrffq69g5fav";

/**
 * `answer(command, args)` y `edge(method, path)` contestan antes que lo de abajo; `undefined` lo deja pasar. `answer` puede
 * rechazar una orden con `{ reject: código }` y `edge` devuelve `{ status, body }`. Con `mirror`, la
 * sesión sigue abierta con la VM apagada, como en el relay, y `turnOn` avisa por ella.
 */
export function createMockBackend({ state = "stopped", mirror = false, features = [], answer = () => undefined, edge = () => undefined } = {}) {
  let vmState = state;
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
      if (vmState !== "running" && !mirror) {
        ws.close({ code: 4000, reason: "machine_stopped" });
        return;
      }
      sockets.add(ws);
      ws.onClose(() => sockets.delete(ws));
      ws.send(JSON.stringify({ type: "auth", expires_at: new Date(Date.now() + 3600_000).toISOString() }));
      ws.send(JSON.stringify({ type: "engine", contract: "1", host_version: "0.3.6", service_features: features }));
      ws.send(JSON.stringify({ type: "state", state: vmState === "running" ? "online" : "stopped" }));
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
          if (vmState !== "running") {
            ws.send(JSON.stringify({ type: "result", id: msg.id, error: { code: "machine_off", detail: "machine_stopped" } }));
            return;
          }
          const own = answer(msg.command, msg.args ?? {});
          if (own !== undefined) rpcCalls.push({ command: msg.command, args: msg.args ?? {} });
          if (own?.reject) {
            ws.send(JSON.stringify({ type: "result", id: msg.id, error: { code: "command_failed", detail: own.reject } }));
            return;
          }
          const value = own === undefined ? rpcAnswer(msg.command, msg.args ?? {}) : own;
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

      const own = await edge(method, path);
      if (own) return own.status === 204 ? route.fulfill({ status: 204, headers: cors }) : json(own.body, own.status);

      if (path === "/v1/capabilities") {
        return json({
          items: [
            { name: "workspaces", version: 1, status: "available" },
            { name: "workspaces.select", version: 1, status: "available" },
            { name: "machines", version: 1, status: "available" },
            { name: "machines.start", version: 1, status: "available" },
            { name: "machines.session", version: 1, status: "available" },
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
        if (vmState === "running" || (mirror && body.allow_offline)) {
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
    /** Enciende desde otro lado, sin que esta ventana lo pida. */
    turnOn: () => {
      vmState = "running";
      for (const ws of sockets) ws.send(JSON.stringify({ type: "state", state: "online" }));
    },
    setHasAccount: (v) => { hasAccount = v; },
    getWakeCount: () => wakeCount,
    sentMessages,
    rpcCalls,
  };
}

export const failures = [];
export const check = (cond, msg) => {
  if (!cond) {
    failures.push(msg);
    console.error(`  FAIL: ${msg}`);
  } else {
    console.log(`  OK:   ${msg}`);
  }
};

export const waitUntil = async (fn, timeoutMs = 15_000, stepMs = 100) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return false;
};
