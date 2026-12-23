import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  connectionPrerequisiteOf,
  extensionConnectionReturnOf,
  extensionConnectionsOf,
  extensionConnectStartOf,
  reconnectRequestOf,
} from "../src/extension-connections.ts";
import {
  disconnectExtensionConnection,
  ExtensionsApiError,
  listExtensionConnections,
  setExtensionAgentConnection,
  startExtensionConnection,
} from "../src/extensions.ts";

// Fixtures normativos de `danil-contracts` (contract/connectors-v1/PIN).
const vectors = JSON.parse(
  readFileSync(new URL("../contract/connectors-v1/extension-connections-v1.json", import.meta.url), "utf8"),
) as {
  examples: Record<string, { response: { connections: Record<string, unknown>[] } }>;
  invalid_responses: { name: string; response: unknown }[];
};
const GOOGLE = vectors.examples.google_needs_reconnect!.response;
const ACME = vectors.examples.acme_connected!.response;

type Call = { method: string; url: string; csrf: string | null; key: string | null; body: string | null };

function webDeps(reply: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/identity/csrf")) return Response.json({ csrf_token: "csrf" });
    const headers = new Headers(init?.headers);
    const call = {
      method: init?.method ?? "GET",
      url,
      csrf: headers.get("X-CSRF-Token"),
      key: headers.get("Idempotency-Key"),
      body: typeof init?.body === "string" ? init.body : null,
    };
    calls.push(call);
    return reply(call);
  }) as typeof fetch;
  return { calls, deps: { origin: "https://edge.test", fetcher } };
}

test("la lista se lee del servidor: estado, cuenta, scopes y si se puede conectar o desconectar", () => {
  const [g] = extensionConnectionsOf(GOOGLE);
  assert.equal(g?.id, "google_account");
  assert.equal(g?.status, "needs_reconnect");
  assert.equal(g?.account_label, "persona@acme.example");
  assert.deepEqual(g?.missing_scopes, ["https://www.googleapis.com/auth/calendar.events"]);
  assert.equal(g?.can_connect, true);
  assert.equal(g?.can_disconnect, true);
  assert.deepEqual(g?.title, { es: "Cuenta de Google", en: "Google account" });

  const [acme] = extensionConnectionsOf(ACME);
  assert.equal(acme?.status, "connected");
  assert.equal(acme?.account_label, "equipo@acme.example");

  // Respuestas que el contrato declara inválidas: nunca dan un botón que no toca ni pintan una credencial.
  const invalid = new Map(vectors.invalid_responses.map((v) => [v.name, extensionConnectionsOf(v.response)[0]]));
  assert.equal(invalid.get("not_offered_with_can_connect_true_rejected")?.can_connect, false);
  assert.equal(invalid.get("token_in_account_label_rejected")?.account_label, null);
  assert.equal("access_token" in (invalid.get("extra_token_field_rejected") ?? {}), false);
  assert.equal("connect" in (invalid.get("legacy_connect_object_rejected") ?? {}), false);

  const base = GOOGLE.connections[0]!;
  const [offered] = extensionConnectionsOf({ connections: [{ ...base, status: "not_offered", can_connect: true }] });
  assert.equal(offered?.can_connect, false, "not_offered nunca ofrece conectar");
  assert.equal(offered?.account_label, null);
  const [token] = extensionConnectionsOf({ connections: [{ ...base, account_label: "Bearer abc", access_token: "x" }] });
  assert.equal(token?.account_label, null, "algo con forma de credencial no se pinta");
  assert.equal("access_token" in (token ?? {}), false);
  assert.deepEqual(extensionConnectionsOf({ connections: [{ ...base, id: "../x" }] }), []);
  assert.throws(() => extensionConnectionsOf({ items: [] }), /bad_connections/);
});

