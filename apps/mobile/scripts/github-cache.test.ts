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
  GITHUB_TOKEN_QUOTA_REACHED,
  githubAuthorize,
  githubStatus,
  type GithubInstallations,
  type GithubStatus,
} from "../../../packages/platform-client/src/github.ts";

const STATUS_A: GithubStatus = {
  connected: true,
  status: "active",
  login: "corp-dev",
  avatar: null,
  avatar_data: null,
  version: 1,
  install_url: "https://github.com/apps/danil-app/installations/new",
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
  install_url: "https://github.com/apps/danil-app/installations/new",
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
  install_url: "https://github.com/apps/danil-app/installations/new",
  organization_id: "org_c",
  scope: "organization",
};

const INSTALLS: GithubInstallations = {
  installations: [],
  install_url: "https://github.com/apps/danil-app/installations/new",
};

test("mobile githubCache indexes strictly by (orgId, workspace) and isolates Org A / Org B / Org C", () => {
  clearMobileGithubCache();
  assert.equal(mobileGithubCacheKey("", "ws_1"), null);
  assert.equal(mobileGithubCacheKey("org_a", ""), null);
  assert.equal(writeMobileGithubCache("", "ws_1", { status: STATUS_A, installs: INSTALLS }), null);

  writeMobileGithubCache("org_a", "ws_1", { status: STATUS_A, installs: INSTALLS, updatedAt: 100 });
  writeMobileGithubCache("org_a", "ws_2", { status: STATUS_A, installs: INSTALLS, updatedAt: 101 });
  writeMobileGithubCache("org_b", "ws_1", { status: STATUS_B, installs: null, updatedAt: 200 });
  writeMobileGithubCache("org_c", "ws_3", { status: STATUS_C, installs: INSTALLS, updatedAt: 300 });

  assert.equal(readMobileGithubCache("org_a", "ws_1")?.status.login, "corp-dev");
  assert.equal(readMobileGithubCache("org_a", "ws_1")?.status.github_user_connections?.warning, true);
  assert.equal(readMobileGithubCache("org_b", "ws_1")?.status.connected, false);
  assert.equal(readMobileGithubCache("org_c", "ws_3")?.status.login, "personal-dev");

  // Cross-org mismatch is rejected on write.
  assert.equal(writeMobileGithubCache("org_b", "ws_1", { status: STATUS_A, installs: INSTALLS }), null);
  assert.equal(readMobileGithubCache("org_b", "ws_1")?.status.connected, false);

  // Disconnecting Org A clears all workspaces of Org A without touching Org B or Org C.
  deleteMobileGithubCacheForOrg("org_a");
  assert.equal(readMobileGithubCache("org_a", "ws_1"), null);
  assert.equal(readMobileGithubCache("org_a", "ws_2"), null);
  assert.equal(readMobileGithubCache("org_b", "ws_1")?.status.connected, false);
  assert.equal(readMobileGithubCache("org_c", "ws_3")?.status.login, "personal-dev");

  deleteMobileGithubCache("org_b", "ws_1");
  assert.equal(readMobileGithubCache("org_b", "ws_1"), null);
  assert.equal(readMobileGithubCache("org_c", "ws_3")?.status.login, "personal-dev");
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
