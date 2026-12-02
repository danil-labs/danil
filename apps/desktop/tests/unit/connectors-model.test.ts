import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVE_CONNECTORS,
  CLOUDFLARE_TOKEN,
  CONNECTORS,
  PIPES_CONNECTORS,
  cloudflareAccountLabel,
  cloudflareAccountOptions,
  cloudflareStatus,
  connectedMenuConnectors,
  hasZoteroCredential,
  isActiveConnectorId,
  isCloudflareEngineCacheStale,
  isCloudflareToken,
  isComingSoonConnector,
  isConnectorId,
  isValidCloudflareAccountId,
  pinnedCloudflareAccountLabel,
  providerStatus,
} from "../../../../packages/features/settings/src/model/connectors.ts";
import type { CredentialProvider } from "../../../../packages/platform-client/src/credential-providers.ts";

const cf = (connection: CredentialProvider["connection"], enabled = true): CredentialProvider => ({
  provider: "cloudflare",
  enabled,
  kind: "oauth",
  modes: ["personal"],
  expiring_tokens: true,
  connection,
});
const none = { state: "not_connected", account: null, email: null, connected_at: null } as const;

test("the catalog holds Batch 1 WorkOS Pipes connectors plus Google Drive, with Cloudflare and GitHub active", () => {
  assert.deepEqual([...PIPES_CONNECTORS], ["cloudflare", "github", "linear", "jira", "confluence", "notion"]);
  assert.deepEqual([...CONNECTORS], ["cloudflare", "github", "linear", "jira", "confluence", "notion", "drive"]);
  assert.deepEqual([...ACTIVE_CONNECTORS], ["cloudflare", "github"]);
  assert.equal(isConnectorId("linear"), true);
  assert.equal(isConnectorId("slack"), false);
  assert.equal(isActiveConnectorId("cloudflare"), true);
  assert.equal(isActiveConnectorId("github"), true);
  assert.equal(isActiveConnectorId("linear"), false);
  assert.equal(isActiveConnectorId("drive"), false);
  assert.equal(isComingSoonConnector("cloudflare"), false);
  assert.equal(isComingSoonConnector("github"), false);
  for (const id of ["linear", "jira", "confluence", "notion", "drive"] as const) {
    assert.equal(isComingSoonConnector(id), true);
  }
});

test("providerStatus resolves OAuth state cleanly for Batch 1 providers", () => {
  assert.deepEqual(providerStatus(null, "linear"), { kind: "loading" });
  assert.deepEqual(providerStatus({ kind: "unavailable", code: "route_unavailable" }, "linear"), { kind: "unavailable", code: "route_unavailable" });
  assert.deepEqual(providerStatus({ kind: "ok", value: [] }, "linear"), { kind: "not_offered" });
  assert.deepEqual(
    providerStatus({
      kind: "ok",
      value: [{ provider: "linear", enabled: true, kind: "oauth", modes: ["personal"], expiring_tokens: true, connection: { state: "connected", account: "Ana", email: "ana@acme.mx", connected_at: "2026-12-02" } }],
    }, "linear"),
    { kind: "connected", account: "Ana", email: "ana@acme.mx", since: "2026-12-02" },
  );
  assert.equal(
    providerStatus({
      kind: "ok",
      value: [{ provider: "notion", enabled: true, kind: "oauth", modes: ["personal"], expiring_tokens: false, connection: { ...none, state: "needs_reconnect" } }],
    }, "notion").kind,
    "needs_reconnect",
  );
});

test("the Cloudflare token is the sealed api_key in its own slot", () => {
  assert.deepEqual(CLOUDFLARE_TOKEN, { kind: "api_key", provider: "cloudflare", slot: "proveedores/cloudflare-token" });
  assert.ok(isCloudflareToken({ kind: "api_key", provider: "cloudflare", slot: "proveedores/cloudflare-token" }));
  assert.ok(!isCloudflareToken({ kind: "api_key", provider: "openai", slot: "proveedores/openai" }));
});

test("Cloudflare status: OAuth wins, the token counts when routes are not served yet", () => {
  const token = { label: "Cloudflare API token", created_at: "2026-11-30" };
  assert.deepEqual(cloudflareStatus(null, null), { kind: "loading" });
  assert.deepEqual(cloudflareStatus({ kind: "unavailable", code: "route_unavailable" }, null), { kind: "unavailable", code: "route_unavailable" });
  assert.equal(cloudflareStatus({ kind: "unavailable", code: "route_unavailable" }, token).kind, "connected");
  assert.deepEqual(cloudflareStatus({ kind: "ok", value: [] }, null), { kind: "not_offered" });
  assert.deepEqual(cloudflareStatus({ kind: "ok", value: [cf(none, false)] }, null), { kind: "not_offered" });
  assert.deepEqual(cloudflareStatus({ kind: "ok", value: [cf(none)] }, null), { kind: "not_connected" });
  assert.deepEqual(cloudflareStatus({ kind: "ok", value: [cf(none)] }, token), {
    kind: "connected",
    via: "token",
    account: "Cloudflare API token",
    email: null,
    since: "2026-11-30",
  });
  const oauth = cloudflareStatus({ kind: "ok", value: [cf({ state: "connected", account: "Acme", email: "a@acme.mx", connected_at: "2026-11-28" })] }, token);
  assert.deepEqual(oauth, { kind: "connected", via: "oauth", account: "Acme", email: "a@acme.mx", since: "2026-11-28" });
  assert.equal(cloudflareStatus({ kind: "ok", value: [cf({ ...none, state: "needs_reconnect" })] }, null).kind, "needs_reconnect");
  assert.deepEqual(cloudflareStatus({ kind: "failed", status: 500, code: "x" }, null), { kind: "failed", code: "x" });
});

