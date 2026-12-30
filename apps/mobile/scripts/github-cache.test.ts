import assert from "node:assert/strict";
import test from "node:test";
import {
  clearMobileGithubCache,
  deleteMobileGithubCache,
  deleteMobileGithubCacheForOrg,
  mobileGithubCacheKey,
  readMobileGithubCache,
  writeMobileGithubCache,
} from "../src/lib/githubCache.ts";
import { edgeControlPlane } from "../src/lib/edge.ts";
import { catalogPage } from "../src/lib/edge-workspaces.ts";
import {
  disconnectGithub,
  GITHUB_TOKEN_QUOTA_REACHED,
  githubAuthorize,
  githubStatus,
  type GithubStatus,
} from "../../../packages/platform-client/src/github.ts";
import {
  githubAuthorizedOrganizations,
  githubPermissionsUrl,
  githubWorkspaceBody,
  githubWorkspaceChoice,
  listGithubAccounts,
} from "../../../packages/platform-client/src/github-accounts.ts";

const STATUS_A: GithubStatus = {
  connected: true,
  status: "active",
  login: "corp-dev",
  avatar: null,
  avatar_data: null,
  version: 1,
  organization_id: "org_a",
  scope: "organization",
  github_user_connections: { active: 8, limit: 10, warning: true },
};

const STATUS_B: GithubStatus = {
  connected: false,
  status: null,
  login: null,
  avatar: null,
  avatar_data: null,
  version: null,
  organization_id: "org_b",
  scope: "organization",
};

const STATUS_C: GithubStatus = {
  connected: true,
  status: "active",
  login: "personal-dev",
  avatar: null,
  avatar_data: null,
  version: 2,
  organization_id: "org_c",
  scope: "organization",
};

test("mobile githubCache indexes strictly by (personId, orgId, workspace) and isolates persons and orgs", () => {
  clearMobileGithubCache();
  assert.equal(mobileGithubCacheKey("", "org_a", "ws_1"), null);
  assert.equal(mobileGithubCacheKey("user_a", "", "ws_1"), null);
  assert.equal(mobileGithubCacheKey("user_a", "org_a", ""), null);
  assert.equal(writeMobileGithubCache("", "org_a", "ws_1", { status: STATUS_A }), null);
  assert.equal(writeMobileGithubCache("user_a", "", "ws_1", { status: STATUS_A }), null);

  writeMobileGithubCache("user_a", "org_a", "ws_1", { status: STATUS_A, updatedAt: 100 });
  writeMobileGithubCache("user_a", "org_a", "ws_2", { status: STATUS_A, updatedAt: 101 });
  writeMobileGithubCache("user_a", "org_b", "ws_1", { status: STATUS_B, updatedAt: 200 });
  writeMobileGithubCache("user_a", "org_c", "ws_3", { status: STATUS_C, updatedAt: 300 });
  writeMobileGithubCache("user_b", "org_a", "ws_1", {
    status: { ...STATUS_A, login: "other-person-dev" },
    updatedAt: 400,
  });

  assert.equal(readMobileGithubCache("user_a", "org_a", "ws_1")?.status.login, "corp-dev");
  assert.equal(readMobileGithubCache("user_a", "org_a", "ws_1")?.status.github_user_connections?.warning, true);
  assert.equal(readMobileGithubCache("user_a", "org_b", "ws_1")?.status.connected, false);
  assert.equal(readMobileGithubCache("user_a", "org_c", "ws_3")?.status.login, "personal-dev");
  assert.equal(readMobileGithubCache("user_b", "org_a", "ws_1")?.status.login, "other-person-dev");

  // Cross-org mismatch is rejected on write.
  assert.equal(writeMobileGithubCache("user_a", "org_b", "ws_1", { status: STATUS_A }), null);
  assert.equal(readMobileGithubCache("user_a", "org_b", "ws_1")?.status.connected, false);

  // Disconnecting or 401 on (user_a, org_a) clears all workspaces of (user_a, org_a) without touching user_b or org_b/org_c.
  deleteMobileGithubCacheForOrg("user_a", "org_a");
  assert.equal(readMobileGithubCache("user_a", "org_a", "ws_1"), null);
  assert.equal(readMobileGithubCache("user_a", "org_a", "ws_2"), null);
  assert.equal(readMobileGithubCache("user_a", "org_b", "ws_1")?.status.connected, false);
  assert.equal(readMobileGithubCache("user_a", "org_c", "ws_3")?.status.login, "personal-dev");
  assert.equal(readMobileGithubCache("user_b", "org_a", "ws_1")?.status.login, "other-person-dev");

  deleteMobileGithubCache("user_a", "org_b", "ws_1");
  assert.equal(readMobileGithubCache("user_a", "org_b", "ws_1"), null);
  assert.equal(readMobileGithubCache("user_a", "org_c", "ws_3")?.status.login, "personal-dev");
  clearMobileGithubCache();
});

