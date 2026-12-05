import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  extractHostedConnectSessionId,
  inferConnectChannelType,
  isHostedConnectUrl,
  splitMessagingConnectLinks,
} from "../../../../packages/features/chat/src/model/messagingConnectLinks.ts";
import {
  classifyConnectProblem,
  collectConnectUrls,
  connectCallChannelHint,
  deriveInitialConnectPhase,
  isInteractiveMcpApp,
  isMessagingConnectCall,
  isSafeConnectUrl,
  parseAllowedOriginsInput,
  parseChannelConnectedMessage,
  parseConnectSessionPayload,
  parseMessagingCardTarget,
} from "../../../../packages/features/chat/src/model/messagingMcpApp.ts";
import { watchPopupClose } from "../../../../packages/features/chat/src/model/messagingPopupWatch.ts";
import { setEdgeContext } from "../../../../packages/platform-client/src/client.ts";
import { clearCsrfCache } from "../../../../packages/platform-client/src/csrf-cache.ts";
import {
  completeConnectSession,
  executePluginProxyHttp,
  listInboxAgents,
  normalizePluginProxyPath,
  parseSseChunk,
  sanitizeProxyHeaders,
  subscribeMessagingEvents,
  unwrapPluginSseEvent,
  type PluginSseEvent,
} from "../../../../packages/platform-client/src/messaging-proxy.ts";
import {
  listCustomHttpConnectors,
  listMessagingChannels,
  MessagingConnectorsReadError,
} from "../../../../packages/platform-client/src/messaging-connectors.ts";

// El token CSRF se cachea por origen en RAM: cada caso arranca sin él.
beforeEach(() => clearCsrfCache());

test("normalizePluginProxyPath permite solo rutas de messaging, agents, inventory y connectors y bloquea traversal codificado", () => {
  assert.equal(normalizePluginProxyPath("/v1/messaging/channels"), "/v1/messaging/channels");
  assert.equal(normalizePluginProxyPath("/api/v1/messaging/conversations?limit=20"), "/v1/messaging/conversations?limit=20");
  assert.equal(normalizePluginProxyPath("/v1/agents/runs"), "/v1/agents/runs");
  assert.equal(normalizePluginProxyPath("/api/v1/agents/sales"), "/v1/agents/sales");
  assert.equal(normalizePluginProxyPath("/v1/inventory/items"), "/v1/inventory/items");
  assert.equal(normalizePluginProxyPath("/api/v1/inventory"), "/v1/inventory");
  assert.equal(normalizePluginProxyPath("/v1/connectors/catalog"), "/v1/connectors/catalog");
  assert.equal(normalizePluginProxyPath("/api/v1/connectors/installations"), "/v1/connectors/installations");
  assert.equal(
    normalizePluginProxyPath("/v1/connectors/custom/550e8400-e29b-41d4-a716-446655440000/operations/consultar_llantas"),
    "/v1/connectors/custom/550e8400-e29b-41d4-a716-446655440000/operations/consultar_llantas",
  );
  assert.equal(
    normalizePluginProxyPath("/v1/connectors/installations/550e8400-e29b-41d4-a716-446655440000/grants"),
    "/v1/connectors/installations/550e8400-e29b-41d4-a716-446655440000/grants",
  );

  assert.equal(normalizePluginProxyPath("/v1/connectors"), null);
  assert.equal(normalizePluginProxyPath("/v1/connectors/admin/anything"), null);
  assert.equal(normalizePluginProxyPath("/v1/connectors/internal/events"), null);
  assert.equal(normalizePluginProxyPath("/v1/connectors/Admin"), null);
  assert.equal(normalizePluginProxyPath("/v1/connectors/billing"), null);
  assert.equal(normalizePluginProxyPath("/v1/connectors/catalog?q=llantas"), "/v1/connectors/catalog?q=llantas");
  assert.equal(normalizePluginProxyPath("/v1/connectors/../identity/me"), null);
  assert.equal(normalizePluginProxyPath("/v1/credentials/admin/connections"), null);
  assert.equal(normalizePluginProxyPath("/v1/identity/me"), null);
  assert.equal(normalizePluginProxyPath("/v1/billing/subscriptions"), null);
  assert.equal(normalizePluginProxyPath("/v1/messaging/../identity/me"), null);
  assert.equal(normalizePluginProxyPath("/v1/messaging/%2e%2e/identity/me"), null);
  assert.equal(normalizePluginProxyPath("/v1/messaging/%2E%2E%2fidentity/me"), null);
  assert.equal(normalizePluginProxyPath("/v1/messaging/%5cidentity/me"), null);
  assert.equal(normalizePluginProxyPath("//evil.example/v1/messaging/channels"), null);
  assert.equal(normalizePluginProxyPath("https://evil.example/v1/messaging/channels"), null);
  assert.equal(normalizePluginProxyPath("/v1/messaging/channels\r\nX-Injected: 1"), null);

  // Paridad con Rust plugin_proxy.rs: events, widget, internal/admin/operator, query y tamaños
  for (const blocked of [
    "/v1/messaging/events",
    "/v1/messaging/EVENTS",
    "/v1/messaging/events?channel_id=ch_1",
    "/v1/messaging/events/stream",
    "/v1/messaging/%65vents",
    "/v1/messaging/widget",
    "/v1/messaging/Widget/config",
    "/v1/messaging/internal/health",
    "/v1/messaging/admin/channels",
    "/v1/messaging/operator/queues",
    "/v1/messaging/%61dmin/channels",
    "/v1/agents/internal",
    "/v1/agents/agt_1/Admin",
    "/v1/agents/agt_1/OPERATOR",
    "/v1/inventory/internal/sync",
    "/v1/inventory/admin",
    "/v1/inventory/item/operator",
    "/v1/connectors/catalog/admin",
    "/v1/connectors/custom/id/internal",
    "/v1/connectors/installations/id/operator",
    "/v1/messaging/channels?",
    "/v1/messaging/channels?a=1#frag",
    "/v1/messaging/channels?a=1%00",
    "/v1/messaging/channels?a=1%0a",
    "/v1/messaging/channels?a=1%0D",
    "/v1/messaging/channels?a=1 b=2",
    "/v1/messaging/channels?a=1?b=2",
    "/v1/messaging/%252e%252e",
    "/v1/messaging/channels/",
    "/v1/messaging//channels",
    `/v1/messaging/${"a".repeat(129)}`,
    `/v1/messaging${"/a".repeat(15)}`,
    `/v1/messaging/${"a".repeat(124)}/${"b".repeat(124)}/${"c".repeat(124)}/${"d".repeat(124)}`,
    `/v1/messaging/channels?q=${"a".repeat(2047)}`,
  ]) {
    assert.equal(normalizePluginProxyPath(blocked), null, `debe rechazar ${blocked}`);
  }
});