test("Zotero stays in Git control only for whoever already saved its key", () => {
  assert.equal(hasZoteroCredential(null), false);
  assert.equal(hasZoteroCredential({ credentials: [] }), false);
  assert.equal(hasZoteroCredential({ credentials: [{ kind: "zotero", provider: "zotero", slot: "referencias/zotero" }] }), true);
  assert.equal(hasZoteroCredential({ credentials: [], local_only: [{ kind: "zotero" }] }), true);
});

test("isValidCloudflareAccountId validates trimmed non-empty Cloudflare account IDs", () => {
  assert.equal(isValidCloudflareAccountId("e1f9a060a59fa8a648440321571892de"), true);
  assert.equal(isValidCloudflareAccountId("  acc_123-abc  "), true);
  assert.equal(isValidCloudflareAccountId(""), false);
  assert.equal(isValidCloudflareAccountId("bad account"), false);
  assert.equal(isValidCloudflareAccountId("../etc"), false);
});

test("connectedMenuConnectors lists connected and needs_reconnect active OAuth or token connectors", () => {
  assert.deepEqual(connectedMenuConnectors(null, null), []);
  const tokenOnly = connectedMenuConnectors(null, { label: "CF token", created_at: "2026-12-01" });
  assert.deepEqual(tokenOnly, [{ id: "cloudflare", state: "connected", detail: "CF token" }]);

  const mixed = connectedMenuConnectors(
    {
      kind: "ok",
      value: [
        cf({ state: "connected", account: "Mi Cuenta", email: "yo@danil.ai", connected_at: "2026-12-02" }),
        {
          provider: "github",
          enabled: true,
          kind: "oauth",
          modes: ["personal"],
          expiring_tokens: false,
          connection: { state: "needs_reconnect", account: "octocat", email: null, connected_at: "2026-12-01" },
        },
        {
          provider: "notion",
          enabled: true,
          kind: "oauth",
          modes: ["personal"],
          expiring_tokens: false,
          connection: { state: "connected", account: "Workspace", email: null, connected_at: "2026-12-01" },
        },
      ],
    },
    null,
  );
  assert.deepEqual(mixed, [
    { id: "cloudflare", state: "connected", detail: "Mi Cuenta · yo@danil.ai" },
    { id: "github", state: "needs_reconnect", detail: "octocat" },
  ]);
});

test("Cloudflare account labels never expose raw Account IDs", () => {
  const accounts = [
    { id: "98c2eafacd01cc3bbe33ed31b03e96a9", name: "  Mauricio@danil.ai's Account  " },
    { id: "e1f9a060a59fa8a648440321571892de", name: "" },
    { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", name: "Danil" },
    { id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", name: "Danil" },
  ];

  assert.equal(cloudflareAccountLabel(accounts[0], "Cuenta configurada"), "Mauricio@danil.ai's Account");
  assert.equal(cloudflareAccountLabel({ id: "e1f9a060a59fa8a648440321571892de", name: null }, "Cuenta configurada"), "Cuenta configurada");
  assert.equal(cloudflareAccountLabel(null, "Cuenta configurada"), "Cuenta configurada");

  assert.equal(pinnedCloudflareAccountLabel(null, accounts, "Cuenta configurada"), null);
  assert.equal(pinnedCloudflareAccountLabel("   ", accounts, "Cuenta configurada"), null);
  assert.equal(
    pinnedCloudflareAccountLabel("98c2eafacd01cc3bbe33ed31b03e96a9", accounts, "Cuenta configurada"),
    "Mauricio@danil.ai's Account",
  );
  assert.equal(
    pinnedCloudflareAccountLabel("missing-id-123456", accounts, "Cuenta configurada"),
    "Cuenta configurada",
  );
  assert.equal(
    pinnedCloudflareAccountLabel("e1f9a060a59fa8a648440321571892de", accounts, "Cuenta configurada"),
    "Cuenta configurada",
  );

  assert.deepEqual(cloudflareAccountOptions(accounts, "Cuenta configurada"), [
    { id: "98c2eafacd01cc3bbe33ed31b03e96a9", label: "Mauricio@danil.ai's Account" },
    { id: "e1f9a060a59fa8a648440321571892de", label: "Cuenta configurada" },
    { id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", label: "Danil · 1" },
    { id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", label: "Danil · 2" },
  ]);
});

test("isCloudflareEngineCacheStale detects outdated engine Pipes cache after OAuth reconnect", () => {
  const newerIso = "2026-12-02T21:10:00.000Z";
  const olderMs = Date.parse("2026-12-02T20:00:00.000Z");
  const sameMs = Date.parse(newerIso);

  assert.equal(isCloudflareEngineCacheStale(null, { connected: true, source: "pipes", connected_at: olderMs }), false);
  assert.equal(isCloudflareEngineCacheStale("not-a-date", { connected: true, source: "pipes", connected_at: olderMs }), false);
  assert.equal(isCloudflareEngineCacheStale(newerIso, null), false);
  assert.equal(isCloudflareEngineCacheStale(newerIso, { connected: false, source: null }), true);
  assert.equal(isCloudflareEngineCacheStale(newerIso, { connected: true, source: "api_key", connected_at: olderMs }), false);
  assert.equal(isCloudflareEngineCacheStale(newerIso, { connected: true, source: "pipes" }), false);
  assert.equal(isCloudflareEngineCacheStale(newerIso, { connected: true, source: "pipes", connected_at: sameMs }), false);
  assert.equal(isCloudflareEngineCacheStale(newerIso, { connected: true, source: "pipes", connected_at: olderMs }), true);
});