test("conectar solo acepta una página https; la vuelta lee connection_status y un código seguro", () => {
  assert.deepEqual(extensionConnectStartOf({ authorize_url: "https://idp.example/a", expires_at: "2026-12-20T00:10:00Z" }), {
    authorize_url: "https://idp.example/a",
    expires_at: "2026-12-20T00:10:00Z",
  });
  assert.throws(() => extensionConnectStartOf({ authorize_url: "javascript:alert(1)" }), /bad_connect/);
  assert.throws(() => extensionConnectStartOf({ authorize_url: "http://idp.example/a" }), /bad_connect/);
  assert.deepEqual(extensionConnectionReturnOf("?connection_status=connected"), { status: "connected", error: null });
  assert.deepEqual(extensionConnectionReturnOf("?connection_status=error&connection_error=invalid_grant"), { status: "error", error: "invalid_grant" });
  assert.equal(extensionConnectionReturnOf("?state=s&connect_code=c"), null);
});

test("reconnectRequestOf solo conoce el 409 genérico y su `reason` cerrado", () => {
  assert.deepEqual(
    reconnectRequestOf({ code: "integration_needs_reconnect", reason: "agent_connection_missing", provider: "google", extension_id: "ai.danil.google-calendar" }),
    { code: "integration_needs_reconnect", reason: "agent_connection_missing", provider: "google", extension_id: "ai.danil.google-calendar", missing_scopes: [] },
  );
  const scopes = reconnectRequestOf({ error: { code: "integration_needs_reconnect", reason: "scopes_missing", missing_scopes: ["s1", "s1", "s2"] } });
  assert.equal(scopes?.reason, "scopes_missing");
  assert.deepEqual(scopes?.missing_scopes, ["s1", "s2"]);
  assert.equal(reconnectRequestOf({ code: "integration_needs_reconnect", reason: "otra_cosa" })?.reason, null);
  // Un código con nombre de proveedor no es del contrato de /v1/extensions/*: no abre nada.
  assert.equal(reconnectRequestOf({ code: "acme_scopes_missing", missing_scopes: ["s1"] }), null);
  assert.equal(reconnectRequestOf({ code: "extension_not_installed" }), null);
});

test("Web: listar, conectar (POST), desconectar (DELETE) y designar, todo bajo /v1/extensions con CSRF e Idempotency-Key", async () => {
  const { calls, deps } = webDeps((call) => {
    if (call.method === "GET") return Response.json(GOOGLE);
    if (call.method === "POST") return Response.json({ authorize_url: "https://idp.example/authorize?x=1", expires_at: null }, { status: 201 });
    if (call.method === "PUT") return Response.json({ installation_id: "i1", organization_id: "org_1", extension_id: "ai.danil.google-calendar", agent_oauth_subject: "user_1" });
    return new Response(null, { status: 204 });
  });

  const [conn] = await listExtensionConnections("ai.danil.google-calendar", {}, deps);
  assert.equal(calls[0]?.url, "https://edge.test/v1/extensions/ai.danil.google-calendar/connections");

  const start = await startExtensionConnection("ai.danil.google-calendar", conn!.id, "https://app.test/oauth/return", {}, deps);
  assert.equal(start.authorize_url, "https://idp.example/authorize?x=1");
  assert.equal(calls[1]?.method, "POST");
  assert.equal(calls[1]?.url, "https://edge.test/v1/extensions/ai.danil.google-calendar/connections/google_account");
  assert.equal(calls[1]?.body, JSON.stringify({ return_to: "https://app.test/oauth/return" }));
  assert.equal(calls[1]?.csrf, "csrf");
  assert.match(calls[1]?.key ?? "", /^[0-9a-f-]{36}$/);

  await disconnectExtensionConnection("ai.danil.google-calendar", conn!.id, {}, deps);
  assert.equal(calls[2]?.method, "DELETE");
  assert.equal(calls[2]?.url, "https://edge.test/v1/extensions/ai.danil.google-calendar/connections/google_account");
  assert.equal(calls[2]?.body, null);

  const installation = await setExtensionAgentConnection("ai.danil.google-calendar", true, {}, deps);
  assert.equal(installation.agent_oauth_subject, "user_1");
  await setExtensionAgentConnection("ai.danil.google-calendar", false, {}, deps);
  const [put, del] = calls.slice(3);
  assert.equal(put?.method, "PUT");
  assert.equal(put?.url, "https://edge.test/v1/extensions/ai.danil.google-calendar/installation/agent-connection");
  assert.equal(put?.body, null, "sin cuerpo");
  assert.equal(del?.method, "DELETE");
  assert.notEqual(put?.key, del?.key);
});