test("sanitizeProxyHeaders elimina credenciales/spoofing del iframe y agrega Idempotency-Key en mutaciones", () => {
  const headers = sanitizeProxyHeaders(
    {
      Authorization: "Bearer stolen",
      Cookie: "sid=evil",
      "X-Danil-Session": "forged",
      "X-CSRF-Token": "forged",
      "X-Danil-Workspace": "999",
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    { method: "POST", workspaceId: "42" },
  );
  assert.equal(headers.Authorization, undefined);
  assert.equal(headers.Cookie, undefined);
  assert.equal(headers["X-Danil-Session"], undefined);
  assert.equal(headers["X-CSRF-Token"], undefined);
  assert.equal(headers.Accept, "application/json");
  assert.equal(headers["X-Danil-Workspace"], "42");
  assert.ok(typeof headers["Idempotency-Key"] === "string" && headers["Idempotency-Key"].length > 8);

  const spoofNoHostWs = sanitizeProxyHeaders(
    { "x-danil-workspace": "999" },
    { method: "GET", workspaceId: null },
  );
  assert.equal(spoofNoHostWs["X-Danil-Workspace"], undefined);
  assert.equal(spoofNoHostWs["x-danil-workspace"], undefined);

  const getHeaders = sanitizeProxyHeaders({ Accept: "application/json" }, { method: "GET", workspaceId: "ws_non_numeric" });
  assert.equal(getHeaders["Idempotency-Key"], undefined);
  assert.equal(getHeaders["X-Danil-Workspace"], undefined);

  const zeroHeaders = sanitizeProxyHeaders({ Accept: "application/json" }, { method: "GET", workspaceId: "0" });
  assert.equal(zeroHeaders["X-Danil-Workspace"], undefined);

  const badIdemMutation = sanitizeProxyHeaders(
    { "Idempotency-Key": "bad key with space" },
    { method: "POST", workspaceId: "42" },
  );
  assert.notEqual(badIdemMutation["Idempotency-Key"], "bad key with space");
  assert.match(badIdemMutation["Idempotency-Key"], /^[\x21-\x7e]{1,128}$/);

  const tooLongIdemGet = sanitizeProxyHeaders(
    { "Idempotency-Key": "k".repeat(129) },
    { method: "GET" },
  );
  assert.equal(tooLongIdemGet["Idempotency-Key"], undefined);
});

test("executePluginProxyHttp rechaza rutas fuera del allowlist con 403", async () => {
  for (const forbidden of [
    "/v1/identity/me",
    "/v1/credentials/admin/connections",
    "/v1/connectors",
    "/v1/connectors/admin/connections",
    "/v1/connectors/internal/events",
    "/v1/connectors/Admin",
    "/v1/connectors/ADMIN/connections",
    "/v1/connectors/Internal/events",
    "/v1/connectors/billing",
    "/v1/connectors/billing/invoices",
    "/v1/connectors/catalogx",
  ]) {
    const res = await executePluginProxyHttp({ method: "GET", path: forbidden });
    assert.equal(res.status, 403, `debe rechazar ${forbidden}`);
    assert.equal(res.ok, false);
    assert.deepEqual(res.body, {
      status: 403,
      code: "proxy_path_forbidden",
      title: "Path not allowed by plugin proxy",
    });
  }
});

test("executePluginProxyHttp reenvía GET y PUT de /v1/connectors/* al borde con CSRF e idempotencia", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/v1/identity/csrf")) {
      return new Response(JSON.stringify({ csrf_token: "csrf_conn" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (init?.method === "PUT") {
      return new Response(
        JSON.stringify({
          id: "11111111-1111-4111-8111-111111111111",
          principal_kind: "agent",
          principal_id: "agt_llantamaya",
          allowed_tools: ["consultar_llantas"],
          surfaces: ["agent_run"],
        }),
        {
          status: 201,
          headers: { "content-type": "application/json" },
        },
      );
    }
    return new Response(JSON.stringify({ items: [{ slug: "stripe" }, { slug: "llantamaya" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const deps = { origin: "https://edge.danil.ai", fetcher: fakeFetch };

  const catalog = await executePluginProxyHttp(
    { method: "GET", path: "/api/v1/connectors/catalog", workspaceId: "7" },
    deps,
  );
  assert.equal(catalog.status, 200);
  assert.equal(catalog.ok, true);
  assert.deepEqual(catalog.body, { items: [{ slug: "stripe" }, { slug: "llantamaya" }] });
  assert.equal(calls[0].url, "https://edge.danil.ai/v1/connectors/catalog");
  assert.equal(calls[0].init?.method, "GET");

  const grantRes = await executePluginProxyHttp(
    {
      method: "PUT",
      path: "/v1/connectors/installations/550e8400-e29b-41d4-a716-446655440000/grants",
      body: {
        principal_kind: "agent",
        principal_id: "agt_llantamaya",
        allowed_tools: ["consultar_llantas"],
        surfaces: ["agent_run"],
      },
      workspaceId: "7",
    },
    deps,
  );
  assert.equal(grantRes.status, 201);
  assert.equal(grantRes.ok, true);
  const put = calls.find(
    (c) =>
      c.url ===
        "https://edge.danil.ai/v1/connectors/installations/550e8400-e29b-41d4-a716-446655440000/grants" &&
      c.init?.method === "PUT",
  );
  assert.ok(put, "PUT /v1/connectors/installations/{id}/grants llega al borde");
  const putHeaders = put.init?.headers as Record<string, string>;
  assert.equal(putHeaders["X-CSRF-Token"], "csrf_conn");
  assert.equal(putHeaders["X-Danil-Workspace"], "7");
  assert.ok(putHeaders["Idempotency-Key"]);
});

test("executePluginProxyHttp reenvía GET y POST de /v1/inventory/inventories al borde", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/v1/identity/csrf")) {
      return new Response(JSON.stringify({ csrf_token: "csrf_inv" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (init?.method === "POST") {
      return new Response(JSON.stringify({ id: "inv_2", name: "Bodega" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ data: [{ id: "inv_1" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const deps = { origin: "https://edge.danil.ai", fetcher: fakeFetch };

  const list = await executePluginProxyHttp(
    { method: "GET", path: "/api/v1/inventory/inventories?limit=20", workspaceId: "7" },
    deps,
  );
  assert.equal(list.status, 200);
  assert.equal(list.ok, true);
  assert.deepEqual(list.body, { data: [{ id: "inv_1" }] });
  assert.equal(calls[0].url, "https://edge.danil.ai/v1/inventory/inventories?limit=20");
  assert.equal(calls[0].init?.method, "GET");
  assert.equal((calls[0].init?.headers as Record<string, string>)["Idempotency-Key"], undefined);

  const created = await executePluginProxyHttp(
    { method: "POST", path: "/v1/inventory/inventories", body: { name: "Bodega" }, workspaceId: "7" },
    deps,
  );
  assert.equal(created.status, 201);
  assert.equal(created.ok, true);
  assert.deepEqual(created.body, { id: "inv_2", name: "Bodega" });
  const post = calls.find((c) => c.url === "https://edge.danil.ai/v1/inventory/inventories" && c.init?.method === "POST");
  assert.ok(post, "POST /v1/inventory/inventories llega al borde");
  const postHeaders = post.init?.headers as Record<string, string>;
  assert.equal(postHeaders["X-CSRF-Token"], "csrf_inv");
  assert.equal(postHeaders["X-Danil-Workspace"], "7");
  assert.ok(postHeaders["Idempotency-Key"]);
});

test("executePluginProxyHttp en modo web pide CSRF antes de mutaciones y usa credentials include", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/v1/identity/csrf")) {
      return new Response(JSON.stringify({ csrf_token: "csrf_tok_1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ id: "cs_99", status: "connected" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const res = await executePluginProxyHttp(
    {
      method: "POST",
      path: "/api/v1/messaging/connect-sessions/cs_99/complete",
      body: { code: "abc" },
      workspaceId: "7",
    },
    { origin: "https://edge.danil.ai", fetcher: fakeFetch },
  );

  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.deepEqual(res.body, { id: "cs_99", status: "connected" });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://edge.danil.ai/v1/identity/csrf");
  assert.equal(calls[0].init?.credentials, "include");
  assert.equal(calls[1].url, "https://edge.danil.ai/v1/messaging/connect-sessions/cs_99/complete");
  assert.equal(calls[1].init?.credentials, "include");
  const sentHeaders = calls[1].init?.headers as Record<string, string>;
  assert.equal(sentHeaders["X-CSRF-Token"], "csrf_tok_1");
  assert.equal(sentHeaders["X-Danil-Workspace"], "7");
  assert.ok(sentHeaders["Idempotency-Key"]);
});

test("executePluginProxyHttp en modo Desk delega a deskFetch con context, workspaceId y normalización de JSON y errores", async () => {
  let captured: {
    method: string;
    path: string;
    body: unknown;
    idempotencyKey?: string;
    context?: string;
    workspaceId?: string;
  } | null = null;
  const res = await executePluginProxyHttp(
    {
      method: "POST",
      path: "/v1/messaging/connect-sessions/cs_1/complete",
      headers: { Authorization: "Bearer nope", "Idempotency-Key": "idem-fixed-1" },
      body: JSON.stringify({ selected_asset_id: "page_1" }),
      context: "ctx_desk_1",
      workspaceId: "42",
    },
    {
      origin: null,
      deskFetch: async (method, path, body, idempotencyKey, context, workspaceId) => {
        captured = { method, path, body, idempotencyKey, context, workspaceId };
        return { status: 200, body: { status: "connected" }, retry_after_ms: 2500 };
      },
    },
  );
  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.deepEqual(res.body, { status: "connected" });
  assert.equal(res.headers["content-type"], "application/json");
  assert.equal(res.headers["retry-after"], "3");
  assert.equal(captured?.method, "POST");
  assert.equal(captured?.path, "/v1/messaging/connect-sessions/cs_1/complete");
  assert.deepEqual(captured?.body, { selected_asset_id: "page_1" });
  assert.equal(captured?.idempotencyKey, "idem-fixed-1");
  assert.equal(captured?.context, "ctx_desk_1");
  assert.equal(captured?.workspaceId, "42");

  // String vacío -> undefined; string JSON inválido -> 400 sin llamar deskFetch
  let calls = 0;
  const emptyStr = await executePluginProxyHttp(
    { method: "POST", path: "/v1/messaging/campaigns/c1/pause", body: "", context: "ctx_1" },
    {
      origin: null,
      deskFetch: async (_m, _p, body) => {
        calls++;
        assert.equal(body, undefined);
        return { status: 204, body: null };
      },
    },
  );
  assert.equal(emptyStr.status, 204);
  assert.equal(emptyStr.headers["content-type"], undefined);
  assert.equal(calls, 1);

  const badJson = await executePluginProxyHttp(
    { method: "POST", path: "/v1/messaging/campaigns", body: "{not json", context: "ctx_1" },
    {
      origin: null,
      deskFetch: async () => {
        calls++;
        return { status: 200, body: {} };
      },
    },
  );
  assert.equal(badJson.status, 400);
  assert.deepEqual(badJson.body, { status: 400, code: "invalid_request", title: "Invalid JSON body" });
  assert.equal(calls, 1);

  // GET y DELETE con cuerpo -> 400 sin llamar deskFetch
  for (const method of ["GET", "DELETE"] as const) {
    const withBody = await executePluginProxyHttp(
      { method, path: "/v1/messaging/channels/ch_1", body: { nope: true }, context: "ctx_1" },
      {
        origin: null,
        deskFetch: async () => {
          calls++;
          return { status: 200, body: {} };
        },
      },
    );
    assert.equal(withBody.status, 400);
    assert.equal((withBody.body as { code: string }).code, "invalid_request");
  }
  assert.equal(calls, 1);

  // Traducción de rechazos estructurados de deskFetch
  for (const [detail, expectedStatus, retryAfterMs, expectedRetryAfter] of [
    ["no_session", 401, undefined, undefined],
    ["session_not_in_set", 403, undefined, undefined],
    ["invalid_request", 400, undefined, undefined],
    ["payload_too_large", 413, undefined, undefined],
    ["not_available_yet", 501, undefined, undefined],
    ["session_echo_mismatch", 502, undefined, undefined],
    ["response_too_large", 502, undefined, undefined],
    ["unavailable", 503, 5000, "5"],
  ] as const) {
    const errRes = await executePluginProxyHttp(
      { method: "GET", path: "/v1/messaging/channels", context: "ctx_1" },
      {
        origin: null,
        deskFetch: async () => {
          throw retryAfterMs !== undefined ? { detail, retry_after_ms: retryAfterMs } : { detail };
        },
      },
    );
    assert.equal(errRes.status, expectedStatus, detail);
    assert.equal(errRes.ok, false);
    assert.equal((errRes.body as { code: string }).code, detail);
    assert.equal(errRes.headers["retry-after"], expectedRetryAfter);
  }
});

test("listInboxAgents en Desk sin context devuelve [] sin llamar deskFetch y con context propaga ambos", async () => {
  let called = 0;
  const empty = await listInboxAgents(
    { context: null, workspaceId: "42" },
    {
      origin: null,
      deskFetch: async () => {
        called++;
        return { status: 200, body: [] };
      },
    },
  );
  assert.deepEqual(empty, []);
  assert.equal(called, 0);

  let gotContext: string | undefined;
  let gotWorkspace: string | undefined;
  const list = await listInboxAgents(
    { context: "ctx_1", workspaceId: "42" },
    {
      origin: null,
      deskFetch: async (_m, _p, _b, _k, context, workspaceId) => {
        called++;
        gotContext = context;
        gotWorkspace = workspaceId;
        return {
          status: 200,
          body: {
            data: [
              { id: "agt_1", name: "Ventas", description: "Atiende leads", status: "active" },
              { id: "agt_2", name: "Viejo", description: null, status: "archived" },
            ],
          },
        };
      },
    },
  );
  assert.equal(called, 1);
  assert.equal(gotContext, "ctx_1");
  assert.equal(gotWorkspace, "42");
  assert.deepEqual(list, [
    { id: "agt_1", name: "Ventas", description: "Atiende leads", status: "active" },
  ]);
});

test("parseSseChunk decodifica múltiples eventos y conserva el remanente incompleto", () => {
  const chunk =
    "id: 101\nevent: message.created\ndata: {\"id\":\"m1\"}\n\n" +
    "id: 102\nevent: conversation.updated\ndata: {\"id\":\"c1\",\"unread\":3}\n\n" +
    "id: 103\nevent: partial\ndata: {\"cut";

  const { events, rest } = parseSseChunk(chunk);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], { id: "101", event: "message.created", data: { id: "m1" }, raw: "{\"id\":\"m1\"}" });
  assert.deepEqual(events[1], {
    id: "102",
    event: "conversation.updated",
    data: { id: "c1", unread: 3 },
    raw: "{\"id\":\"c1\",\"unread\":3}",
  });
  assert.equal(rest, "id: 103\nevent: partial\ndata: {\"cut");

  const unwrapped = unwrapPluginSseEvent(events[0]!);
  assert.deepEqual(unwrapped, { id: "m1" });

  const signalWrapped = unwrapPluginSseEvent({
    id: "evt_9",
    event: "messaging.message.created",
    data: { id: "evt_9", type: "messaging.message.created", channel_id: "ch_1" },
    raw: "{}",
  });
  assert.equal(signalWrapped.type, "messaging.message.created");
  assert.equal(signalWrapped.channel_id, "ch_1");
});

test("parseConnectSessionPayload interpreta structuredContent y JSON en content[0].text", () => {
  const waCall = {
    server: "danil-messaging",
    tool: "messaging_connect_channel_start",
    args: { channel_type: "whatsapp" },
    result: {
      structuredContent: {
        id: "cs_wa_1",
        channel_type: "whatsapp",
        status: "pending",
        connect_url: "https://messaging.danil.ai/channels/connect/cs_wa_1?channel=whatsapp",
        state: "st_1",
      },
      _meta: { ui: { resourceUri: "ui://danil-messaging/connect", entity: "connect", interactive: true } },
    },
  };
  assert.equal(isMessagingConnectCall(waCall), true);
  assert.equal(isInteractiveMcpApp(waCall), true);

  const session = parseConnectSessionPayload(waCall);
  assert.ok(session);
  assert.equal(session.id, "cs_wa_1");
  assert.equal(session.channelType, "whatsapp");
  assert.equal(session.connectUrl, "https://messaging.danil.ai/channels/connect/cs_wa_1?channel=whatsapp");
  assert.equal(deriveInitialConnectPhase(session), "idle");

  const messengerCall = {
    server: "danil-messaging",
    tool: "messaging_connect_channel_start",
    args: { channel_type: "messenger" },
    result: {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            id: "cs_ms_2",
            channel_type: "messenger",
            status: "selecting_asset",
            discovered_assets: [{ id: "pg_1", name: "Danil Store", category: "Retail" }],
          }),
        },
      ],
    },
  };
  const msSession = parseConnectSessionPayload(messengerCall);
  assert.ok(msSession);
  assert.equal(msSession.channelType, "messenger");
  assert.equal(msSession.discoveredAssets.length, 1);
  assert.equal(msSession.discoveredAssets[0].name, "Danil Store");
  assert.equal(deriveInitialConnectPhase(msSession), "selecting_asset");
});

test("isSafeConnectUrl solo permite orígenes HTTPS de messaging y rechaza javascript/externos", () => {
  assert.equal(isSafeConnectUrl("https://messaging.danil.ai/channels/connect/cs_1"), true);
  // `messaging-staging` se retiró: ya no es un origen de messaging.
  assert.equal(isSafeConnectUrl("https://messaging-staging.danil.ai/channels/connect/cs_1"), false);
  assert.equal(isSafeConnectUrl("javascript:alert(1)"), false);
  assert.equal(isSafeConnectUrl("https://evil.example/channels/connect/cs_1"), false);
  assert.equal(isSafeConnectUrl(null), false);
});

test("parseMessagingCardTarget detecta tarjetas compactas de conversación y campaña", () => {
  const convCall = {
    server: "danil-messaging",
    tool: "messaging_get_conversation",
    args: {},
    result: {
      structuredContent: { id: "conv_42" },
      _meta: { ui: { entity: "conversation", entityId: "conv_42" } },
    },
  };
  const target = parseMessagingCardTarget(convCall);
  assert.deepEqual(target, {
    entity: "conversation",
    id: "conv_42",
    url: "https://messaging.danil.ai/?mode=card&entity=conversation&id=conv_42",
  });
  assert.equal(isInteractiveMcpApp(convCall), true);
});

test("classifyConnectProblem y parseAllowedOriginsInput cubren errores 410/409/422 y orígenes", () => {
  assert.deepEqual(classifyConnectProblem(410, null), {
    phase: "expired",
    key: "chat.messaging_connect.error_expired",
  });
  assert.deepEqual(classifyConnectProblem(0, "reconnect_channel_mismatch"), {
    phase: "error",
    key: "chat.messaging_connect.error_mismatch",
  });
  assert.deepEqual(classifyConnectProblem(422, null), {
    phase: "error",
    key: "chat.messaging_connect.error_type_mismatch",
  });
  assert.deepEqual(
    parseAllowedOriginsInput("https://a.com, https://b.com\nhttps://c.com "),
    ["https://a.com", "https://b.com", "https://c.com"],
  );
});

test("completeConnectSession desenvuelve connect_session y conserva channel_name y publishable_key", async () => {
  const originalFetch = globalThis.fetch;
  let capturedWorkspaceHeader: string | null = null;
  setEdgeContext("https://edge.danil.ai", () => "ctx_test_1");
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/identity/csrf")) {
      return new Response(JSON.stringify({ csrf_token: "csrf_1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    capturedWorkspaceHeader = new Headers(init?.headers).get("X-Danil-Workspace");
    return new Response(
      JSON.stringify({
        connect_session: { id: "cs_web_1", status: "connected", channel_id: "ch_1" },
        channel: { id: "ch_1", name: "Web Chat", config: { publishable_key: "pk_live_123" } },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const res = await completeConnectSession("cs_web_1", { allowed_origins: ["https://danil.ai"] }, { workspaceId: "42" });
    assert.equal(res.ok, true);
    assert.equal(capturedWorkspaceHeader, "42");
    assert.equal(res.session?.id, "cs_web_1");
    assert.equal(res.session?.status, "connected");
    assert.equal(res.session?.channel_name, "Web Chat");
    assert.equal(res.session?.publishable_key, "pk_live_123");
  } finally {
    setEdgeContext(null);
    globalThis.fetch = originalFetch;
  }
});

test("subscribeMessagingEvents en Desk abre con context+workspaceId, filtra por subscriptionId y limpia al cerrar", async () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  // Sin context o sin deskListen -> no-op
  let noopInvokes = 0;
  const stopNoCtx = subscribeMessagingEvents({
    origin: null,
    context: null,
    deskListen: async () => () => {},
    deskInvoke: async <T,>() => {
      noopInvokes++;
      return {} as T;
    },
    onEvent: () => {},
  });
  stopNoCtx();
  await flush();
  assert.equal(noopInvokes, 0);

  // Flujo normal: apertura, filtrado por subscriptionId, reenvío y cierre limpio
  const invokes: Array<{ command: string; args?: Record<string, unknown> }> = [];
  let listener: ((payload: unknown) => void) | null = null;
  let unlistened = 0;
  const received: PluginSseEvent[] = [];

  const stop = subscribeMessagingEvents({
    origin: null,
    context: "ctx_desk_42",
    workspaceId: "77",
    channelId: "ch_wa_1",
    deskListen: async (handler) => {
      listener = handler;
      return () => {
        unlistened++;
        listener = null;
      };
    },
    deskInvoke: async <T,>(command: string, args?: Record<string, unknown>) => {
      invokes.push({ command, args });
      if (command === "danil_plugin_sse_open") {
        return { subscriptionId: "sse_sub_1" } as T;
      }
      return { closed: true } as T;
    },
    onEvent: (ev) => received.push(ev),
  });

  await flush();
  assert.equal(invokes.length, 1);
  assert.deepEqual(invokes[0], {
    command: "danil_plugin_sse_open",
    args: { context: "ctx_desk_42", workspaceId: "77", channelId: "ch_wa_1" },
  });
  assert.ok(listener);

  // Evento de otra suscripción se ignora
  listener!({
    subscriptionId: "sse_other",
    kind: "event",
    id: "evt_0",
    event: "message.created",
    data: { id: "wrong" },
    raw: "{\"id\":\"wrong\"}",
  });
  // Evento de la suscripción activa se reenvía
  listener!({
    subscriptionId: "sse_sub_1",
    kind: "event",
    id: "evt_1",
    event: "message.created",
    data: { id: "m_1" },
    raw: "{\"id\":\"m_1\"}",
  });
  assert.deepEqual(received, [
    { id: "evt_1", event: "message.created", data: { id: "m_1" }, raw: "{\"id\":\"m_1\"}" },
  ]);

  stop();
  await flush();
  assert.equal(unlistened, 1);
  assert.deepEqual(invokes[1], {
    command: "danil_plugin_sse_close",
    args: { subscriptionId: "sse_sub_1" },
  });
});

test("subscribeMessagingEvents en Desk detiene en stopped 401/403, cierra si se cancela en vuelo y degrada limpio ante not_available_yet", async () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  // Caso 1: stopped 401 y 403 invocan onStop y limpian listener
  for (const status of [401, 403] as const) {
    let listener: ((payload: unknown) => void) | null = null;
    let unlistened = 0;
    const stops: Array<{ status: 401 | 403 }> = [];
    const events: PluginSseEvent[] = [];

    subscribeMessagingEvents({
      origin: null,
      context: "ctx_1",
      deskListen: async (handler) => {
        listener = handler;
        return () => {
          unlistened++;
        };
      },
      deskInvoke: async <T,>() => ({ subscriptionId: "sse_s1" }) as T,
      onEvent: (ev) => events.push(ev),
      onStop: (reason) => stops.push(reason),
    });

    await flush();
    listener!({ subscriptionId: "sse_s1", kind: "stopped", status });
    listener!({
      subscriptionId: "sse_s1",
      kind: "event",
      id: "late",
      event: "message.created",
      data: { late: true },
      raw: "{\"late\":true}",
    });
    assert.deepEqual(stops, [{ status }]);
    assert.equal(unlistened, 1);
    assert.equal(events.length, 0);
  }

  // Caso 2: cancelación mientras danil_plugin_sse_open está en vuelo cierra de inmediato al resolver
  let resolveOpen!: (v: { subscriptionId: string }) => void;
  const openPromise = new Promise<{ subscriptionId: string }>((resolve) => {
    resolveOpen = resolve;
  });
  const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
  let unlistenedInFlight = 0;

  const stopEarly = subscribeMessagingEvents({
    origin: null,
    context: "ctx_race",
    deskListen: async () => () => {
      unlistenedInFlight++;
    },
    deskInvoke: async <T,>(command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      if (command === "danil_plugin_sse_open") {
        return (await openPromise) as T;
      }
      return { closed: true } as T;
    },
    onEvent: () => {},
  });

  await flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "danil_plugin_sse_open");
  stopEarly();
  assert.equal(unlistenedInFlight, 1);
  resolveOpen({ subscriptionId: "sse_orphan_guarded" });
  await flush();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], {
    command: "danil_plugin_sse_close",
    args: { subscriptionId: "sse_orphan_guarded" },
  });

  // Caso 3: not_available_yet (motor anterior) degrada limpio sin reintentos ni rechazo
  let openAttempts = 0;
  let unlistenedOldEngine = 0;
  subscribeMessagingEvents({
    origin: null,
    context: "ctx_old",
    deskListen: async () => () => {
      unlistenedOldEngine++;
    },
    deskInvoke: async <T,>(command: string) => {
      if (command === "danil_plugin_sse_open") {
        openAttempts++;
        throw { detail: "not_available_yet" };
      }
      return {} as T;
    },
    onEvent: () => {},
  });

  await flush();
  assert.equal(openAttempts, 1);
  assert.equal(unlistenedOldEngine, 1);
});

test("isMessagingConnectCall soporta nombres de Neon/Gemini con guion bajo sencillo y prefijos", () => {
  assert.equal(
    isMessagingConnectCall({ server: "danil", tool: "mcp_danil_messaging_connect_channel_start" }),
    true,
  );
  assert.equal(
    isMessagingConnectCall({ server: "danil", tool: "danil_messaging_connect_channel_start" }),
    true,
  );
  assert.equal(
    isMessagingConnectCall({ server: "danil", tool: "messaging_connect_channel_start" }),
    true,
  );
  assert.equal(
    isMessagingConnectCall({ server: "danil", tool: "mcp__danil__messaging_connect_channel_start" }),
    true,
  );
  assert.equal(
    isMessagingConnectCall({ server: "danil", tool: "danil·messaging_connect_channel_start" }),
    true,
  );
  assert.equal(
    isMessagingConnectCall({ server: "danil", tool: "messaging_channels_list" }),
    false,
  );
});

test("parseConnectSessionPayload desenvuelve payloads anidados connect_session + channel", () => {
  const session = parseConnectSessionPayload({
    server: "danil",
    tool: "mcp_danil_messaging_connect_channel_start",
    arguments: { channel_type: "web" },
    result: {
      structuredContent: {
        connect_session: {
          id: "cs_nested_1",
          status: "connected",
          connect_url: "https://messaging.danil.ai/c#ct1.nested",
        },
        channel: {
          id: "ch_nested_1",
          name: "Chat Sitio Web",
          channel_type: "web",
          config: { publishable_key: "pk_live_nested" },
        },
      },
    },
  });
  assert.equal(session?.id, "cs_nested_1");
  assert.equal(session?.channelType, "web");
  assert.equal(session?.status, "connected");
  assert.equal(session?.connectUrl, "https://messaging.danil.ai/c#ct1.nested");
  assert.equal(session?.channelId, "ch_nested_1");
  assert.equal(session?.channelName, "Chat Sitio Web");
  assert.equal(session?.publishableKey, "pk_live_nested");
});

test("isHostedConnectUrl y extractHostedConnectSessionId validan formatos hospedados y orígenes permitidos", () => {
  assert.equal(isHostedConnectUrl("https://messaging.danil.ai/c#ct1.abc"), true);
  assert.equal(extractHostedConnectSessionId("https://messaging.danil.ai/c#ct1.abc"), null);

  assert.equal(isHostedConnectUrl("https://messaging.danil.ai/channels/connect/cs_path_1"), true);
  assert.equal(extractHostedConnectSessionId("https://messaging.danil.ai/channels/connect/cs_path_1"), "cs_path_1");

  assert.equal(
    isHostedConnectUrl("https://messaging.danil.ai/?mode=connect&channel_type=instagram&session_id=cs_q1"),
    true,
  );
  assert.equal(
    extractHostedConnectSessionId("https://messaging.danil.ai/?mode=connect&channel_type=instagram&session_id=cs_q1"),
    "cs_q1",
  );
  assert.equal(
    isHostedConnectUrl("https://messaging-staging.danil.ai/?mode=connect&channel_type=instagram&session_id=cs_q1"),
    false,
    "messaging-staging se retiró",
  );

  assert.equal(isHostedConnectUrl("https://messaging.danil.ai/c"), false);
  assert.equal(isHostedConnectUrl("https://messaging.danil.ai/channels/connect/"), false);
  assert.equal(isHostedConnectUrl("https://evil.example/c#ct1.abc"), false);
  assert.equal(isHostedConnectUrl("http://messaging.danil.ai/c#ct1.abc"), false);
});

test("inferConnectChannelType prioriza parámetro URL, luego texto explícito y luego hint del turno", () => {
  assert.equal(
    inferConnectChannelType(
      "https://messaging.danil.ai/?mode=connect&channel_type=instagram&session_id=cs_1",
      "Conectar WhatsApp",
      "messenger",
    ),
    "instagram",
  );
  assert.equal(
    inferConnectChannelType("https://messaging.danil.ai/c#ct1.ig", "Conecta tu cuenta de Instagram aquí", "whatsapp"),
    "instagram",
  );
  assert.equal(
    inferConnectChannelType("https://messaging.danil.ai/c#ct1.fb", "Flujo de Facebook Messenger"),
    "messenger",
  );
  assert.equal(
    inferConnectChannelType("https://messaging.danil.ai/c#ct1.wa", "Abre el enlace web para conectar WhatsApp"),
    "whatsapp",
  );
  assert.equal(
    inferConnectChannelType("https://messaging.danil.ai/c#ct1.web", "Configura tu webchat"),
    "web",
  );
  assert.equal(
    inferConnectChannelType("https://messaging.danil.ai/c#ct1.hint", "Abre el siguiente enlace:", "instagram"),
    "instagram",
  );
  assert.equal(
    inferConnectChannelType("https://messaging.danil.ai/c#ct1.web2", "Conecta web aquí"),
    "web",
  );
  assert.equal(inferConnectChannelType("https://messaging.danil.ai/c#ct1.def", "Abre este link"), "whatsapp");
  assert.equal(
    connectCallChannelHint({
      server: "danil",
      tool: "mcp_danil_messaging_connect_channel_start",
      arguments: { channel_type: "messenger" },
    }),
    "messenger",
  );
});

test("splitMessagingConnectLinks reemplaza enlaces sueltos, anexa tarjetas tras prosa, omite bloques de código, espera en streaming y deduplica", () => {
  const standalone = splitMessagingConnectLinks(
    "Se creó una sesión para conectar un canal de WhatsApp.\n\nhttps://messaging.danil.ai/c#ct1.wa123\n\nNota: vence en 30 minutos.",
    { streaming: false },
  );
  assert.deepEqual(
    standalone.map((p) => p.kind),
    ["markdown", "connect_card", "markdown"],
  );
  assert.equal(standalone[1].kind === "connect_card" ? standalone[1].channelType : null, "whatsapp");
  assert.equal(
    standalone[1].kind === "connect_card" ? standalone[1].url : null,
    "https://messaging.danil.ai/c#ct1.wa123",
  );

  const mdLink = splitMessagingConnectLinks(
    "[Conectar Instagram ahora](https://messaging.danil.ai/c#ct1.ig123).",
    { streaming: false },
  );
  assert.equal(mdLink.length, 1);
  assert.equal(mdLink[0].kind, "connect_card");
  if (mdLink[0].kind === "connect_card") {
    assert.equal(mdLink[0].channelType, "instagram");
    assert.equal(mdLink[0].url, "https://messaging.danil.ai/c#ct1.ig123");
  }

  const inlinePunct = splitMessagingConnectLinks(
    "Abre https://messaging.danil.ai/c#ct1.fb123, para conectar Facebook.\nLuego me avisas.",
    { streaming: false },
  );
  assert.deepEqual(
    inlinePunct.map((p) => p.kind),
    ["markdown", "connect_card", "markdown"],
  );
  if (inlinePunct[1].kind === "connect_card") {
    assert.equal(inlinePunct[1].url, "https://messaging.danil.ai/c#ct1.fb123");
    assert.equal(inlinePunct[1].channelType, "messenger");
  }

  const fenced = splitMessagingConnectLinks(
    "Ejemplo:\n```\nhttps://messaging.danil.ai/c#ct1.fenced\n```\n",
    { streaming: false },
  );
  assert.deepEqual(
    fenced.map((p) => p.kind),
    ["markdown"],
  );

  const streamingUnterminated = splitMessagingConnectLinks(
    "Abre el enlace:\nhttps://messaging.danil.ai/c#ct1.partial",
    { streaming: true },
  );
  assert.deepEqual(
    streamingUnterminated.map((p) => p.kind),
    ["markdown"],
  );

  const streamingClosed = splitMessagingConnectLinks(
    "Abre el enlace:\nhttps://messaging.danil.ai/c#ct1.partial\n",
    { streaming: true },
  );
  assert.deepEqual(
    streamingClosed.map((p) => p.kind),
    ["markdown", "connect_card"],
  );

  const skipUrls = collectConnectUrls([
    {
      server: "danil",
      tool: "messaging_connect_channel_start",
      arguments: { channel_type: "whatsapp" },
      result: { structuredContent: { connect_url: "https://messaging.danil.ai/c#ct1.already" } },
    },
  ]);
  const deduped = splitMessagingConnectLinks(
    "Ya tienes https://messaging.danil.ai/c#ct1.already y aquí otro nuevo https://messaging.danil.ai/c#ct1.fresh y repetido https://messaging.danil.ai/c#ct1.fresh",
    { streaming: false, skipUrls },
  );
  const cards = deduped.filter((p) => p.kind === "connect_card");
  assert.equal(cards.length, 1);
  assert.equal(cards[0].url, "https://messaging.danil.ai/c#ct1.fresh");

  const boldStandalone = splitMessagingConnectLinks(
    "Abre el enlace:\n**https://messaging.danil.ai/c#ct1.bold**",
    { streaming: false },
  );
  assert.deepEqual(
    boldStandalone.map((p) => p.kind),
    ["markdown", "connect_card"],
  );
  if (boldStandalone[1].kind === "connect_card") {
    assert.equal(boldStandalone[1].url, "https://messaging.danil.ai/c#ct1.bold");
  }
});

test("parseChannelConnectedMessage soporta hostBridge camelCase, JSON-RPC y snake_case", () => {
  assert.deepEqual(
    parseChannelConnectedMessage({
      type: "danil:channel-connected",
      sessionId: "cs_1",
      channel: { name: "Danil WA" },
    }),
    { sessionId: "cs_1", channelName: "Danil WA" },
  );
  assert.deepEqual(
    parseChannelConnectedMessage({
      jsonrpc: "2.0",
      method: "ui/notifications/channel-connected",
      params: { sessionId: "cs_2", channel: { name: "Mi IG" } },
    }),
    { sessionId: "cs_2", channelName: "Mi IG" },
  );
  assert.deepEqual(
    parseChannelConnectedMessage({
      type: "danil:channel-connected",
      session_id: "cs_3",
      channel_name: "Mi Web",
    }),
    { sessionId: "cs_3", channelName: "Mi Web" },
  );
  assert.equal(parseChannelConnectedMessage({ type: "other:event" }), null);
  assert.equal(parseChannelConnectedMessage("raw-string"), null);
  assert.equal(parseChannelConnectedMessage(null), null);
});

test("watchPopupClose notifica al cerrar popup y cancela limpio si llega stop durante settleMs", async () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const fakePopup = { closed: false };
  let closedCount = 0;
  const stop1 = watchPopupClose(fakePopup, {
    pollMs: 10,
    settleMs: 20,
    onClosed: () => {
      closedCount++;
    },
  });
  await sleep(25);
  assert.equal(closedCount, 0);
  fakePopup.closed = true;
  await sleep(50);
  assert.equal(closedCount, 1);
  stop1();

  // Si stop() se llama mientras corre settleMs (por postMessage en tránsito), onClosed nunca se dispara.
  const racePopup = { closed: true };
  let raceCount = 0;
  const stop2 = watchPopupClose(racePopup, {
    pollMs: 10,
    settleMs: 60,
    onClosed: () => {
      raceCount++;
    },
  });
  await sleep(25);
  stop2();
  await sleep(60);
  assert.equal(raceCount, 0);

  // Un getter de `.closed` que lanza no rompe el intervalo y se detiene limpio con stop().
  const throwingPopup = {
    get closed(): boolean {
      throw new Error("cross-origin access blocked");
    },
  };
  let thrownCount = 0;
  const stop3 = watchPopupClose(throwingPopup, {
    pollMs: 10,
    settleMs: 10,
    onClosed: () => {
      thrownCount++;
    },
  });
  await sleep(30);
  stop3();
  assert.equal(thrownCount, 0);
});

test("executePluginProxyHttp comparte caché, singleflight y el reintento único", async () => {
  const calls: { url: string; csrf: string | null; key: string | null }[] = [];
  let tokens = 0;
  let writes = 0;
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const url = String(input);
    calls.push({ url, csrf: h.get("X-CSRF-Token"), key: h.get("Idempotency-Key") });
    if (url.endsWith("/v1/identity/csrf")) return Response.json({ csrf_token: `t${++tokens}` });
    return ++writes === 1
      ? Response.json({ code: "csrf_failed" }, { status: 403, headers: { "content-type": "application/problem+json" } })
      : Response.json({ ok: true });
  }) as typeof fetch;
  const run = (key: string) =>
    executePluginProxyHttp({ method: "POST", path: "/v1/agents/x", headers: { "Idempotency-Key": key }, body: "{}" } as never, { origin: "https://edge.danil.ai", fetcher });
  const [a, b] = await Promise.all([run("k1"), run("k2")]);
  assert.equal(a.ok && b.ok, true);
  assert.equal(calls.filter((c) => c.url.endsWith("/v1/identity/csrf")).length, 2); // uno compartido + uno fresco tras el 403
  const sent = calls.filter((c) => !c.url.endsWith("/v1/identity/csrf"));
  assert.equal(sent.length, 3);
  const retried = sent.find((c) => c.csrf === "t2");
  assert.ok(retried);
  assert.equal(sent.filter((c) => c.key === retried.key).length, 2, "el reintento conserva la Idempotency-Key");
});

test("listMessagingChannels y listCustomHttpConnectors leen listas activas y degradan ante 404/501/sin context", async () => {
  let called = 0;
  assert.deepEqual(
    await listMessagingChannels(
      { context: null, workspaceId: "42" },
      {
        origin: null,
        deskFetch: async () => {
          called++;
          return { status: 200, body: [] };
        },
      },
    ),
    [],
  );
  assert.equal(called, 0);

  const channels = await listMessagingChannels(
    { context: "ctx_1", workspaceId: "42" },
    {
      origin: null,
      deskFetch: async (_m, path) => {
        assert.equal(path, "/v1/messaging/channels");
        return {
          status: 200,
          body: {
            data: [
              { id: "ch_1", channel_type: "whatsapp", name: "Danil Onboarding", identity: "+52 1 81", status: "active" },
              { id: "ch_2", channel_type: "instagram", name: "@danil", status: "archived" },
              { id: "ch_3", channel_type: "web", identity: "danil.ai", status: "active" },
            ],
          },
        };
      },
    },
  );
  assert.deepEqual(channels, [
    { id: "ch_1", channelType: "whatsapp", name: "Danil Onboarding", identity: "+52 1 81", status: "active" },
    { id: "ch_3", channelType: "web", name: "danil.ai", identity: "danil.ai", status: "active" },
  ]);

  const httpConnectors = await listCustomHttpConnectors(
    { context: "ctx_1", workspaceId: "42" },
    {
      origin: null,
      deskFetch: async (_m, path) => {
        assert.equal(path, "/v1/connectors/custom");
        return {
          status: 200,
          body: {
            items: [
              { id: "c1", slug: "bitrix24", display_name: "Bitrix24 CRM", state: "active", operations: [{}, {}] },
              { id: "c2", slug: "old", display_name: "Old", state: "disabled", operations: [] },
            ],
          },
        };
      },
    },
  );
  assert.deepEqual(httpConnectors, [
    { id: "c1", slug: "bitrix24", name: "Bitrix24 CRM", state: "active", operationsCount: 2 },
  ]);

  assert.deepEqual(
    await listCustomHttpConnectors(
      { context: "ctx_1", workspaceId: "42" },
      { origin: null, deskFetch: async () => ({ status: 501, body: {} }) },
    ),
    [],
  );
});

test("F14: on the web the explicit context wins over the window's active group in X-Danil-Session", async () => {
  const realFetch = globalThis.fetch;
  const seen: Array<string | null> = [];
  setEdgeContext("https://edge.danil.ai", () => "ctx_global");
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(new Headers(init?.headers).get("X-Danil-Session"));
    return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    await listMessagingChannels({ context: "ctx_menu", workspaceId: "42" });
    await listCustomHttpConnectors({ context: "ctx_menu", workspaceId: "42" });
    await listMessagingChannels({ workspaceId: "42" });
    assert.deepEqual(seen, ["ctx_menu", "ctx_menu", "ctx_global"], "without an explicit context the active group still applies");
  } finally {
    globalThis.fetch = realFetch;
    setEdgeContext(null);
  }
});

test("a failed read is an error, not an empty list: 403, 500 and no network reject; 404 and 501 stay empty", async () => {
  const reply = (status: number) => ({ origin: "https://edge.test", fetcher: (async () => new Response(JSON.stringify({ code: "x" }), { status, headers: { "content-type": "application/json" } })) as typeof fetch });
  for (const status of [401, 403, 429, 500, 503]) {
    await assert.rejects(listMessagingChannels({ context: "ctx_1" }, reply(status)), (error: unknown) => error instanceof MessagingConnectorsReadError && error.status === status, `channels ${status}`);
    await assert.rejects(listCustomHttpConnectors({ context: "ctx_1" }, reply(status)), (error: unknown) => error instanceof MessagingConnectorsReadError && error.status === status, `custom ${status}`);
  }
  for (const status of [404, 501]) {
    assert.deepEqual(await listMessagingChannels({ context: "ctx_1" }, reply(status)), [], `channels ${status}`);
    assert.deepEqual(await listCustomHttpConnectors({ context: "ctx_1" }, reply(status)), [], `custom ${status}`);
  }
  const offline = { origin: "https://edge.test", fetcher: (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch };
  await assert.rejects(listMessagingChannels({ context: "ctx_1" }, offline), (error: unknown) => error instanceof MessagingConnectorsReadError && error.status === null);
  const desk = { origin: null, deskFetch: (async () => { throw { detail: "no_session" }; }) as never };
  await assert.rejects(listMessagingChannels({ context: "ctx_1" }, desk), (error: unknown) => error instanceof MessagingConnectorsReadError && error.status === 401);

  const controller = new AbortController();
  controller.abort();
  const aborting = { origin: "https://edge.test", fetcher: (async (_i: RequestInfo | URL, init?: RequestInit) => { init?.signal?.throwIfAborted(); return new Response("[]"); }) as typeof fetch };
  await assert.rejects(listMessagingChannels({ context: "ctx_1", signal: controller.signal }, aborting), (error: unknown) => !(error instanceof MessagingConnectorsReadError), "an abort is not reported as a failed read");
});
