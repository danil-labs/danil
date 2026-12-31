import assert from "node:assert/strict";
import { test } from "node:test";
import { type GithubFetch, type GithubSource } from "../src/github.ts";
import {
  deskGithubSource,
  disconnectGithubAccount,
  getWorkspaceGithubBinding,
  githubAccountsOf,
  githubAuthorizedOrganizations,
  githubPermissionsUrl,
  githubWorkspaceBindingOf,
  listGithubAccounts,
  setDefaultGithubAccount,
  setWorkspaceGithubBinding,
} from "../src/github-accounts.ts";

type Seen = { url: string; method?: string; headers?: Record<string, string>; body?: string };

function source(status: number, body: unknown, seen: Seen[] = []): GithubSource {
  const fetch: GithubFetch = async (url, init) => {
    seen.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
    return { status, ok: status >= 200 && status < 300, json: async () => body };
  };
  return { endpoint: "https://edge.example", getToken: async () => "jwt", fetch };
}

const A = "crd_aaaaaaaaaaaaaaaaaaaaaaaaaa";
const B = "crd_bbbbbbbbbbbbbbbbbbbbbbbbbb";
const account = (id: string, login: string, extra: Record<string, unknown> = {}) => ({
  credential_id: id,
  login,
  github_user_id: 1,
  avatar: null,
  avatar_data_url: "data:image/png;base64,AAAA",
  status: "active",
  is_default: false,
  app_kind: "oauth_app",
  version: 1,
  created_at: "2026-12-17T00:00:00Z",
  updated_at: "2026-12-17T00:00:00Z",
  ...extra,
});

test("listar cuentas: descarta filas sin id válido, una sola predeterminada y conserva el aviso de cuota", async () => {
  const seen: Seen[] = [];
  const listed = await listGithubAccounts(source(200, {
    accounts: [
      account(A, "uno", { is_default: true, app_kind: "github_app" }),
      account(B, "dos", { is_default: true, avatar_data_url: "https://evil.example/x.png" }),
      { credential_id: "nope", login: "x" },
    ],
    github_user_connections: { active: 8, limit: 10, warning: true },
  }, seen));
  assert.equal(seen[0]?.url, "https://edge.example/v1/credentials/github/accounts");
  assert.equal(seen[0]?.method, "GET");
  assert.equal(listed.kind, "ok");
  if (listed.kind !== "ok") return;
  assert.deepEqual(listed.value.accounts.map((a) => [a.login, a.is_default, a.app_kind]), [["uno", true, "github_app"], ["dos", false, "oauth_app"]]);
  assert.equal(listed.value.accounts[1]?.avatar_data_url, null);
  assert.deepEqual(listed.value.github_user_connections, { active: 8, limit: 10, warning: true });
});

test("predeterminar, desconectar y asignar mandan Idempotency-Key estable y la ruta del contrato", async () => {
  const seen: Seen[] = [];
  await setDefaultGithubAccount(source(200, { account: account(A, "uno", { is_default: true }) }, seen), A, "k-1");
  await disconnectGithubAccount(source(200, { ok: true }, seen), B, "k-2");
  await setWorkspaceGithubBinding(source(200, { mode: "account", credential_id: A, effective: { credential_id: A, login: "uno", avatar_data_url: null, status: "active", app_kind: "oauth_app" } }, seen), "ws_1", { mode: "account", credential_id: A }, "k-3");
  assert.deepEqual(seen.map((s) => [s.method, s.url.replace("https://edge.example", ""), s.headers?.["Idempotency-Key"]]), [
    ["PUT", `/v1/credentials/github/accounts/${A}/default`, "k-1"],
    ["DELETE", `/v1/credentials/github/accounts/${B}`, "k-2"],
    ["PUT", "/v1/credentials/workspaces/ws_1/github", "k-3"],
  ]);
  assert.deepEqual(JSON.parse(seen[2]?.body ?? "null"), { mode: "account", credential_id: A });
});

test("los fallos conservan el código: github_workspace_blocked y github_account_required", async () => {
  const blocked = await getWorkspaceGithubBinding(source(403, { code: "github_workspace_blocked" }), "ws_1");
  assert.deepEqual(blocked, { kind: "failed", status: 403, code: "github_workspace_blocked" });
  const required = await setWorkspaceGithubBinding(source(409, { type: "about:blank", code: "github_account_required" }), "ws_1", { mode: "default" });
  assert.deepEqual(required, { kind: "failed", status: 409, code: "github_account_required" });
});

