import { appendFileSync } from "node:fs";
// Borde simulado común a las dos apps (misma persona, organizaciones, workspaces y máquinas). Una escuadra que necesite otra ruta la agrega aquí.

export const mockData = {
  person: {
    id: "user_ana_perez",
    name: "Ana Pérez",
    state: "active",
    active_organization_id: "org_danil",
    workspace: "1",
    organizations: [
      {
        id: "org_danil",
        name: "Danil",
        role: "owner",
        type: "organization",
        plan: "enterprise"
      },
      {
        id: "org_personal",
        name: "Personal",
        role: "owner",
        type: "personal",
        plan: "free"
      },
      {
        id: "org_acme",
        name: "Acme",
        role: "member",
        type: "organization",
        plan: "team"
      }
    ]
  },
  organizations: [
    {
      id: "org_danil",
      name: "Danil",
      role: "owner",
      type: "organization",
      plan: "enterprise"
    },
    {
      id: "org_personal",
      name: "Personal",
      role: "owner",
      type: "personal",
      plan: "free"
    },
    {
      id: "org_acme",
      name: "Acme",
      role: "member",
      type: "organization",
      plan: "team"
    }
  ],
  workspaces: [
    { id: "1", org: "org_danil", name: "Alpha", role: "owner" },
    { id: "2", org: "org_danil", name: "Beta", role: "owner" },
    { id: "3", org: "org_personal", name: "Personal 1", role: "owner" },
    { id: "4", org: "org_personal", name: "Personal 2", role: "owner" },
    { id: "5", org: "org_acme", name: "Acme Ventas", role: "member" },
    { id: "6", org: "org_acme", name: "Acme Soporte", role: "member" }
  ],
  machines: [
    {
      machine_id: "mach_cloud_running",
      name: "Danil VM 1",
      state: "running",
      connection: "connected",
      organization_id: "org_danil",
      person_id: null,
      kind: "organization",
      provider: "danil"
    },
    {
      machine_id: "mach_cloud_stopped",
      name: "Danil VM 2",
      state: "stopped",
      connection: "disconnected",
      organization_id: "org_danil",
      person_id: null,
      kind: "organization",
      provider: "danil"
    },
    {
      machine_id: "mach_ana_mac",
      name: "Mac de Ana",
      state: "running",
      connection: "connected",
      organization_id: "org_personal",
      person_id: "user_ana_perez",
      kind: "personal",
      provider: "connected"
    },
    {
      machine_id: "mach_acme_vm",
      name: "Acme VM",
      state: "running",
      connection: "connected",
      organization_id: "org_acme",
      person_id: null,
      kind: "organization",
      provider: "danil"
    }
  ],
  credits: {
    organization_id: "org_danil",
    available: {
      currency: "MXN",
      amount_micro: "150000000"
    }
  },
  capabilities: {
    items: [
      { name: "workspaces", version: 1, status: "available" },
      { name: "workspaces.select", version: 1, status: "available" },
      { name: "machines", version: 1, status: "available" },
      { name: "machines.start", version: 1, status: "available" },
      { name: "machines.session", version: 1, status: "available" },
      { name: "identity", version: 1, status: "available" },
      { name: "credentials", version: 1, status: "available" }
    ]
  }
};

/**
 * Los contextos de `/v1/identity/sessions` y su organización (el eco de cada respuesta con contexto). Una persona con
 * tres organizaciones (personal, Danil y Acme) tiene tres contextos en la cookie, como en producción.
 */
export const CONTEXT_ORG = { ctx_personal: "org_personal", ctx_danil: "org_danil", ctx_acme: "org_acme" };
/**
 * La organización activa: la última que quedó activa, guardada en identity (`web_sessions.default_context`, que fija
 * `POST /v1/identity/organizations/select`) y servida como `default_context` del conjunto.
 */
export const ACTIVE = { context: "ctx_danil", org: "org_danil" };