test("catalogPage preserves workspace organization_id and edgeControlPlane.githubSource scopes requests per org", async () => {
  const page = catalogPage({
    items: [
      { id: "10", org: "org_a", name: "Workspace A", engine_workspace_id: "ws_a" },
      { id: "11", org: "org_b", name: "Workspace B", engine_workspace_id: "ws_b" },
    ],
  });
  assert.deepEqual(
    page.rows.map((r) => [r.id, r.organization_id]),
    [
      ["ws_a", "org_a"],
      ["ws_b", "org_b"],
    ],
  );

  const seen: Array<{ url: string; method: string; session: string | null }> = [];
  const plane = edgeControlPlane(
    { origin: "https://edge.example", timeoutMs: 5_000 },
    {
      context: () => "ctx_a",
      organization: () => "org_a",
      fetch: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const headers = new Headers(init?.headers);
        const session = headers.get("X-Danil-Session");
        seen.push({ url, method, session });
        if (url.endsWith("/v1/identity/sessions")) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  session_id: "fam_1",
                  contexts: [
                    { context_id: "ctx_a", org: "org_a" },
                    { context_id: "ctx_b", org: "org_b" },
                  ],
                },
              ],
              default_context: "ctx_a",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/v1/identity/csrf")) {
          return new Response(JSON.stringify({ csrf_token: "csrf_1" }), { status: 200 });
        }
        const appliedOrg = session === "ctx_b" ? "org_b" : "org_a";
        if (url.endsWith("/v1/credentials/github/authorize") && session === "ctx_b") {
          return new Response(
            JSON.stringify({
              type: "urn:danil:problem:github_token_quota_reached",
              status: 409,
              code: GITHUB_TOKEN_QUOTA_REACHED,
            }),
            {
              status: 409,
              headers: {
                "Content-Type": "application/problem+json",
                "X-Danil-Session-Applied": session ?? "",
                "X-Danil-Session-Applied-Org": appliedOrg,
              },
            },
          );
        }
        return new Response(JSON.stringify(session === "ctx_b" ? STATUS_B : STATUS_A), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "X-Danil-Session-Applied": session ?? "",
            "X-Danil-Session-Applied-Org": appliedOrg,
          },
        });
      },
    },
  );

  await plane.sessions();
  const resA = await githubStatus(plane.githubSource("org_a"));
  assert.equal(resA.kind, "ok");
  if (resA.kind === "ok") {
    assert.equal(resA.value.login, "corp-dev");
    assert.equal(resA.value.organization_id, "org_a");
  }

  const resB = await githubStatus(plane.githubSource("org_b"));
  assert.equal(resB.kind, "ok");
  if (resB.kind === "ok") {
    assert.equal(resB.value.connected, false);
    assert.equal(resB.value.organization_id, "org_b");
  }

  const quota = await githubAuthorize(plane.githubSource("org_b"));
  assert.deepEqual(quota, { kind: "failed", status: 409, code: "github_token_quota_reached" });

  const githubCalls = seen.filter((c) => c.url.includes("/v1/credentials/github"));
  assert.deepEqual(
    githubCalls.map((c) => [c.method, c.session]),
    [
      ["GET", "ctx_a"],
      ["GET", "ctx_b"],
      ["POST", "ctx_b"],
    ],
  );
});

