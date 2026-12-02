import assert from "node:assert/strict";
import { test } from "node:test";
import {
  authorizeUrlOf,
  connectCredentialProvider,
  credentialProvidersOf,
  deskProvidersTransport,
  disconnectCredentialProvider,
  listCredentialProviders,
  providerConnectionOf,
  type ProvidersTransport,
} from "../src/credential-providers.ts";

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