/**
 * Rutas que el borde atiende sin organización. Con `IDENTITY_SESSION_CONTEXTS=required` no hay
 * respaldo al `org_id` del token (`auth.ts` 225-234): sin `X-Danil-Session` la organización no
 * existe y `index.ts` 169-171 responde 403 `organization_selection_required` (`contracts.ts` 91-96).
 *
 * ctx=none es `optional_operations` (`routing.ts` 38-59, `fixtures/prefixes.yaml`):
 * `GET /v1/identity/me`, `GET /v1/identity/organizations`, `POST /v1/identity/organizations/select`,
 * `POST /v1/identity/login/add`, `GET /v1/workspaces`, `GET /v1/billing/catalog`.
 * Antes de autenticar, tampoco exigen contexto: `GET /v1/capabilities` (`index.ts` 78-81),
 * el login (`web-session.ts` 12 y 404-412: login, callback, csrf, logout y desk/harness)
 * y `GET /v1/identity/sessions*` más la admisión y los logout parciales (`web-session.ts` 285-291).
 */
export function allowsWithoutSession(method, pathname) {
  if (method === "GET" && (pathname === "/v1/identity/me" || pathname === "/v1/identity/organizations" || pathname === "/v1/workspaces" || pathname === "/v1/billing/catalog" || pathname === "/v1/capabilities")) return true;
  if (method === "POST" && (pathname === "/v1/identity/organizations/select" || pathname === "/v1/identity/login/add")) return true;
  if (method === "GET" && (pathname === "/v1/identity/login" || pathname === "/v1/identity/callback" || pathname === "/v1/identity/csrf")) return true;
  if (method === "POST" && pathname === "/v1/identity/logout") return true;
  if (pathname.startsWith("/v1/identity/desk/") || pathname.startsWith("/v1/identity/harness/")) return true;
  if (method === "GET" && (pathname === "/v1/identity/sessions" || pathname.startsWith("/v1/identity/sessions/"))) return true;
  if (method === "POST" && pathname === "/v1/identity/contexts") return true;
  if (method === "POST" && /^\/v1\/identity\/(sessions|contexts)\/[^/]+\/logout$/.test(pathname)) return true;
  if ((method === "GET" || method === "POST") && (pathname === "/v1/credentials/github/callback" || pathname === "/v1/credentials/github/done")) return true;
  return false;
}

/** El paquete Business sembrado en el repo `.agents/` de cada workspace (danil-agents `paquete.json`). */
const AGENTS_MANIFEST = ".agents/paquetes.json";
const BUSINESS_AGENTS = ["ventas", "direccion", "diseno", "finanzas", "rh"];

function organizationRequired(origin, pathname) {
  return {
    status: 403,
    headers: {
      "content-type": "application/problem+json",
      "cache-control": "no-store",
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
    },
    body: JSON.stringify({
      type: "urn:danil:problem:organization_selection_required",
      title: "organization_selection_required",
      status: 403,
      detail: "organization_selection_required",
      instance: pathname,
      code: "organization_selection_required",
    }),
  };
}

