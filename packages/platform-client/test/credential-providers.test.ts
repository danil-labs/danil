import assert from "node:assert/strict";
import { test } from "node:test";
import {
  authorizeUrlOf,
  completeCredentialProviderOAuth,
  connectCredentialProvider,
  credentialProvidersOf,
  deskProvidersTransport,
  disconnectCredentialProvider,
  listCredentialProviders,
  providerConnectionOf,
  type ProvidersTransport,
  webProvidersTransport,
} from "../src/credential-providers.ts";
import { edgeTransport } from "../src/edge.ts";

const fixed = (status: number, body: unknown, seen: { method: string; path: string; body?: unknown }[] = []): ProvidersTransport => ({
  async send(method, path, b) {
    seen.push({ method, path, body: b });
    return { status, body };
  },
});

test("la conexión se lee como objeto, cadena o nada", () => {
  assert.equal(providerConnectionOf(null).state, "not_connected");
  assert.equal(providerConnectionOf("active").state, "connected");
  assert.equal(providerConnectionOf("expired").state, "needs_reconnect");
  assert.equal(providerConnectionOf({ status: "reauthorize" }).state, "needs_reconnect");
  assert.equal(providerConnectionOf({ connected: false }).state, "not_connected");
  assert.deepEqual(providerConnectionOf({ status: "active", account: { name: "Acme Studio" }, email: "ana@acme.mx", connected_at: "2026-11-28" }), {
    state: "connected",
    account: "Acme Studio",
    email: "ana@acme.mx",
    connected_at: "2026-11-28",
  });
});

test("la lista de proveedores tolera campos que faltan y descarta lo que no tiene proveedor", () => {
  const list = credentialProvidersOf({
    items: [
      { provider: "cloudflare", enabled: true, kind: "oauth", modes: ["personal"], expiring_tokens: true, connection: null },
      { enabled: true },
      "x",
    ],
  });
  assert.equal(list.length, 1);
  assert.deepEqual(list[0], {
    provider: "cloudflare",
    enabled: true,
    kind: "oauth",
    modes: ["personal"],
    expiring_tokens: true,
    connection: { state: "not_connected", account: null, email: null, connected_at: null },
  });
  assert.deepEqual(credentialProvidersOf(null), []);
});

test("solo una página https sirve para autorizar", () => {
  assert.equal(authorizeUrlOf({ authorize_url: "https://dash.cloudflare.com/oauth2/auth?x=1" }), "https://dash.cloudflare.com/oauth2/auth?x=1");
  assert.equal(authorizeUrlOf({ url: "javascript:alert(1)" }), null);
  assert.equal(authorizeUrlOf({ url: "http://insecure.example" }), null);
  assert.equal(authorizeUrlOf(null), null);
});

test("las rutas son las genéricas de credentials", async () => {
  const seen: { method: string; path: string; body?: unknown }[] = [];
  await listCredentialProviders(fixed(200, { items: [] }, seen));
  await connectCredentialProvider(fixed(200, { authorize_url: "https://a.example" }, seen), "cloudflare");
  await disconnectCredentialProvider(fixed(204, null, seen), "cloudflare");
  assert.deepEqual(
    seen.map((s) => `${s.method} ${s.path}`),
    [
      "GET /v1/credentials/providers",
      "POST /v1/credentials/providers/cloudflare/connections",
      "DELETE /v1/credentials/providers/cloudflare/connections/me",
    ],
  );
});

test("una ruta que la ventana o el borde aún no sirven es `unavailable`, no un fallo", async () => {
  const desk = deskProvidersTransport(async () => {
    throw { code: "invalid_request" };
  });
  assert.deepEqual(await listCredentialProviders(desk), { kind: "unavailable", code: "route_unavailable" });
  assert.equal((await listCredentialProviders(fixed(501, null))).kind, "unavailable");
  assert.equal((await listCredentialProviders(fixed(404, null))).kind, "unavailable");
  assert.deepEqual(await listCredentialProviders(fixed(403, { code: "forbidden" })), { kind: "failed", status: 403, code: "forbidden" });
  assert.deepEqual(await connectCredentialProvider(fixed(200, {}), "cloudflare"), { kind: "failed", status: 200, code: "bad_response" });
});

test("connectCredentialProvider envía {} sin returnTo y { return_to } cuando se especifica", async () => {
  const seen: { method: string; path: string; body?: unknown }[] = [];
  await connectCredentialProvider(fixed(201, { authorize_url: "https://a.example" }, seen), "cloudflare");
  await connectCredentialProvider(fixed(201, { authorize_url: "https://a.example" }, seen), "cloudflare", "https://alfa.danil.ai/");
  assert.deepEqual(seen[0]?.body, {});
  assert.deepEqual(seen[1]?.body, { return_to: "https://alfa.danil.ai/" });
});

