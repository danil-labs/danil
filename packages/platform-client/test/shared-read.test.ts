import assert from "node:assert/strict";
import { test } from "node:test";
import { sharedRead, sharedReads } from "../src/shared-read.ts";
import { afterEach } from "node:test";
import { platformFetch, setEdgeContext } from "../src/client.ts";
import { deleteCredential, putCredential, removeCredentialMachine, restoreCredentialMachine } from "../src/account-credentials.ts";
import { edgeTransport, type EdgeTransport } from "../src/edge.ts";
import { edgeUntil, type EdgeReply } from "../src/client.ts";
import { webCredentialSource } from "../src/credentials.ts";
import { disconnectGithub, githubAuthorize } from "../src/github.ts";

{
{
const counter = () => {
  let calls = 0;
  return { read: async () => ++calls, calls: () => calls };
};

test("fresh relee siempre e invalidate olvida lo guardado y lo que está en curso", async () => {
  const c = counter();
  const r = sharedRead(c.read);
  assert.equal(await r.read(), 1);
  assert.equal(await r.read({ fresh: true }), 2);
  const pending = r.read({ fresh: true });
  r.invalidate();
  assert.equal(await r.read(), 4);
  assert.equal(await pending, 3);
  assert.equal(await r.read(), 4, "la lectura anterior a la invalidación no se guarda");
});

test("el aborto de uno corta su espera, no la lectura de los demás", async () => {
  let release!: (n: number) => void;
  const r = sharedRead(() => new Promise<number>((ok) => { release = ok; }));
  const stop = new AbortController();
  const mine = r.read({ signal: stop.signal });
  const other = r.read();
  stop.abort(new Error("cerrada"));
  await assert.rejects(mine, /cerrada/);
  release(7);
  assert.equal(await other, 7);
});

test("por clave: cada contexto su lectura; invalidate sin clave las olvida todas", async () => {
  const seen: string[] = [];
  const r = sharedReads(async (key) => { seen.push(key); return key; });
  await Promise.all([r.read("a"), r.read("a"), r.read("b")]);
  assert.deepEqual(seen, ["a", "b"]);
  r.invalidate();
  await r.read("a");
  assert.deepEqual(seen, ["a", "b", "a"]);
});
}

// Merged from edge-context.test.ts
{
const EDGE = "https://edge.test";
const real = globalThis.fetch;
/** Lo que llega a la red: el `X-Danil-Session` de cada llamada. */
function captured() {
  const seen: (string | null)[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(new Headers(init?.headers).get("X-Danil-Session"));
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  return seen;
}
afterEach(() => { globalThis.fetch = real; setEdgeContext(null); });

test("una ruta con organización sin contexto propio lleva el del grupo activo", async () => {
  const seen = captured();
  setEdgeContext(EDGE, () => "ctx_danil");
  await platformFetch(`${EDGE}/v1/workspaces/w1/logo`, { method: "PUT", body: "x" });
  await platformFetch(`${EDGE}/v1/workspaces/w1/background`, { method: "DELETE" });
  await platformFetch(`${EDGE}/v1/workspaces/preferences`);
  assert.deepEqual(seen, ["ctx_danil", "ctx_danil", "ctx_danil"]);
});

test("ctx=none, otro origen o sin ventana: sin encabezado", async () => {
  const seen = captured();
  await platformFetch(`${EDGE}/v1/machines`);
  setEdgeContext(EDGE, () => "ctx_danil");
  await platformFetch(`${EDGE}/v1/workspaces`);
  await platformFetch(`${EDGE}/v1/identity/sessions/catalog`);
  await platformFetch(`${EDGE}/v1/identity/organizations/select`, { method: "POST" });
  await platformFetch("https://updates.test/v1/latest.json");
  assert.deepEqual(seen, [null, null, null, null, null]);
});
}
}

// Merged from idempotency.test.ts
{
const ORIGIN = "https://edge.test";
const CREDENTIAL = { credential_id: "cred_1", kind: "api_key", provider: "openai", slot: "openai", label: null, hint: null, config: {}, machines: [] };
const PUT = { kind: "api_key" as const, provider: "openai", slot: "openai", label: null, hint: null, config: {}, copies: [{ computer_id: "cmp_1", sealed: "c2VhbGVk" }] };

type Write = { method: string; url: string; authorization: string | null; csrf: string | null; key: string | null };

/** El borde de la web sobre un `fetch` de mentira: la `Idempotency-Key` de cada escritura (sin la del CSRF). */
function web(statuses: number[] = [200]) {
  const keys: (string | null)[] = [];
  const writes: Write[] = [];
  let n = 0;
  const request = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/v1/identity/csrf")) return Response.json({ csrf_token: "csrf" });
    const headers = new Headers(init?.headers);
    keys.push(headers.get("Idempotency-Key"));
    writes.push({ method: init?.method ?? "GET", url: String(input), authorization: headers.get("authorization"), csrf: headers.get("X-CSRF-Token"), key: headers.get("Idempotency-Key") });
    const status = statuses[Math.min(n++, statuses.length - 1)]!;
    return Response.json({ credential: CREDENTIAL }, { status });
  }) as typeof fetch;
  return { keys, writes, transport: edgeTransport({ origin: ORIGIN, timeoutMs: 5_000 }, request) };
}

/** Un transporte que reintenta la misma escritura tras un 503, con el mismo `init`. */
const retrying = (inner: EdgeTransport): EdgeTransport => ({
  call: inner.call,
  async mutation(path, init) {
    try { return await inner.mutation(path, init); } catch { return inner.mutation(path, init); }
  },
});

test("las escrituras web (POST y DELETE) van solo con la cookie: sin Authorization, con CSRF e Idempotency-Key", async () => {
  const { writes, transport } = web();
  const source = webCredentialSource(ORIGIN, transport);
  await deleteCredential(source, "w1", "cred_1");
  await restoreCredentialMachine(source, "w1", "cred_1", "cmp_1");
  await githubAuthorize(source, "https://app.danil.ai/terminus/");
  await disconnectGithub(source);
  assert.deepEqual(writes.map(w => [w.method, w.url.slice(ORIGIN.length)]), [
    ["DELETE", "/v1/credentials/workspaces/w1/accounts/cred_1"],
    ["POST", "/v1/credentials/workspaces/w1/accounts/cred_1/machines/cmp_1/restore"],
    ["POST", "/v1/credentials/github/authorize"],
    ["DELETE", "/v1/credentials/github"],
  ]);
  for (const w of writes) {
    assert.equal(w.authorization, null, `${w.method} ${w.url} no lleva Authorization`);
    assert.equal(w.csrf, "csrf", `${w.method} ${w.url} lleva X-CSRF-Token`);
    assert.match(w.key ?? "", /^[0-9a-f-]{36}$/, `${w.method} ${w.url} lleva Idempotency-Key`);
  }
});

test("dos reintentos del llamador con la misma key mandan la misma llave", async () => {
  const { keys, transport } = web([503]);
  const source = webCredentialSource(ORIGIN, transport);
  for (const write of [
    (key: string) => putCredential(source, "w1", PUT, key),
    (key: string) => deleteCredential(source, "w1", "cred_1", key),
    (key: string) => removeCredentialMachine(source, "w1", "cred_1", "cmp_1", key),
    (key: string) => restoreCredentialMachine(source, "w1", "cred_1", "cmp_1", key),
  ]) {
    keys.length = 0;
    assert.equal((await write("op-1")).kind, "error");
    assert.equal((await write("op-1")).kind, "error");
    assert.deepEqual(keys, ["op-1", "op-1"]);
  }
});

}