export async function handleEdgeRoute(route) {
  const req = route.request();
  const url = new URL(req.url());
  const pathname = url.pathname;
  const method = req.method();
  const origin = req.headers()["origin"] || "*";

  // El borde real repite el contexto pedido y su organización (`X-Danil-Session-Applied[-Org]`); sin el eco
  // la web descarta la respuesta y reintenta, y una carga contaría peticiones que en beta no ocurren.
  const session = req.headers()["x-danil-session"];
  const echo = session && CONTEXT_ORG[session] ? { "x-danil-session-applied": session, "x-danil-session-applied-org": CONTEXT_ORG[session] } : {};
  const jsonHeaders = {
    "content-type": "application/json",
    "access-control-allow-origin": origin,
    "access-control-allow-credentials": "true",
    "access-control-expose-headers": "x-danil-session-applied, x-danil-session-applied-org, retry-after, location",
    ...echo
  };

  if (method === "OPTIONS") {
    return route.fulfill({
      status: 204,
      headers: {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
        "access-control-allow-headers": "*",
        "access-control-allow-credentials": "true"
      }
    });
  }

  // Borde nuevo: una ruta con organización sin `x-danil-session` no llega a ningún dominio.
  if (!session && !allowsWithoutSession(method, pathname)) {
    // PARITY_CTX_LOG=<archivo>: anota cada llamada rechazada para saber cuál salió sin contexto.
    if (process.env.PARITY_CTX_LOG) appendFileSync(process.env.PARITY_CTX_LOG, `${method} ${pathname}\n`);
    return route.fulfill(organizationRequired(origin, pathname));
  }

  if (method === "GET") {
    if (pathname === "/v1/identity/sessions") {
      return route.fulfill({ status: 200, headers: jsonHeaders, body: JSON.stringify({
        items: [{ session_id: "fam_ana", sub: "user_ana_perez", email: "ana@danil.ai", contexts: [
          { context_id: "ctx_personal", org: "org_personal", org_name: "Personal", plan: "free", role: "owner", personal: true },
          { context_id: "ctx_danil", org: "org_danil", org_name: "Danil", plan: "enterprise", role: "owner" },
          { context_id: "ctx_acme", org: "org_acme", org_name: "Acme", plan: "team", role: "member" },
        ] }],
        default_context: ACTIVE.context,
      }) });
    }
    // Borde real (~/work/terminus-workspace/repos/edge/src/web-session.ts 259-343): devuelve el cuerpo de identity
    // sin `carrier`. La forma pública es la de identity `docs/contracts/session-set.v1.json` (`catalog.example`):
    // `version: 1`, y cada workspace con su `account_id` (el id numérico de la cuenta) y `engine_workspace_id`.
    if (pathname === "/v1/identity/sessions/catalog") {
      const of = (org) => mockData.workspaces.filter(w => w.org === org).map(w => ({ account_id: w.id, engine_workspace_id: `ws_${w.id}`, name: w.name }));
      return route.fulfill({ status: 200, headers: jsonHeaders, body: JSON.stringify({
        version: 1,
        items: [{ session_id: "fam_ana", sub: "user_ana_perez", email: "ana@danil.ai", contexts: [
          { context_id: "ctx_personal", org: "org_personal", org_name: "Personal", catalog_state: "listed", workspaces: of("org_personal") },
          { context_id: "ctx_danil", org: "org_danil", org_name: "Danil", catalog_state: "listed", workspaces: of("org_danil") },
          { context_id: "ctx_acme", org: "org_acme", org_name: "Acme", catalog_state: "listed", workspaces: of("org_acme") },
        ] }],
      }) });
    }
    if (pathname === "/v1/identity/me") {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify(mockData.person)
      });
    }

    if (pathname === "/v1/identity/organizations") {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({
          items: mockData.organizations,
          organizations: mockData.organizations,
          active_organization_id: mockData.person.active_organization_id
        })
      });
    }

    if (pathname === "/v1/identity/csrf") {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({ csrf_token: "csrf_mock_token_12345" })
      });
    }

    // workspaces `listWorkspaces` (src/service.ts 114-160 y 584): con contexto, el directorio de la persona (todas sus
    // membresías) con `engine_workspace_id` solo en las filas de la organización del contexto; sin contexto (ctx=none)
    // la lista va vacía con `empty_reason: "no_organization"`.
    if (pathname === "/v1/workspaces") {
      const org = CONTEXT_ORG[session];
      const items = org ? mockData.workspaces.map(w => (w.org === org ? { ...w, engine_workspace_id: `ws_${w.id}` } : w)) : [];
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({
          items,
          workspaces: items,
          next_cursor: null,
          ...(org ? {} : { empty_reason: "no_organization" })
        })
      });
    }

    if (pathname === "/v1/machines") {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        // Las máquinas de la organización del contexto: cada organización tiene las suyas.
        body: JSON.stringify({
          items: mockData.machines.filter(m => !CONTEXT_ORG[session] || m.organization_id === CONTEXT_ORG[session]),
          next_cursor: null
        })
      });
    }

    if (pathname === "/v1/credits/balance") {
      const sessionHeader = req.headers()["x-danil-session"];
      const respHeaders = { ...jsonHeaders };
      if (sessionHeader) {
        respHeaders["x-danil-session-applied"] = sessionHeader;
      }
      return route.fulfill({
        status: 200,
        headers: respHeaders,
        // El saldo es de la organización del contexto: el de otra se descarta y se volvería a pedir.
        body: JSON.stringify({ ...mockData.credits, organization_id: CONTEXT_ORG[sessionHeader] ?? mockData.credits.organization_id })
      });
    }

    // El plan de la organización del contexto (treasury `GET /v1/billing/organization`).
    if (pathname === "/v1/billing/organization") {
      const org = CONTEXT_ORG[session] ?? "org_danil";
      const plan = mockData.organizations.find(o => o.id === org)?.plan ?? "free";
      return route.fulfill({ status: 200, headers: jsonHeaders, body: JSON.stringify({ organization_id: org, plan_key: plan, state: plan === "free" ? "none" : "active", edition: null, payer: { is_you: true } }) });
    }
    // Extensiones resueltas de la organización activa (`GET /v1/extensions/resolved`).
    if (pathname === "/v1/extensions/resolved") {
      const org = CONTEXT_ORG[session] ?? "org_danil";
      const nowSec = Math.floor(Date.now() / 1000);
      const extensions = [
        { extension: "ai.danil.core", slug: "core", status: "active", removable: false },
        { extension: "ai.danil.messaging", slug: "messaging", status: "active", removable: true },
        ...(org === "org_danil" ? [{ extension: "ai.danil.inventory", slug: "inventory", status: "active", removable: true }] : []),
      ];
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({
          jws: "mock.resolved.jws",
          document: { organization_id: org, issued_at: nowSec, expires_at: nowSec + 86400, extensions },
        }),
      });
    }
    // Proyectos de un workspace de la cuenta y el árbol `.agents/`: vacíos, pero 200 (un 404 se reintenta y contaría de más).
    if (/^\/v1\/workspaces\/[^/]+\/projects$/.test(pathname)) {
      return route.fulfill({ status: 200, headers: jsonHeaders, body: JSON.stringify({ projects: [], task_projects: {} }) });
    }
    // El repo `.agents/` con el paquete Business instalado (como lo siembra workspaces): el manifiesto y, por agente, su
    // `agent.md` y su `agent.json` con el ícono. La ventana lee el árbol, el manifiesto y el `agent.json` de cada uno.
    if (/^\/v1\/workspaces\/[^/]+\/agents\/files$/.test(pathname)) {
      const files = [AGENTS_MANIFEST, ...BUSINESS_AGENTS.flatMap(a => [`.agents/agents/${a}/agent.md`, `.agents/agents/${a}/agent.json`])]
        .map((path, i) => ({ path, oid: `oid${i}`, mode: "100644" }));
      return route.fulfill({ status: 200, headers: jsonHeaders, body: JSON.stringify({ commit: "c0ffee", files }) });
    }
    if (/^\/v1\/workspaces\/[^/]+\/agents\/file$/.test(pathname)) {
      const path = url.searchParams.get("path") ?? "";
      const agent = /^\.agents\/agents\/([^/]+)\/agent\.(md|json)$/.exec(path);
      const text = path === AGENTS_MANIFEST ? JSON.stringify({ paquetes: { business: { version: "0.5.2", agentes: BUSINESS_AGENTS } } })
        : agent?.[2] === "json" ? JSON.stringify({ name: agent[1], extensions: { danil: { icon: "briefcase" } } })
        : agent ? `---\nname: ${agent[1]}\ndescription: Agente ${agent[1]}\n---\n` : null;
      if (text === null || (agent && !BUSINESS_AGENTS.includes(agent[1]))) return route.fulfill({ status: 404, headers: { ...jsonHeaders, "content-type": "application/problem+json" }, body: JSON.stringify({ status: 404, code: "file_not_found" }) });
      return route.fulfill({ status: 200, headers: jsonHeaders, body: JSON.stringify({ path, ref: "c0ffee", oid: "oid", encoding: "base64", content: Buffer.from(text, "utf8").toString("base64"), mode: "100644" }) });
    }

    if (pathname === "/v1/capabilities") {
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify(mockData.capabilities)
      });
    }

    if (pathname === "/v1/workspaces/preferences") {
      // Preferencias por (persona, organización): lo agregado de la organización del contexto.
      const added = mockData.workspaces.filter(w => w.org === CONTEXT_ORG[session]).map(w => `ws_${w.id}`);
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({ version: 1, added, updated_at: "2026-11-21T00:00:00Z" })
      });
    }
  }

  if (method === "PUT") {
    if (pathname === "/v1/workspaces/preferences" || pathname.startsWith("/v1/workspaces/preferences/added/")) {
      return route.fulfill({
        status: 204,
        headers: jsonHeaders
      });
    }
  }

  if (method === "DELETE") {
    if (pathname.startsWith("/v1/workspaces/preferences/added/")) {
      return route.fulfill({
        status: 204,
        headers: jsonHeaders
      });
    }
  }

  if (method === "POST") {
    if (pathname === "/v1/workspaces/select") {
      let body = {};
      try { body = req.postDataJSON() || {}; } catch {}
      const targetId = body.workspace || "1";
      const target = mockData.workspaces.find(w => w.id === targetId) || mockData.workspaces[0];
      mockData.person.workspace = target.id;
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({ workspace: target })
      });
    }

    if (pathname === "/v1/identity/organizations/select") {
      let body = {};
      try { body = req.postDataJSON() || {}; } catch {}
      const targetId = body.organization || "org_danil";
      mockData.person.active_organization_id = targetId;
      return route.fulfill({
        status: 200,
        headers: jsonHeaders,
        body: JSON.stringify({ active_organization_id: targetId })
      });
    }

    // Borde real (~/work/terminus-workspace/repos/edge/src/routing.ts:70 y docs/contracts/mvp-v1/machines.openapi.yaml):
    // POST /v1/machines/{machine_id}/tickets emite un ticket de relay; si la máquina está apagada y no lleva wake, responde 409 machine_stopped.
    const ticketMatch = pathname.match(/^\/v1\/machines\/([^/]+)\/tickets$/);
    if (ticketMatch) {
      const machineId = ticketMatch[1];
      const machine = mockData.machines.find(m => m.machine_id === machineId);
      let body = {};
      try { body = req.postDataJSON() || {}; } catch {}
      if (machine?.state === "stopped" && !body.wake) {
        return route.fulfill({
          status: 409,
          headers: {
            "content-type": "application/problem+json",
            "access-control-allow-origin": origin,
            "access-control-allow-credentials": "true",
            "access-control-expose-headers": "x-danil-session-applied, x-danil-session-applied-org, retry-after, location",
            ...echo
          },
          body: JSON.stringify({
            type: "urn:danil:problem:machine_stopped",
            title: "Machine Stopped",
            status: 409,
            code: "machine_stopped",
            detail: "machine_stopped"
          })
        });
      }
      return route.fulfill({
        status: 201,
        headers: jsonHeaders,
        body: JSON.stringify({
          ticket: `tkt_${machineId}`,
          url: `wss://connect.danil.ai/v1/machines/${machineId}/session`,
          protocol: "danil.machine-session.v1"
        })
      });
    }
  }

  // 404 problem+json for everything else
  return route.fulfill({
    status: 404,
    headers: {
      "content-type": "application/problem+json",
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true"
    },
    body: JSON.stringify({
      type: "urn:danil:problem:not-found",
      title: "Not Found",
      status: 404,
      detail: `Route ${method} ${pathname} not found in mock`
    })
  });
}

