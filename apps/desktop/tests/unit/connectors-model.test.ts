import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVE_CONNECTORS,
  CONNECTORS,
  PIPES_CONNECTORS,
  connectedMenuConnectors,
  hasZoteroCredential,
  isActiveConnectorId,
  isComingSoonConnector,
  isConnectorId,
  providerStatus,
} from "../../../../packages/features/settings/src/model/connectors.ts";

const none = { state: "not_connected", account: null, email: null, connected_at: null } as const;

test("the catalog holds Batch 1 WorkOS Pipes connectors (without Cloudflare, now a first-party plugin) plus Google Drive", () => {
  assert.deepEqual([...PIPES_CONNECTORS], ["github", "linear", "jira", "confluence", "notion"]);
  assert.deepEqual([...CONNECTORS], ["github", "linear", "jira", "confluence", "notion", "drive"]);
  assert.deepEqual([...ACTIVE_CONNECTORS], ["github"]);
  assert.equal(isConnectorId("cloudflare"), false);
  assert.equal(isConnectorId("linear"), true);
  assert.equal(isConnectorId("slack"), false);
  assert.equal(isActiveConnectorId("cloudflare"), false);
  assert.equal(isActiveConnectorId("github"), true);
  assert.equal(isActiveConnectorId("linear"), false);
  assert.equal(isActiveConnectorId("drive"), false);
  assert.equal(isComingSoonConnector("github"), false);
  for (const id of ["linear", "jira", "confluence", "notion", "drive"] as const) {
    assert.equal(isComingSoonConnector(id), true);
  }
});

test("providerStatus resolves OAuth state cleanly for Batch 1 providers", () => {
  assert.deepEqual(providerStatus(null, "linear"), { kind: "loading" });
  assert.deepEqual(providerStatus({ kind: "unavailable", code: "route_unavailable" }, "linear"), {
    kind: "unavailable",
    code: "route_unavailable",
  });
  assert.deepEqual(providerStatus({ kind: "ok", value: [] }, "linear"), { kind: "not_offered" });
  assert.deepEqual(
    providerStatus(
      {
        kind: "ok",
        value: [
          {
            provider: "linear",
            enabled: true,
            kind: "oauth",
            modes: ["personal"],
            expiring_tokens: true,
            connection: { state: "connected", account: "Ana", email: "ana@acme.example", connected_at: "2026-12-02" },
          },
        ],
      },
      "linear",
    ),
    { kind: "connected", account: "Ana", email: "ana@acme.example", since: "2026-12-02" },
  );
  assert.equal(
    providerStatus(
      {
        kind: "ok",
        value: [
          {
            provider: "notion",
            enabled: true,
            kind: "oauth",
            modes: ["personal"],
            expiring_tokens: false,
            connection: { ...none, state: "needs_reconnect" },
          },
        ],
      },
      "notion",
    ).kind,
    "needs_reconnect",
  );
});

test("connectedMenuConnectors returns only active connected or needs_reconnect connectors", () => {
  assert.deepEqual(connectedMenuConnectors(null), []);
  assert.deepEqual(
    connectedMenuConnectors({
      kind: "ok",
      value: [
        {
          provider: "github",
          enabled: true,
          kind: "oauth",
          modes: ["personal"],
          expiring_tokens: false,
          connection: { state: "connected", account: "acme-dev", email: null, connected_at: "2026-12-02" },
        },
        {
          provider: "linear",
          enabled: true,
          kind: "oauth",
          modes: ["personal"],
          expiring_tokens: true,
          connection: { state: "connected", account: "Ana", email: "ana@acme.example", connected_at: "2026-12-02" },
        },
      ],
    }),
    [{ id: "github", state: "connected", detail: "acme-dev" }],
  );
});

test("Zotero only surfaces in Settings when the account already holds a credential for it", () => {
  assert.equal(hasZoteroCredential(null), false);
  assert.equal(hasZoteroCredential({ credentials: [] }), false);
  assert.equal(
    hasZoteroCredential({ credentials: [{ kind: "zotero", provider: "zotero", slot: "zotero" }] }),
    true,
  );
  assert.equal(hasZoteroCredential({ credentials: [], local_only: [{ kind: "zotero" }] }), true);
});
