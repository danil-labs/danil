import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  edgePathOf,
  extensionConnectionsOf,
  reconnectRequestOf,
  withReturnTo,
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
  examples: Record<string, { extension_id: string; response: unknown }>;
  invalid_responses: { name: string; extensionId: string; response: unknown }[];
};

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

test("los ejemplos del contrato se leen tal cual: Google con navigate y Pipes con post_then_navigate", () => {
  const google = vectors.examples.google_navigate!;
  const [g] = extensionConnectionsOf(google.response, google.extension_id);
  assert.equal(g?.id, "google_account");
  assert.equal(g?.status, "needs_reconnect");
  assert.equal(g?.account_label, "persona@acme.example");
  assert.deepEqual(g?.missing_scopes, ["https://www.googleapis.com/auth/calendar.events"]);
  assert.deepEqual(g?.connect, { kind: "navigate", url: "/v1/credentials/google/authorize?extension_id=ai.danil.google-calendar" });
  assert.deepEqual(g?.disconnect, { method: "DELETE", url: "/v1/credentials/google" });

  const pipes = vectors.examples.pipes_post_then_navigate!;
  const [p] = extensionConnectionsOf(pipes.response, pipes.extension_id);
  assert.equal(p?.status, "connected");
  assert.equal(p?.connect?.kind, "post_then_navigate");
  assert.deepEqual(p?.title, { es: "Cuenta de Acme", en: "Acme account" });
});

test("las respuestas inválidas del contrato nunca dan una acción insegura ni pintan una credencial", () => {
  const byName = new Map(vectors.invalid_responses.map((v) => [v.name, extensionConnectionsOf(v.response, v.extensionId)[0]]));
  assert.equal(byName.get("absolute_url_in_connect_rejected")?.connect, null);
  assert.equal(byName.get("protocol_relative_url_in_connect_rejected")?.connect, null);
  assert.equal(byName.get("traversal_url_in_disconnect_rejected")?.disconnect, null);
  assert.equal(byName.get("not_offered_with_non_null_connect_rejected")?.connect, null);
  assert.equal(byName.get("disconnect_with_non_delete_method_rejected")?.disconnect, null);
  assert.equal(byName.get("missing_extension_id_in_connect_url_rejected")?.connect, null);
  assert.equal(byName.get("token_in_account_label_rejected")?.account_label, null);
  // Un campo extra (p. ej. un token) no se copia a la entrada.
  assert.equal("access_token" in (byName.get("extra_token_field_rejected") ?? {}), false);
  assert.throws(() => extensionConnectionsOf({ items: [] }), /bad_connections/);
});

test("edgePathOf solo acepta rutas relativas del borde, sin traversal ni dobles barras", () => {
  assert.equal(edgePathOf("/v1/credentials/google"), "/v1/credentials/google");
  assert.equal(edgePathOf("/v1/a/%2e%2e/b"), null);
  assert.equal(edgePathOf("/v1//evil"), null);
  assert.equal(edgePathOf("https://edge.test/v1/x"), null);
  assert.equal(edgePathOf("/v2/x"), null);
  assert.equal(withReturnTo("/v1/x?extension_id=a", "https://app.test/oauth/return"), "/v1/x?extension_id=a&return_to=https%3A%2F%2Fapp.test%2Foauth%2Freturn");
});

test("reconnectRequestOf lee los dos 409 de reconexión, con y sin sobre `error`", () => {
  assert.deepEqual(
    reconnectRequestOf({ code: "integration_needs_reconnect", reason: "agent_connection_missing", provider: "google", extension_id: "ai.danil.google-calendar" }),
    { code: "integration_needs_reconnect", reason: "agent_connection_missing", provider: "google", extension_id: "ai.danil.google-calendar", missing_scopes: [] },
  );
  assert.deepEqual(reconnectRequestOf({ error: { code: "google_scopes_missing", missing_scopes: ["s1", "s1", "s2"] } })?.missing_scopes, ["s1", "s2"]);
  assert.equal(reconnectRequestOf({ code: "extension_not_installed" }), null);
});

test("listar, conectar (navigate y post_then_navigate), desconectar y designar la cuenta para los canales", async () => {
  const pipes = vectors.examples.pipes_post_then_navigate!;
  const { calls, deps } = webDeps((call) => {
    if (call.method === "GET") return Response.json(pipes.response);
    if (call.method === "POST") return Response.json({ authorize_url: "https://idp.example/authorize?x=1" }, { status: 201 });
    if (call.method === "PUT") return Response.json({ installation_id: "i1", organization_id: "org_1", extension_id: pipes.extension_id, agent_oauth_subject: "user_1" });
    return new Response(null, { status: 204 });
  });

  const [conn] = await listExtensionConnections(pipes.extension_id, {}, deps);
  assert.equal(calls[0]?.url, "https://edge.test/v1/extensions/com.acme.tracker/connections");

  const page = await startExtensionConnection(conn!.connect!, "https://app.test/oauth/return", {}, deps);
  assert.equal(page, "https://idp.example/authorize?x=1");
  assert.equal(calls[1]?.method, "POST");
  assert.equal(calls[1]?.url, "https://edge.test/v1/credentials/providers/acme/connections?extension_id=com.acme.tracker");
  assert.equal(calls[1]?.body, JSON.stringify({ return_to: "https://app.test/oauth/return" }));
  assert.equal(calls[1]?.csrf, "csrf");

  const google = extensionConnectionsOf(vectors.examples.google_navigate!.response, "ai.danil.google-calendar")[0]!;
  const nav = await startExtensionConnection(google.connect!, "https://app.test/oauth/return", {}, deps);
  assert.equal(nav, "https://edge.test/v1/credentials/google/authorize?extension_id=ai.danil.google-calendar&return_to=https%3A%2F%2Fapp.test%2Foauth%2Freturn");
  assert.equal(calls.length, 2, "navigate no hace peticiones: lo abre el navegador");
  await assert.rejects(startExtensionConnection(google.connect!, undefined, {}, { origin: null, deskFetch: async () => ({ status: 200, body: null }) }), (e: unknown) => e instanceof ExtensionsApiError && e.code === "route_unavailable");

  await disconnectExtensionConnection(conn!.disconnect!, {}, deps);
  assert.equal(calls[2]?.method, "DELETE");
  assert.equal(calls[2]?.url, "https://edge.test/v1/credentials/providers/acme/connections/me");

  const installation = await setExtensionAgentConnection(pipes.extension_id, true, {}, deps);
  assert.equal(installation.agent_oauth_subject, "user_1");
  await setExtensionAgentConnection(pipes.extension_id, false, {}, deps);
  const [put, del] = calls.slice(3);
  assert.equal(put?.method, "PUT");
  assert.equal(put?.url, "https://edge.test/v1/extensions/com.acme.tracker/installation/agent-connection");
  assert.equal(put?.body, null, "sin cuerpo");
  assert.match(put?.key ?? "", /^[0-9a-f-]{36}$/);
  assert.equal(del?.method, "DELETE");
  assert.equal(del?.body, null);
  assert.notEqual(put?.key, del?.key);
});