test("Desk: conectar y desconectar van por la ventana (`danil_edge_fetch`) a /v1/extensions con su Idempotency-Key", async () => {
  const seen: { method: string; path: string; body: unknown; key?: string }[] = [];
  const deps = {
    origin: null,
    deskFetch: (async (method: string, path: string, body?: unknown, key?: string) => {
      seen.push({ method, path, body, key });
      if (method === "POST") return { status: 201, body: { authorize_url: "https://idp.example/a", expires_at: null } };
      return { status: 204, body: null };
    }) as never,
  };
  const start = await startExtensionConnection("com.acme.tracker", "acme_oauth_account", "danil://integrations/connected", {}, deps);
  assert.equal(start.authorize_url, "https://idp.example/a");
  await disconnectExtensionConnection("com.acme.tracker", "acme_oauth_account", {}, deps);
  assert.deepEqual(seen.map((s) => [s.method, s.path]), [
    ["POST", "/v1/extensions/com.acme.tracker/connections/acme_oauth_account"],
    ["DELETE", "/v1/extensions/com.acme.tracker/connections/acme_oauth_account"],
  ]);
  assert.deepEqual(seen[0]?.body, { return_to: "danil://integrations/connected" });
  assert.match(seen[0]?.key ?? "", /^[0-9a-f-]{36}$/);
  assert.match(seen[1]?.key ?? "", /^[0-9a-f-]{36}$/);
  await assert.rejects(
    startExtensionConnection("com.acme.tracker", "acme_oauth_account", undefined, {}, {
      origin: null,
      deskFetch: (async () => ({ status: 201, body: { authorize_url: "javascript:x" } })) as never,
    }),
    (e: unknown) => e instanceof ExtensionsApiError && e.code === "invalid_response",
  );
});

test("el requisito previo se lee del manifiesto o de la conexión; lo que no cumple el contrato no se pinta", () => {
  const prerequisite = {
    summary: { es: "El administrador debe permitir Danil una vez", en: "Your administrator must allow Danil once" },
    copy_value: "https://edge.danil.ai/**",
    guide_url: { es: "https://danil.ai/es/doc/notas/", en: "https://danil.ai/doc/notas/" },
  };
  assert.deepEqual(connectionPrerequisiteOf(prerequisite), prerequisite);
  const [resolved, without] = extensionConnectionsOf({
    connections: [{ id: "a", status: "not_connected", prerequisite }, { id: "b", status: "not_connected" }],
  });
  assert.deepEqual(resolved?.prerequisite, prerequisite);
  assert.equal(without?.prerequisite, null);

  const solo = { summary: { es: "Actívalo antes" }, copy_value: null, guide_url: null };
  assert.deepEqual(connectionPrerequisiteOf({ summary: { es: "Actívalo antes" } }), solo);
  assert.deepEqual(connectionPrerequisiteOf({ ...solo, copy_value: "dos palabras", guide_url: { es: "http://danil.ai/doc" } }), solo);
  assert.deepEqual(connectionPrerequisiteOf({ ...solo, guide_url: { es: "javascript:alert(1)", en: "https://danil.ai/doc" } }), solo);
  assert.deepEqual(connectionPrerequisiteOf({ ...solo, guide_url: { es: "https://a:b@danil.ai/doc" } }), solo);
  for (const bad of [null, "texto", {}, { summary: "suelto" }, { summary: { en: "only" } }]) assert.equal(connectionPrerequisiteOf(bad), null);
});