test("webProvidersTransport envía CSRF e Idempotency-Key distintos en POST y DELETE, y no en GET", async () => {
  const calls: { method: string; url: string; csrf: string | null; key: string | null; contentType: string | null; body: string | null }[] = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/identity/csrf")) return Response.json({ csrf_token: "csrf" });
    const headers = new Headers(init?.headers);
    calls.push({
      method: init?.method ?? "GET",
      url,
      csrf: headers.get("X-CSRF-Token"),
      key: headers.get("Idempotency-Key"),
      contentType: headers.get("Content-Type"),
      body: typeof init?.body === "string" ? init.body : null,
    });
    if (calls.length === 1) return Response.json({ items: [] }, { status: 200 });
    if (calls.length === 2) return Response.json({ authorize_url: "https://a.example" }, { status: 201 });
    return new Response(null, { status: 204 });
  }) as typeof fetch;

  const transport = webProvidersTransport(edgeTransport({ origin: "https://edge.test", timeoutMs: 5_000 }, mockFetch));
  assert.deepEqual(await listCredentialProviders(transport), { kind: "ok", value: [] });
  assert.deepEqual(await connectCredentialProvider(transport, "cloudflare", "https://alfa.danil.ai/"), { kind: "ok", value: "https://a.example" });
  assert.deepEqual(await disconnectCredentialProvider(transport, "cloudflare"), { kind: "ok", value: null });

  assert.equal(calls.length, 3);
  assert.equal(calls[0]?.method, "GET");
  assert.equal(calls[0]?.key, null);
  assert.equal(calls[1]?.method, "POST");
  assert.equal(calls[1]?.csrf, "csrf");
  assert.equal(calls[1]?.contentType, "application/json");
  assert.match(calls[1]?.key ?? "", /^[0-9a-f-]{36}$/);
  assert.equal(calls[1]?.body, JSON.stringify({ return_to: "https://alfa.danil.ai/" }));
  assert.equal(calls[2]?.method, "DELETE");
  assert.equal(calls[2]?.csrf, "csrf");
  assert.match(calls[2]?.key ?? "", /^[0-9a-f-]{36}$/);
  assert.notEqual(calls[1]?.key, calls[2]?.key);
});

test("deskProvidersTransport pasa idempotencyKey distinto en POST y DELETE, y undefined en GET", async () => {
  const seen: { method: string; path: string; body?: unknown; idempotencyKey?: string }[] = [];
  const desk = deskProvidersTransport(async (method, path, body, idempotencyKey) => {
    seen.push({ method, path, body, idempotencyKey });
    if (method === "GET") return { status: 200, body: { items: [] } };
    if (method === "POST") return { status: 201, body: { authorize_url: "https://a.example" } };
    return { status: 204, body: null };
  });

  await listCredentialProviders(desk);
  await connectCredentialProvider(desk, "cloudflare", "terminus://integrations/connected");
  await disconnectCredentialProvider(desk, "cloudflare");

  assert.equal(seen.length, 3);
  assert.equal(seen[0]?.idempotencyKey, undefined);
  assert.match(seen[1]?.idempotencyKey ?? "", /^[0-9a-f-]{36}$/);
  assert.deepEqual(seen[1]?.body, { return_to: "terminus://integrations/connected" });
  assert.match(seen[2]?.idempotencyKey ?? "", /^[0-9a-f-]{36}$/);
  assert.notEqual(seen[1]?.idempotencyKey, seen[2]?.idempotencyKey);
});

test("completeCredentialProviderOAuth envía POST /v1/credentials/oauth/complete y lee outcome", async () => {
  const seen: { method: string; path: string; body?: unknown }[] = [];
  const ok = await completeCredentialProviderOAuth(
    fixed(200, { outcome: "connected", redirect: "https://alfa.danil.ai/oauth/return?result=connected" }, seen),
    { state: "01K8ZQ6Y3J4N5P7R9T2V4W6X8Z", connect_code: "cc_123" },
  );
  assert.deepEqual(ok, {
    kind: "ok",
    value: { outcome: "connected", redirect: "https://alfa.danil.ai/oauth/return?result=connected" },
  });
  assert.deepEqual(seen[0], {
    method: "POST",
    path: "/v1/credentials/oauth/complete",
    body: { state: "01K8ZQ6Y3J4N5P7R9T2V4W6X8Z", connect_code: "cc_123" },
  });
  assert.deepEqual(
    await completeCredentialProviderOAuth(fixed(200, {}), { state: "s", connect_code: "c" }),
    { kind: "failed", status: 200, code: "bad_response" },
  );
});