/** Los mandos del motor simulado de cada página (ver `attachFixtures`). */
const ENGINES = new WeakMap();
export function engine(page) {
  const controls = ENGINES.get(page);
  if (!controls) throw new Error("engine: la página no tiene el borde simulado");
  return controls;
}

/**
 * Una carga como la de quien usa la app a diario (gate de montaje, `scripts/verify-front/mount-budget.mjs`): `tasks`
 * tareas en la barra lateral y `turns` pares de mensajes en `t1`, con párrafos, listas y código. Sin opciones el motor
 * contesta lo mismo de siempre y las recetas de paridad no cambian.
 */
function dailyLoad({ tasks = 0, turns = 0 } = {}) {
  const extraTasks = Array.from({ length: tasks }, (_, i) => ({
    id: `t${i + 2}`, title: `Tarea ${i + 2}: revisar el módulo ${i + 2}`, last_message: `Avance de la tarea ${i + 2}`,
    provider: i % 2 ? "claude" : "codex", model: "gpt-5.6", refs: [], created_at: 900 - i, updated_at: 900 - i,
    turns: 3, parent: null, esperando: false,
  }));
  const reply = (n) => [
    `Revisé el paso ${n}. Lo que encontré:`,
    "",
    `- El archivo \`src/modulo-${n}.ts\` lee la configuración dos veces.`,
    "- La prueba cubre el caso feliz y no el error de red.",
    "- Hay un comentario viejo que ya no describe el código.",
    "",
    "```ts",
    `export function paso${n}(entrada: string): string {`,
    "  return entrada.trim().toLowerCase();",
    "}",
    "```",
    "",
    `Con esto el paso ${n} queda listo para revisión. **Siguiente:** el paso ${n + 1}.`,
  ].join("\n");
  const longThread = Array.from({ length: turns }, (_, i) => [
    { role: "user", id: `cu${i}`, at: 1 + i * 2, text: `Sigue con el paso ${i + 1} y dime qué cambiaste.` },
    { role: "assistant", id: `ca${i}`, at: 2 + i * 2, text: reply(i + 1) },
  ]).flat();
  return { extraTasks, longThread };
}

