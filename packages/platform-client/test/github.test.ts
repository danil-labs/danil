import assert from "node:assert/strict";
import { test } from "node:test";
import {
  disconnectGithub,
  GITHUB_TOKEN_QUOTA_REACHED,
  type GithubFetch,
  type GithubSource,
  githubAuthorize,
  githubInstallations,
  githubStatus,
  githubStatusOf,
} from "../src/github.ts";

type Seen = { url: string; method?: string; headers?: Record<string, string>; body?: string };

function source(status: number, body: unknown, seen: Seen[] = []): GithubSource {
  const fetch: GithubFetch = async (url, init) => {
    seen.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
    return { status, ok: status >= 200 && status < 300, json: async () => body };
  };
  return { endpoint: "https://edge.example", getToken: async () => "jwt", fetch };
}

const connected = {
  connected: true,
  status: "active",
  login: "nosoypoot",
  avatar: "https://avatars.example/42",
  avatar_data: "data:image/png;base64,AAAA",
  version: 3,
  install_url: "https://github.com/apps/danil-app/installations/new",
};

test("sin conexión todo es null, y reautorizar se distingue", async () => {
  const none = await githubStatus(source(200, { connected: false, status: null, login: null, avatar: null, avatar_data_url: null, version: null, install_url: null }));
  assert.deepEqual(none, { kind: "ok", value: { connected: false, status: null, login: null, avatar: null, avatar_data: null, version: null, install_url: null } });
  const stale = await githubStatus(source(200, { ...connected, status: "reauthorize" }));
  assert.equal(stale.kind === "ok" ? stale.value.status : null, "reauthorize");
});

test("autorizar manda return_to solo si lo hay; sin él credentials usa su página", async () => {
  const seen: Seen[] = [];
  const web = await githubAuthorize(source(200, { url: "https://github.com/login/oauth/authorize?x=1", expires_at: "2026-10-23T01:00:00Z" }, seen), "https://app.danil.ai/");
  assert.deepEqual(web, { kind: "ok", value: { url: "https://github.com/login/oauth/authorize?x=1", expires_at: "2026-10-23T01:00:00Z", opened: false } });
  assert.equal(seen[0]?.url, "https://edge.example/v1/credentials/github/authorize");
  assert.equal(seen[0]?.method, "POST");
  assert.equal(seen[0]?.headers?.["content-type"], "application/json");
  assert.deepEqual(JSON.parse(seen[0]?.body ?? "null"), { return_to: "https://app.danil.ai/" });
  await githubAuthorize(source(200, { url: "https://github.com/x" }, seen));
  assert.deepEqual(JSON.parse(seen[1]?.body ?? "null"), {});
  const bad = await githubAuthorize(source(400, { type: "about:blank", status: 400, code: "invalid_return_to" }), "https://evil.example/");
  assert.deepEqual(bad, { kind: "failed", status: 400, code: "invalid_return_to" });
});

test("instalaciones y desconectar van a sus rutas", async () => {
  const seen: Seen[] = [];
  const list = await githubInstallations(
    source(200, {
      installations: [
        {
          key: "danil-labs",
          installation_id: 7,
          account: { login: "danil-labs", type: "Organization", avatar: null, avatar_data_url: "data:image/png;base64,BBBB" },
          repository_selection: "all",
          html_url: "https://github.com/organizations/danil-labs/settings/installations/7",
        },
        { key: "nosoypoot", installation_id: 8, account: { avatar_data_url: "https://avatars.githubusercontent.com/u/8" }, repository_selection: "selected" },
        { nope: true },
      ],
      install_url: "https://github.com/apps/danil-app/installations/new",
    }, seen),
  );
  assert.equal(seen[0]?.url, "https://edge.example/v1/credentials/github/installations");
  assert.equal(list.kind, "ok");
  if (list.kind === "ok") {
    assert.deepEqual(list.value.installations.map((i) => [i.key, i.installation_id, i.account.login, i.repository_selection, i.html_url]), [
      ["danil-labs", 7, "danil-labs", "all", "https://github.com/organizations/danil-labs/settings/installations/7"],
      ["nosoypoot", 8, "nosoypoot", "selected", null],
    ]);
    assert.equal(list.value.install_url, "https://github.com/apps/danil-app/installations/new");
    // Solo un `data:image/…` cuenta como foto incrustada; una URL remota no se pinta.
    assert.deepEqual(list.value.installations.map((i) => i.account.avatar_data), ["data:image/png;base64,BBBB", null]);
  }
  const empty = await githubInstallations(source(200, { installations: [], install_url: null }));
  assert.deepEqual(empty, { kind: "ok", value: { installations: [], install_url: null } });

  assert.deepEqual(await disconnectGithub(source(200, { ok: true }, seen)), { kind: "ok", value: null });
  assert.equal(seen[1]?.method, "DELETE");
  assert.equal(seen[1]?.url, "https://edge.example/v1/credentials/github");
});

