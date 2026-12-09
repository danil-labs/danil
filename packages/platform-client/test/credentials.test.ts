import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type CredentialFetch,
  type CredentialSource,
  credentialMachines,
  credentialSlot,
  credentialsListingOf,
  deleteCredential,
  credentialHint,
  sealRecipientsFor,
  isAgentCredential,
  listCredentials,
  putCredential,
  removeCredentialMachine,
  restoreCredentialMachine,
} from "../src/account-credentials.ts";

type Seen = { url: string; method?: string; headers?: Record<string, string>; body?: string };

function source(status: number, body: unknown, seen: Seen[] = []): CredentialSource {
  const fetch: CredentialFetch = async (url, init) => {
    seen.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
    return { status, ok: status >= 200 && status < 300, json: async () => body };
  };
  return { endpoint: "https://computers.example", getToken: async () => "jwt", fetch };
}

const CREDENTIAL = {
  id: "cred_1",
  workspace_id: "w1",
  kind: "api_key",
  provider: "opencode",
  slot: "agentes/opencode:cuenta-1",
  label: "Trabajo",
  hint: "cdef",
  delivery: "sealed",
  status: "active",
  config: { agent: "opencode", account: "cuenta-1" },
  version: 3,
  created_at: "2026-10-23T10:00:00Z",
  updated_at: "2026-10-23T10:00:00Z",
  machines: [
    { computer_id: "cmp_vm", name: "vm-alberto", state: "pending", version: 2, created_at: null, last_seen_at: null },
    { computer_id: "cmp_old", name: "vm-vieja", state: "removed", version: 1, created_at: null, last_seen_at: null },
    { computer_id: "cmp_mac", name: "Mac", state: "active", version: 3, created_at: null, last_seen_at: null },
    { name: "sin id" },
  ],
};

test("lista las credenciales del workspace con sus máquinas y para quién sellar, con el JWT", async () => {
  const seen: Seen[] = [];
  const answer = await listCredentials(
    source(200, { credentials: [CREDENTIAL, { id: "x" }], recipients: [{ computer_id: "cmp_mac", name: "Mac", public_key: "AAAA", online: true }, { computer_id: "cmp_vm", public_key: null }] }, seen),
    "w 1",
  );
  assert.equal(seen[0]!.url, "https://computers.example/v1/credentials/workspaces/w%201/accounts");
  assert.equal(seen[0]!.method, "GET");
  assert.equal(seen[0]!.headers?.authorization, "Bearer jwt");
  assert.equal(answer.kind, "ok");
  if (answer.kind !== "ok") return;
  assert.equal(answer.value.credentials.length, 1, "una fila sin kind ni slot no entra");
  assert.equal(answer.value.credentials[0]!.machines.length, 3);
  assert.deepEqual(answer.value.recipients, [
    { computer_id: "cmp_mac", name: "Mac", public_key: "AAAA", online: true, service_features: null },
    { computer_id: "cmp_vm", name: null, public_key: null, online: true, service_features: null },
  ]);
  assert.equal(answer.value.local_only, undefined, "el Worker no sabe de claves locales");
  assert.deepEqual(credentialMachines(answer.value.credentials[0]!).map((m) => m.computer_id), ["cmp_mac", "cmp_vm", "cmp_old"]);
});

test("la lista del motor trae además las claves que solo están en esta máquina", () => {
  const listing = credentialsListingOf({
    credentials: [],
    recipients: [],
    local_only: [
      { slot: "referencias/zotero-key", kind: "zotero", provider: "zotero", label: "Zotero", hint: "a1b2" },
      { slot: "agentes/opencode-zen:a", kind: "api_key", provider: "opencode", label: "A", hint: "9999", upload_error: "credentials.error.offline" },
      { kind: "x" },
    ],
  });
  assert.deepEqual(listing.local_only, [
    { slot: "referencias/zotero-key", kind: "zotero", provider: "zotero", label: "Zotero", hint: "a1b2" },
    { slot: "agentes/opencode-zen:a", kind: "api_key", provider: "opencode", label: "A", hint: "9999", upload_error: "credentials.error.offline" },
  ]);
  assert.throws(() => credentialsListingOf({ nope: true }));
});

test("conserva el código del Worker en 403, 404 y los demás errores", async () => {
  assert.deepEqual(await listCredentials(source(403, { error: { code: "license_required" } }), "w1"), { kind: "license", code: "license_required" });
  assert.deepEqual(await listCredentials(source(404, { error: { code: "not_found" } }), "w1"), { kind: "missing", code: "not_found" });
  assert.deepEqual(await listCredentials(source(404, null), "w1"), { kind: "missing" });
  assert.deepEqual(await listCredentials(source(401, null), "w1"), { kind: "unauthorized" });
  assert.deepEqual(await listCredentials(source(409, { error: { code: "version_conflict" } }), "w1"), { kind: "error", status: 409, code: "version_conflict" });
  assert.deepEqual(await listCredentials(source(200, { nope: 1 }), "w1"), { kind: "error", status: 200 });
  const offline: CredentialSource = { endpoint: "x.example", getToken: async () => "t", fetch: async () => Promise.reject(new Error("net")) };
  assert.deepEqual(await listCredentials(offline, "w1"), { kind: "error", status: null });
});

test("los slots son los de la bóveda y una cuenta de agente reconoce su clave", () => {
  assert.equal(credentialSlot.apiKey("opencode", "a"), "agentes/opencode:a");
  assert.equal(credentialSlot.goUsageKey("opencode", "a"), "agentes/opencode:go-usage:a");
  assert.equal(credentialSlot.mcpSecret("linear", "env", "LINEAR_API_KEY"), "mcp/linear/env/LINEAR_API_KEY");
  assert.equal(isAgentCredential({ kind: "api_key", config: { agent: "opencode", account: "a" } }, "opencode", "a"), true);
  assert.equal(isAgentCredential({ kind: "api_key", config: { agent: "opencode", account: "b" } }, "opencode", "a"), false);
});

test("las claves dan pista con 4 caracteres o más", () => {
  assert.equal(credentialHint("mcp_secret", "abcd"), "abcd");
  assert.equal(credentialHint("mcp_secret", "abc"), null);
});

test("las máquinas se ordenan por estado y las credenciales se sellan para todas las destinatarias", () => {
  const listing = credentialsListingOf({
    credentials: [{ ...CREDENTIAL, kind: "mcp_secret", slot: "mcp/linear/env/LINEAR_API_KEY", machines: [{ computer_id: "cmp_old", name: "vieja", state: "unsupported" }, { computer_id: "cmp_mac", name: "Mac", state: "active" }] }],
    recipients: [
      { computer_id: "cmp_mac", public_key: "AAAA", service_features: ["push_stream_v1"] },
      { computer_id: "cmp_old", public_key: "BBBB", service_features: ["push_stream_v1"] },
      { computer_id: "cmp_unknown", public_key: "CCCC" },
    ],
  });
  assert.deepEqual(credentialMachines(listing.credentials[0]!).map((m) => `${m.computer_id}:${m.state}`), ["cmp_mac:active", "cmp_old:unsupported"]);
  assert.equal(sealRecipientsFor("mcp_secret", listing.recipients).length, 3, "las credenciales se sellan para todas");
});