export async function attachFixtures(page, options = {}) {
  await page.route("https://edge.danil.ai/**", handleEdgeRoute);
  const { extraTasks, longThread } = dailyLoad(options);

  let cursor = 0;
  // Lo que la persona mandó en esta página (`send_message`, receta tarea-enviar): `load_session` lo relee como el
  // motor, que lo persiste. Sin envío la tarea es la misma de siempre.
  const sent = [];
  // Los eventos `chat` del motor (el frame `events` del relay). Sin la acción que los dispara no sale ninguno, así que
  // las recetas que no ejecutan un `!` ni arman la respuesta ven lo mismo que antes.
  const after = [];
  let shells = 0, shellRunning = false;
  const chat = (kind, text, extra = {}) => ({ name: "chat", payload: { session: "t1", kind, text, meta: null, ok: null, request_id: null, ...extra } });
  const emit = (socket, events) => socket.send(JSON.stringify({ type: "events", runtime: "rt1", cursor: ++cursor, replay: false, events }));
  // El turno del agente (receta tarea-enviar-respuesta): `answerNextMessage()` arma el motor; el `send_message`
  // siguiente arranca el turno y manda los deltas, y `finishTurn()` guarda la respuesta y manda el `done`, como el
  // motor, que la persiste antes de cerrar. Mientras corre (o corre un `!`), `list_active_turns` nombra la tarea.
  const REPLY = ["Hola, Ana. ", "Ya revisé la tarea."];
  const turn = { armed: false, running: false, socket: null };
  ENGINES.set(page, {
    answerNextMessage() { turn.armed = true; },
    finishTurn() {
      if (!turn.running) throw new Error("finishTurn: no hay un turno en marcha");
      turn.running = false;
      sent.push({ role: "assistant", id: `a${sent.length + 2}`, at: 3 + sent.length, text: REPLY.join("") });
      emit(turn.socket, [chat("done", "", { ok: true })]);
    },
  });
  await page.routeWebSocket("**/v1/machines/**", (ws) => {
    ws.send(JSON.stringify({ type: "state", state: "online" }));
    ws.send(JSON.stringify({ type: "engine", contract: "1", host_version: "1.0.0" }));
    ws.onMessage((raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", t: msg.t }));
      } else if (msg.type === "auth") {
        ws.send(JSON.stringify({ type: "auth", expires_at: new Date(Date.now() + 600000).toISOString() }));
      } else if (msg.type === "subscribe") {
        ws.send(JSON.stringify({ type: "events", runtime: "rt1", cursor: ++cursor, replay: false, events: [] }));
      } else if (msg.type === "call") {
        let value = [];
        if (msg.command === "list_workspace_attention") {
          value = [];
        } else if (msg.command === "workspaces_startup" || msg.command === "list_workspaces") {
          value = { workspaces: mockData.workspaces.map(w => ({ id: `ws_${w.id}`, name: w.name, context_root: null })), active: "ws_1" };
        } else if (msg.command === "list_projects") {
          value = [{ id: "p1", name: "Proyecto 1", working_directory: "/lab/p1", kind: "git", portfolio: null, sources: [] }];
        } else if (msg.command === "list_live_sessions") {
          value = [{ id: "t1", title: "Tarea de prueba", last_message: "Primera tarea", provider: "codex", model: "gpt-5.6", refs: [], created_at: 1000, updated_at: 1000, turns: 1, parent: null, esperando: false }, ...extraTasks];
        } else if (msg.command === "load_session") {
          value = {
            id: "t1",
            provider: "codex",
            sources: [],
            model: "gpt-5.6",
            effort: null,
            permission_mode: null,
            turns: [
              ...longThread,
              { role: "user", id: "u1", at: 1, text: "Primera tarea" },
              { role: "assistant", id: "a1", at: 2, text: "Respuesta del agente" },
              ...sent
            ]
          };
        } else if (msg.command === "list_surfaces") {
          value = [{ id: "codex", provider: "codex", label: "Codex", catalogo: "todo", usable: true, marca: null, porque: null }];
        } else if (msg.command === "list_models") {
          value = { provider: "codex", models: [{ id: "gpt-5.6", label: "GPT-5.6", gratis: null, note: null, efforts: [], default_effort: null }], fallback: false };
        } else if (msg.command === "list_providers") {
          value = [{ id: "codex", label: "Codex", available: true, driver: true }];
        } else if (msg.workspace === "ws_2" && msg.command === "list_accounts" && msg.args?.provider === "codex") {
          // Solo el workspace Beta (ws_2) tiene cuentas conectadas: una de Codex y GitHub con la cuenta de Danil.
          // Las recetas de antes no pasan por Beta, así que lo que ven no cambia (configuracion-cuentas-ia-conectada
          // y configuracion-control-codigo-github).
          value = { provider: "codex", env_var: "CODEX_HOME", shared_credential: null, secret_note: null, active: "acc_codex_1",
            accounts: [{ id: "acc_codex_1", label: "Cuenta 1", created_at: 1000, identity: "ana@danil.ai", authenticated_at: 1000 }] };
        } else if (msg.workspace === "ws_2" && msg.command === "account_status" && msg.args?.id === "acc_codex_1") {
          value = { id: "acc_codex_1", authenticated: true, detail: "ana@danil.ai · Plus" };
        } else if (msg.workspace === "ws_2" && msg.command === "list_git_hosts") {
          const frase = (clave) => ({ clave });
          value = [{ id: "github", name: "GitHub", summary: frase("providers.github.summary"),
            vocabulary: { change: frase("providers.github.change"), change_short: frase("providers.github.change_short"), change_prefix: "#", checks: frase("providers.github.checks") },
            select_area: true, setup_url: null, fields: [], token_label: frase("providers.github.token_label"), token_help: frase("providers.github.token_help"),
            token_url: "https://github.com/settings/tokens", area_label: frase("providers.github.area_label"), areas_label: frase("providers.github.areas_label"),
            area_help: frase("providers.github.area_help"), browser_login: true, login_help: frase("providers.github.login_help.browser"),
            connected: { selected_area: { key: "danil-labs", installation_id: 1, repository_ids: null }, selected_areas: [{ key: "danil-labs", installation_id: 1, repository_ids: null }],
              data: {}, workspace: "ws_2", identity: { user: "ana-perez", name: "Ana Pérez" }, connected_at: 1000 },
            source: "account", unverified: null }];
        } else if (msg.command === "send_message") {
          sent.push({ role: "user", id: `u${sent.length + 2}`, at: 3 + sent.length, text: msg.args?.prompt ?? "" });
          value = "t1";
          if (turn.armed) {
            turn.armed = false; turn.running = true; turn.socket = ws;
            after.push([chat("started", ""), ...REPLY.map((text) => chat("delta", text))]);
          }
        } else if (msg.command === "list_active_turns") {
          value = turn.running || shellRunning ? ["t1"] : [];
        } else if (msg.command === "run_shell_command") {
          // Un `!` que corre (receta tarea-terminal-salida): arranca y escribe su salida; sigue en marcha.
          const id = `sh${++shells}`;
          shellRunning = true;
          value = { session: "t1", turn: id };
          after.push([
            chat("shell_started", msg.args?.command ?? "", { id, target: "/lab/p1" }),
            chat("shell_output", "total 8\n-rw-r--r--  1 ana  staff  120 nov 21 10:00 README.md\n", { id }),
          ]);
        } else if (msg.command === "task_history") {
          value = { history: { archived: false, events: [], recovery: null }, branch: null, path: "/lab", available: true, owned: false, restorable: false, recreatable: false, incomplete: false };
        }
        ws.send(JSON.stringify({ type: "result", id: msg.id, value }));
        // Lo que la acción dispara llega después de su respuesta, como en el motor.
        for (const events of after.splice(0)) emit(ws, events);
      }
    });
  });
}