test("B-1: githubSource fails closed with 0 fetch calls when targetOrg has no context in contextByOrg", async () => {
  let fetchCount = 0;
  const plane = edgeControlPlane(
    { origin: "https://edge.example", timeoutMs: 5_000 },
    {
      context: () => "ctx_a",
      organization: () => "org_a",
      fetch: async () => {
        fetchCount += 1;
        return new Response(JSON.stringify(STATUS_A), { status: 200 });
      },
    },
  );

  const missingSource = plane.githubSource("org_unlisted");
  const statusRes = await githubStatus(missingSource);
  assert.deepEqual(statusRes, { kind: "failed", status: 403, code: "organization_context_unavailable" });

  const disconnectRes = await disconnectGithub(missingSource);
  assert.deepEqual(disconnectRes, { kind: "failed", status: 403, code: "organization_context_unavailable" });

  assert.equal(fetchCount, 0, "must never issue any fetch or fall back to active org context");
});

test("pool: the cache keeps accounts and binding per (person, org, workspace) and drops them with the org", () => {
  const A = `crd_${"a".repeat(26)}`;
  const accounts = {
    accounts: [{
      credential_id: A, login: "corp-dev", github_user_id: 1, avatar: null, avatar_data_url: null, status: "active",
      is_default: true, app_kind: "oauth_app" as const, version: 1, created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
    }],
    github_user_connections: null,
  };
  const binding = { mode: "none" as const, credential_id: null, effective: null };
  writeMobileGithubCache("user_a", "org_a", "ws_1", { status: STATUS_A, accounts, binding });
  const hit = readMobileGithubCache("user_a", "org_a", "ws_1");
  assert.equal(hit?.accounts?.accounts[0]?.app_kind, "oauth_app");
  assert.deepEqual(hit?.binding, binding);
  assert.equal(readMobileGithubCache("user_a", "org_b", "ws_1"), null, "never crosses organizations");
  deleteMobileGithubCacheForOrg("user_a", "org_a");
  assert.equal(readMobileGithubCache("user_a", "org_a", "ws_1"), null);
  clearMobileGithubCache();
});

test("pool: binding choices map to the contract body", () => {
  assert.deepEqual(githubWorkspaceBody("none"), { mode: "none" });
  assert.deepEqual(githubWorkspaceBody(`crd_${"a".repeat(26)}`), { mode: "account", credential_id: `crd_${"a".repeat(26)}` });
  assert.equal(githubWorkspaceChoice({ mode: "account", credential_id: `crd_${"a".repeat(26)}`, effective: null }), `crd_${"a".repeat(26)}`);
});

test("organizations: coming back re-reads the accounts, and the cache keeps the approval page and 24 organizations", async () => {
  clearMobileGithubCache();
  const permissions_url = "https://github.com/settings/connections/applications/test-client";
  let organizations = Array.from({ length: 23 }, (_, i) => `test-org-${i + 1}`);
  const source = {
    endpoint: "https://edge.example",
    getToken: async () => "jwt",
    fetch: async () => ({
      status: 200, ok: true,
      json: async () => ({ accounts: [{ credential_id: `crd_${"a".repeat(26)}`, login: "corp-dev", status: "active", is_default: true, app_kind: "oauth_app", permissions_url, organizations }] }),
    }),
  };
  const visit = async () => {
    const answer = await listGithubAccounts(source);
    assert.equal(answer.kind, "ok");
    if (answer.kind === "ok") writeMobileGithubCache("user_a", "org_a", "ws_1", { status: STATUS_A, accounts: answer.value });
    return readMobileGithubCache("user_a", "org_a", "ws_1")?.accounts?.accounts ?? [];
  };
  const before = await visit();
  assert.equal(githubPermissionsUrl(before), permissions_url);
  assert.equal(githubAuthorizedOrganizations(before[0]!)?.length, 23);
  organizations = [...organizations, "test-org-new"];
  assert.equal(githubAuthorizedOrganizations((await visit())[0]!)?.at(-1), "test-org-new");
  clearMobileGithubCache();
});