test("un modo desconocido o `none` se lee como none, sin cuenta efectiva (falla cerrado)", () => {
  assert.deepEqual(githubWorkspaceBindingOf({ mode: "raro", credential_id: A, effective: { credential_id: A, login: "uno" } }), { mode: "none", credential_id: null, effective: null });
  const def = githubWorkspaceBindingOf({ mode: "default", credential_id: null, effective: { credential_id: A, login: "uno", app_kind: "github_app" } });
  assert.equal(def.effective?.login, "uno");
  assert.equal(def.effective?.app_kind, "github_app");
});

test("Desk: la ruta y la llave viajan por danil_edge_fetch; fuera de la lista se lee route_unavailable", async () => {
  const calls: unknown[][] = [];
  const desk = deskGithubSource(async (...args) => {
    calls.push(args);
    return { status: 200, body: { ok: true } };
  }, () => "ctx_1");
  assert.equal((await disconnectGithubAccount(desk, A, "k-9")).kind, "ok");
  assert.deepEqual(calls[0], ["DELETE", `/v1/credentials/github/accounts/${A}`, undefined, "k-9", "ctx_1"]);
  const refused = deskGithubSource(async () => {
    throw { code: "invalid_request" };
  });
  assert.deepEqual(await listGithubAccounts(refused), { kind: "failed", status: 0, code: "route_unavailable" });
  // El motor manda su código en `detail`, sin `code`; solo `unavailable` es falta de red.
  for (const [detail, code] of [["invalid_request", "route_unavailable"], ["no_session", "no_session"], ["unavailable", "offline"]]) {
    const engine = deskGithubSource(async () => {
      throw { what: { clave: `danil.error.${detail}` }, detail };
    });
    assert.deepEqual(await listGithubAccounts(engine), { kind: "failed", status: 0, code });
  }
});

const PERMISSIONS = "https://github.com/settings/connections/applications/test-client";

test("permissions_url y organizations: se leen si vienen y un borde anterior se lee como null", async () => {
  const read = async (extra: Record<string, unknown>) => {
    const listed = await listGithubAccounts(source(200, { accounts: [account(A, "uno", extra)] }));
    assert.equal(listed.kind, "ok");
    return listed.kind === "ok" ? listed.value.accounts : [];
  };
  const [old] = await read({});
  assert.deepEqual([old?.permissions_url, old?.organizations], [null, null]);
  const [nulls] = await read({ permissions_url: null, organizations: null });
  assert.deepEqual([nulls?.permissions_url, nulls?.organizations], [null, null]);
  const [full] = await read({ permissions_url: PERMISSIONS, organizations: ["acme", 7, "", "acme", "umbrella"] });
  assert.deepEqual([full?.permissions_url, full?.organizations], [PERMISSIONS, ["acme", "umbrella"]]);
  assert.deepEqual((await read({ organizations: [] }))[0]?.organizations, [], "vacío no es lo mismo que desconocido");
  for (const url of ["http://github.com/x", "https://github.com.evil.example/x", "https://u:p@github.com/x", "javascript:alert(1)", "nope", 7]) {
    assert.equal((await read({ permissions_url: url }))[0]?.permissions_url, null, String(url));
  }
});

test("aprobar organizaciones y su lista son solo de cuentas oauth_app; aprobar pide además que esté activa", () => {
  const read = (...rows: unknown[]) => githubAccountsOf({ accounts: rows }).accounts;
  const extra = { permissions_url: PERMISSIONS, organizations: ["acme"] };
  assert.equal(githubPermissionsUrl(read(account(A, "uno"), account(B, "dos", extra))), PERMISSIONS);
  assert.equal(githubPermissionsUrl(read(account(A, "uno", { ...extra, app_kind: "github_app" }), account(B, "dos", { ...extra, status: "reauthorize" }))), null);
  assert.deepEqual(read(account(A, "uno", extra), account(B, "dos", { ...extra, app_kind: "github_app" })).map(githubAuthorizedOrganizations), [["acme"], null]);
});