test("cada fallo conserva el code de problem+json; la red caída no es una respuesta", async () => {
  const problem = (status: number, code: string) => ({ type: "about:blank", status, code });
  assert.deepEqual(await githubStatus(source(401, null)), { kind: "unauthorized" });
  assert.deepEqual(await githubStatus(source(401, problem(401, "invalid_session"))), { kind: "unauthorized" });
  assert.deepEqual(await githubStatus(source(409, problem(409, "github_reauthorize"))), { kind: "failed", status: 409, code: "github_reauthorize" });
  assert.deepEqual(await githubStatus(source(502, problem(502, "github_unavailable"))), { kind: "failed", status: 502, code: "github_unavailable" });
  assert.deepEqual(await githubStatus(source(503, problem(503, "github_disabled"))), { kind: "failed", status: 503, code: "github_disabled" });
  // El transporte del borde convierte su error a `{ error: { code } }`.
  assert.deepEqual(await githubInstallations(source(404, { error: { code: "github_not_connected" } })), { kind: "failed", status: 404, code: "github_not_connected" });
  assert.deepEqual(await githubStatus(source(200, ["nope"])), { kind: "failed", status: 200, code: "bad_response" });
  const down: GithubSource = { endpoint: "x.example", getToken: async () => "t", fetch: async () => Promise.reject(new Error("red")) };
  assert.deepEqual(await githubStatus(down), { kind: "failed", status: null, code: null });
});

test("parsea campos aditivos de organización y cuota (D4-A) y propaga 409 github_token_quota_reached", async () => {
  const scoped = await githubStatus(
    source(200, {
      ...connected,
      organization_id: "org_alpha",
      scope: "organization",
      github_user_connections: { active: 8, limit: 10, warning: true },
    }),
  );
  assert.equal(scoped.kind, "ok");
  if (scoped.kind === "ok") {
    assert.equal(scoped.value.organization_id, "org_alpha");
    assert.equal(scoped.value.scope, "organization");
    assert.deepEqual(scoped.value.github_user_connections, { active: 8, limit: 10, warning: true });
  }

  // Campos malformados se omiten sin romper el parseo.
  const malformed = githubStatusOf({
    ...connected,
    scope: "workspace",
    github_user_connections: { active: -1, limit: 10, warning: true },
  });
  assert.equal(malformed.scope, undefined);
  assert.equal(malformed.github_user_connections, undefined);

  // 409 github_token_quota_reached desde problem+json y desde transporte edge.
  assert.deepEqual(
    await githubAuthorize(
      source(409, {
        type: "urn:danil:problem:github_token_quota_reached",
        status: 409,
        code: GITHUB_TOKEN_QUOTA_REACHED,
      }),
      "https://app.danil.ai/",
    ),
    { kind: "failed", status: 409, code: "github_token_quota_reached" },
  );
  assert.deepEqual(
    await githubAuthorize(source(409, { error: { code: GITHUB_TOKEN_QUOTA_REACHED } })),
    { kind: "failed", status: 409, code: "github_token_quota_reached" },
  );
});
