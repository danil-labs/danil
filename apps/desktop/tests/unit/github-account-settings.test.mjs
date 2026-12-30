/**
 * Git Control -> GitHub: verifies SWR cache hydration without skeleton, cache
 * invalidation on disconnect, the account pool, the engine notice after each
 * account change, and that GitHub App installations and the host_mode toggle are
 * gone, against the built bundle (`dist/`).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";

// Cada `boot` es otra app en el mismo proceso: con el canal de Node, las ventanas de las pasadas
// anteriores reciben los avisos de la siguiente y releen (o lanzan) dentro de una prueba ajena.
globalThis.BroadcastChannel = class extends EventTarget {
  postMessage() {}
  close() {}
};

const W = { id: "w", name: "Danil", context_root: null };
const SESSIONS = {
  state: "connected",
  default_context: "ctx_a",
  sessions: [
    {
      family: "fam_1",
      sub: "user_a",
      email: "dev@example.com",
      contexts: [
        { context_id: "ctx_a", org: "org_a", org_name: "Org Alpha", plan: "team" },
        { context_id: "ctx_b", org: "org_b", org_name: "Org Beta", plan: "team" },
      ],
    },
  ],
};
const BASE = {
  window_ready: null,
  window_vitals: null,
  setup_required: false,
  danil_session_status: SESSIONS,
  danil_edge_fetch: (args) => {
    if (args?.path === "/v1/identity/me") return { status: 200, body: { id: "user_a", name: "Dev", email: "dev@example.com" } };
    if (args?.path === "/v1/workspaces") {
      const org = args.context === "ctx_b" ? "org_b" : "org_a";
      const wsId = args.context === "ctx_b" ? "w_b" : "w";
      return { status: 200, body: { items: [{ id: "1", org, name: "Danil", engine_workspace_id: wsId }] } };
    }
    if (args?.path === "/v1/workspaces/preferences") return { status: 200, body: { added: ["w", "w_b"] } };
    return { status: 404, body: null };
  },
  list_providers: [],
  list_projects: [],
  list_sources: [],
  list_live_sessions: [],
  list_live_turns: [],
  list_surfaces: [],
  set_active_workspace: null,
  list_workspaces: { workspaces: [W], active: "w" },
  workspaces_startup: { workspaces: [W], active: "w" },
  check_environment: () => ({ githubCli: null }),
  list_known_mcp: [],
  list_mcp_providers: [],
  list_integrations: { workspace: "w", plugins: [] },
  account_credentials_list: { workspace: "w", recipients: [], credentials: [], local_only: [] },
  service_poll: { cursor: 0, gap: false, replay: false, runtime: "test-service", reset: false },
};
const frase = (clave) => ({ clave });
const github = (extra = {}) => ({
  id: "github", name: "GitHub", summary: frase("providers.github.summary"),
  vocabulary: { change: frase("providers.github.change"), change_short: frase("providers.github.change_short"), change_prefix: "#", checks: frase("providers.github.checks") },
  connected: null, select_area: true, setup_url: null, fields: [],
  token_label: frase("providers.github.token_label"), token_help: frase("providers.github.token_help"),
  token_url: "https://github.com/settings/tokens",
  area_label: frase("providers.github.area_label"), areas_label: frase("providers.github.areas_label"),
  area_help: frase("providers.github.area_help"), browser_login: true, login_help: frase("providers.github.login_help.browser"),
  unverified: null, ...extra,
});

const LOCAL_GITHUB = {
  selected_area: { key: "danil-labs", installation_id: 7 },
  selected_areas: [{ key: "danil-labs", installation_id: 7 }],
  data: {}, workspace: "danil-labs", identity: { user: "legacy-user", name: "Legacy User" }, connected_at: 1_700_000_000,
};

const bitbucket = (extra = {}) => ({
  id: "bitbucket", name: "Bitbucket", summary: frase("providers.bitbucket.summary"),
  vocabulary: { change: frase("providers.bitbucket.change"), change_short: frase("providers.bitbucket.change_short"), change_prefix: "#", checks: frase("providers.bitbucket.checks") },
  connected: null, select_area: false, setup_url: null,
  fields: [{ id: "espacio", label: frase("providers.bitbucket.field.space.label"), help: frase("providers.bitbucket.field.space.help"), falta: frase("providers.bitbucket.field.space.missing"), required: true }],
  token_label: frase("providers.bitbucket.token_label"), token_help: frase("providers.bitbucket.token_help"),
  token_url: "https://bitbucket.org/account/settings/app-passwords/",
  area_label: frase("providers.bitbucket.area_label"), areas_label: frase("providers.bitbucket.areas_label"),
  area_help: frase("providers.bitbucket.area_help"), browser_login: false, login_help: frase("providers.bitbucket.login_help"),
  unverified: null, ...extra,
});

const STATUS = {
  connected: true,
  status: "active",
  login: "octo-dev",
  avatar: null,
  avatar_data: null,
  version: 2,
  organization_id: "org_a",
  scope: "organization",
};
const DISCONNECTED = {
  connected: false,
  status: null,
  login: null,
  avatar: null,
  avatar_data: null,
  version: null,
  organization_id: "org_a",
  scope: "organization",
};

const CACHE_KEY_A = "danil.web.github-account.v2.user_a::org_a";
const CACHE_KEY_B = "danil.web.github-account.v2.user_a::org_b";
const CACHED_SNAPSHOT = JSON.stringify({ status: STATUS, updatedAt: 1_700_000_000_000 });
const CACHED_SNAPSHOT_B = JSON.stringify({
  status: { ...STATUS, login: "other-gh", organization_id: "org_b" },
  updatedAt: 1_700_000_000_000,
});

function engine() {
  const calls = [];
  const record = (command, reply) => (args) => {
    calls.push({ command, args });
    return reply(args ?? {});
  };
  return {
    calls,
    table: {
      list_git_hosts: () => [github()],
      check_git_host: () => github(),
      git_host_areas: () => [],
      danil_workspace_account: record("danil_workspace_account", () => ({ account: "u_a", signed_in: true })),
      github_account_status: record("github_account_status", () => STATUS),
      github_account_changed: record("github_account_changed", () => null),
      github_account_disconnect: record("github_account_disconnect", () => ({ ok: true })),
      open_external: record("open_external", () => null),
    },
  };
}

const card = (w) => w.document.querySelector("[data-github-account]");
/** Nada de la GitHub App: ni la sección, ni sus botones, ni su lectura. */
function assertNoInstallations(w, calls) {
  assert.equal(w.document.querySelector("[data-github-installations], [data-github-installation], [data-github-add-organization]"), null, "no installations section");
  for (const label of ["Agregar organización", "Cambiar"]) assert.equal(buttonIn(card(w), label), undefined, `no «${label}» button`);
  assert.equal([...card(w).querySelectorAll("span")].some((el) => el.textContent.trim() === "Organizaciones"), false, "no «Organizaciones» title");
  assert.equal(calls.filter((c) => c.command === "github_account_installations").length, 0, "installations are never requested");
}
const buttonIn = (root, label) => [...(root?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === label || b.getAttribute("aria-label") === label);
const menuItem = (w, label) => [...w.document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent.trim() === label);
const text = (w) => w.document.body.textContent ?? "";
const workerFailure = (code) => ({ what: code, detail: `credentials.error.${code}` });

test("cached snapshot hydrates the account immediately without skeleton and revalidates in the background", async () => {
  let resolveStatus;
  const e = engine();
  e.table.github_account_status = (args) => {
    e.calls.push({ command: "github_account_status", args });
    return new Promise((r) => { resolveStatus = r; });
  };

  // Una copia de una versión anterior todavía trae `installs`: se ignora.
  const old = JSON.stringify({ ...JSON.parse(CACHED_SNAPSHOT), installs: { installations: [{ key: "danil-labs", installation_id: 7 }], install_url: null } });
  const app = await boot("listo", "github-account-cache-hit", { ...BASE, ...e.table }, undefined, { [CACHE_KEY_A]: old });
  const { w } = app;
  await sleep(150);
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(300);

  assert.equal(card(w)?.dataset.githubAccount, "account");
  assert.ok(card(w).querySelector('[data-github-login="octo-dev"]')?.textContent.includes("@octo-dev"));
  assert.equal(card(w).querySelector('[aria-busy="true"]'), null, "no skeleton while revalidating warm cache");
  assert.equal(e.calls.filter((c) => c.command === "github_account_status").length, 1);
  assertNoInstallations(w, e.calls);

  resolveStatus({ ...STATUS, login: "octocat" });
  await sleep(300);

  assert.ok(card(w).querySelector('[data-github-login="octocat"]')?.textContent.includes("@octocat"));
  const persisted = JSON.parse(w.localStorage.getItem(CACHE_KEY_A) ?? "null");
  assert.equal(persisted?.status?.login, "octocat", "cache updated with fresh data");
  assert.equal("installs" in persisted, false, "installations are not stored");
  assertNoInstallations(w, e.calls);
  assert.deepEqual(app.failures, []);
});

test("when cached connected status comes back disconnected, Connect replaces the account and cache updates", async () => {
  let resolveStatus;
  const e = engine();
  e.table.github_account_status = (args) => {
    e.calls.push({ command: "github_account_status", args });
    return new Promise((r) => { resolveStatus = r; });
  };

  const app = await boot("listo", "github-account-cache-disconnected", { ...BASE, ...e.table }, undefined, { [CACHE_KEY_A]: CACHED_SNAPSHOT });
  const { w } = app;
  await sleep(150);
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(300);

  assert.ok(card(w).querySelector('[data-github-login="octo-dev"]'), "cached account shown initially");
  resolveStatus(DISCONNECTED);
  await sleep(300);

  assert.equal(card(w).querySelector("[data-github-login]"), null);
  assert.ok(buttonIn(card(w), "Conectar GitHub"));
  assert.equal(card(w)?.querySelector('[role="alert"]'), null);
  const persisted = JSON.parse(w.localStorage.getItem(CACHE_KEY_A) ?? "null");
  assert.equal(persisted?.status?.connected, false);
  assert.deepEqual(app.failures, []);
});

test("disconnect clears only Org A cache entry and leaves Org B cache intact", async () => {
  const e = engine();
  e.table["plugin:dialog|message"] = () => "Ok";
  const app = await boot("listo", "github-account-disconnect-cache", { ...BASE, ...e.table }, undefined, {
    [CACHE_KEY_A]: CACHED_SNAPSHOT,
    [CACHE_KEY_B]: CACHED_SNAPSHOT_B,
  });
  const { w } = app;
  await sleep(150);
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(500);
  assert.ok(w.localStorage.getItem(CACHE_KEY_A), "Org A cache exists before disconnect");
  assert.ok(w.localStorage.getItem(CACHE_KEY_B), "Org B cache exists before disconnect");

  buttonIn(card(w), "Más acciones de GitHub").dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  await sleep(80);
  assert.ok(menuItem(w, "Desconectar"));
  menuItem(w, "Desconectar").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await sleep(300);

  assert.ok(e.calls.some((c) => c.command === "github_account_disconnect"));
  assert.equal(w.localStorage.getItem(CACHE_KEY_A), null, "Org A cache entry deleted on disconnect");
  assert.ok(w.localStorage.getItem(CACHE_KEY_B), "Org B cache entry remains untouched");
  assert.ok(buttonIn(card(w), "Conectar GitHub"));
  assert.deepEqual(app.failures, []);
});

test("the host_mode toggle is no longer rendered in Git Control", async () => {
  const e = engine();
  const hostWorkspace = { ...W, host_github: true };
  e.table.list_workspaces = () => ({ workspaces: [hostWorkspace], active: "w" });
  e.table.workspaces_startup = () => ({ workspaces: [hostWorkspace], active: "w" });
  e.table.check_environment = () => ({
    githubCli: { available: true, version: "2.60.0", managed_supported: true, installable: false, host_signed_in: true },
  });
  const app = await boot("listo", "github-account-no-host-toggle", { ...BASE, ...e.table });
  const { w } = app;
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(500);

  assert.equal(w.document.querySelector("[data-github-host-mode]"), null, "host_mode block must not render");
  assert.equal(text(w).includes("Usar el GitHub de esta computadora"), false, "host_mode toggle title must not render");
  assert.equal(w.document.querySelector('[role="switch"][aria-label="Usar el GitHub de esta computadora"]'), null);
  assert.deepEqual(app.failures, []);
});

test("legacy local GitHub connection still renders modern GithubAccountView Connect UI, never legacy local rows", async () => {
  const e = engine();
  e.table.list_git_hosts = () => [github({ connected: LOCAL_GITHUB, source: "legacy", setup_url: "https://github.com/apps/danil" })];
  e.table.check_git_host = (args) => {
    e.calls.push({ command: "check_git_host", args });
    return github({ connected: LOCAL_GITHUB, source: "legacy" });
  };
  e.table.git_host_areas = (args) => {
    e.calls.push({ command: "git_host_areas", args });
    return [];
  };
  e.table.github_account_status = (args) => {
    e.calls.push({ command: "github_account_status", args });
    return { connected: false, status: null, login: null, avatar: null, avatar_data: null, version: null };
  };

  const app = await boot("listo", "github-account-legacy-local-ignored", { ...BASE, ...e.table });
  const { w } = app;
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(400);

  assert.equal(card(w)?.dataset.githubAccount, "account");
  assert.ok(buttonIn(card(w), "Conectar GitHub"), "renders modern Connect GitHub button");
  assert.equal(text(w).includes("Cambiar acceso"), false, "legacy Change access must never render");
  assert.equal(text(w).includes("Repositorios"), false, "legacy Repositories row must never render");
  assert.equal(text(w).includes("App anterior"), false, "legacy badge must never render");
  assert.equal(text(w).includes("Conectar con tu cuenta"), false, "migration dual-path must never render");
  assert.equal(text(w).includes("Legacy User"), false, "legacy local identity must never render");
  assert.equal(e.calls.filter((c) => c.command === "check_git_host").length, 0, "must not check legacy local GitHub");
  assert.equal(e.calls.filter((c) => c.command === "git_host_areas").length, 0, "must not list legacy local GitHub areas");
  assert.deepEqual(app.failures, []);
});

test("in Desktop (danilAccount: true), reads github_account_status directly without calling danil_workspace_account", async () => {
  for (const [label, status, verify] of [
    ["disconnected", DISCONNECTED, (w) => assert.ok(buttonIn(card(w), "Conectar GitHub"), "renders Conectar GitHub")],
    ["connected", STATUS, (w) => assert.ok(card(w)?.querySelector('[data-github-login="octo-dev"]'), "renders connected account")],
  ]) {
    const e = engine();
    e.table.danil_workspace_account = (args) => {
      e.calls.push({ command: "danil_workspace_account", args });
      return { account: null, signed_in: false };
    };
    e.table.github_account_status = (args) => {
      e.calls.push({ command: "github_account_status", args });
      return status;
    };

    const app = await boot("listo", `github-account-direct-${label}`, { ...BASE, ...e.table });
    const { w } = app;
    w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
    await sleep(400);

    assert.equal(card(w)?.dataset.githubAccount, "account");
    assert.equal(card(w)?.querySelector("[data-github-sign-in]"), null, `must not show sign-in row (${label})`);
    assert.equal(e.calls.filter((c) => c.command === "danil_workspace_account").length, 0, "must not pre-check danil_workspace_account");
    assert.equal(e.calls.filter((c) => c.command === "github_account_status").length, 1, "calls github_account_status directly");
    verify(w);
    assert.deepEqual(app.failures, []);
  }
});

test("when github_account_status reports missing Danil session, clears cache and renders Sign-in row", async () => {
  for (const code of ["not_linked", "workspace_not_linked", "unauthorized"]) {
    const e = engine();
    e.table.list_git_hosts = () => [github({ connected: LOCAL_GITHUB, source: "device" })];
    e.table.github_account_status = (args) => {
      e.calls.push({ command: "github_account_status", args });
      throw workerFailure(code);
    };

    const app = await boot("listo", `github-account-no-session-${code}`, { ...BASE, ...e.table }, undefined, { [CACHE_KEY_A]: CACHED_SNAPSHOT });
    const { w } = app;
    await sleep(150);
    const opened = [];
    w.addEventListener("harness:open-settings", (ev) => opened.push(ev.detail));
    w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
    await sleep(400);

    assert.equal(card(w)?.dataset.githubAccount, "account");
    const signInRow = card(w)?.querySelector("[data-github-sign-in]");
    assert.ok(signInRow, `renders sign-in row for ${code}`);
    const signInBtn = buttonIn(signInRow, "Iniciar sesión");
    assert.ok(signInBtn, `renders Sign in button for ${code}`);
    assert.equal(w.localStorage.getItem(CACHE_KEY_A), null, `clears cache for ${code}`);
    assert.equal(text(w).includes("Solo en esta máquina"), false, "legacy device banner must not render");
    assert.equal(text(w).includes("Cambiar acceso"), false, "legacy connected UI must not render");
    assert.equal(e.calls.filter((c) => c.command === "danil_workspace_account").length, 0, "never calls danil_workspace_account");
    assert.equal(e.calls.filter((c) => c.command === "github_account_status").length, 1, "queries github_account_status directly");

    signInBtn.click();
    assert.ok(opened.includes("cuenta-danil"), `clicking Sign in opens Danil Account settings (${code})`);
    assert.deepEqual(app.failures, []);
  }
});

test("when github_account_status fails transiently, renders unavailable/retry inside GithubAccountView and recovers on retry", async () => {
  let attempt = 0;
  const e = engine();
  e.table.list_git_hosts = () => [github({ connected: LOCAL_GITHUB, source: "legacy" })];
  e.table.github_account_status = (args) => {
    e.calls.push({ command: "github_account_status", args });
    attempt += 1;
    if (attempt === 1) throw workerFailure("command_failed");
    return STATUS;
  };

  const app = await boot("listo", "github-account-transient-retry", { ...BASE, ...e.table });
  const { w } = app;
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(400);

  assert.equal(card(w)?.dataset.githubAccount, "account");
  const alert = card(w)?.querySelector('[role="alert"]');
  assert.ok(alert, "renders unavailable callout inside GithubAccountView");
  assert.equal(buttonIn(card(w), "Conectar GitHub"), undefined, "does not falsely render Connect when status failed");
  assert.equal(text(w).includes("Cambiar acceso"), false, "never falls back to legacy local UI");
  const retryBtn = buttonIn(alert, "Reintentar");
  assert.ok(retryBtn, "renders Retry button");

  retryBtn.click();
  await sleep(400);

  assert.equal(card(w)?.querySelector('[role="alert"]'), null, "callout clears after retry succeeds");
  assert.ok(card(w)?.querySelector('[data-github-login="octo-dev"]')?.textContent.includes("@octo-dev"));
  assertNoInstallations(w, e.calls);
  assert.deepEqual(app.failures, []);
});

test("Bitbucket provider still renders connected and disconnected views intact alongside GitHub account view", async () => {
  const e = engine();
  const connectedBitbucket = bitbucket({
    connected: {
      selected_area: null,
      selected_areas: [],
      data: { correo: "dev@example.com" },
      workspace: "acme-ws",
      identity: { user: "acme-bot", name: "Acme Bot" },
      connected_at: 1_700_000_000,
    },
  });
  e.table.list_git_hosts = () => [github(), connectedBitbucket];
  e.table.check_git_host = (args) => {
    e.calls.push({ command: "check_git_host", args });
    return connectedBitbucket;
  };

  const app = await boot("listo", "github-account-and-bitbucket", { ...BASE, ...e.table });
  const { w } = app;
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(500);

  assert.ok(card(w)?.querySelector('[data-github-login="octo-dev"]'), "GitHub renders modern account view");
  assert.ok(text(w).includes("Bitbucket"), "Bitbucket section renders");
  assert.ok(text(w).includes("Acme Bot"), "Bitbucket connected account renders");
  assert.ok(text(w).includes("dev@example.com"), "Bitbucket connected email renders");
  assert.ok(text(w).includes("acme-ws"), "Bitbucket workspace renders");
  assert.ok(buttonIn(w.document.body, "comprobar"), "Bitbucket check button renders");
  assert.ok(buttonIn(w.document.body, "desconectar"), "Bitbucket disconnect button renders");
  assert.equal(e.calls.filter((c) => c.command === "check_git_host").every((c) => c.args?.id === "bitbucket"), true);
  assert.deepEqual(app.failures, []);
});

test("renders D4-A quota warning and 409 github_token_quota_reached callout without redundant explanatory notes", async () => {
  const e = engine();
  e.table.github_account_status = (args) => {
    e.calls.push({ command: "github_account_status", args });
    return {
      ...STATUS,
      github_user_connections: { active: 8, limit: 10, warning: true },
    };
  };
  const app = await boot("listo", "github-account-quota-warning", { ...BASE, ...e.table });
  const { w } = app;
  await sleep(150);
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(400);

  assert.ok(card(w)?.querySelector("[data-github-quota-warning]"), "renders D4-A quota warning when warning=true");
  assert.ok(card(w)?.querySelector("[data-github-quota-warning]")?.textContent.includes("8 de 10"));
  assert.equal(card(w)?.querySelector("[data-github-shared-account-note]"), null, "does not render removed shared account note");
  assert.equal(card(w)?.textContent.includes("danil-app"), false, "does not render removed shared_account_note text");
  assert.equal(card(w)?.textContent.includes("Conectada para la organización"), false, "does not render removed account_org_desc text");
  assert.deepEqual(app.failures, []);

  // 409 github_token_quota_reached on authorize renders actionable callout.
  const eQuota = engine();
  eQuota.table.github_account_status = () => DISCONNECTED;
  eQuota.table.github_account_authorize = () => {
    throw workerFailure("github_token_quota_reached");
  };
  const appQuota = await boot("listo", "github-account-quota-reached", { ...BASE, ...eQuota.table });
  const wq = appQuota.w;
  await sleep(150);
  wq.dispatchEvent(new wq.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(400);
  assert.equal(card(wq)?.textContent.includes("Esta conexión aplica solo a"), false, "does not render removed connect_org_desc text");
  buttonIn(card(wq), "Conectar GitHub").click();
  await sleep(300);

  const reached = card(wq)?.querySelector("[data-github-quota-reached]");
  assert.ok(reached, "renders quota reached callout on 409 github_token_quota_reached");
  assert.ok(reached.textContent.includes("10"));
  assert.deepEqual(appQuota.failures, []);
});

/** Un borde con un pool de cuentas y la cuenta del workspace, y el orden en que llegan las escrituras y los avisos al motor. */
function pooled(e, seed) {
  const state = { accounts: seed, binding: { mode: "default", credential_id: null, effective: null }, fail: null };
  const edgeCalls = [];
  const edge = (args) => {
    const path = args?.path ?? "";
    if (!path.startsWith("/v1/credentials/")) return BASE.danil_edge_fetch(args);
    edgeCalls.push(args);
    if (args.method !== "GET") {
      e.calls.push({ command: `${args.method} ${path}`, args });
      if (state.fail) return { status: 502, body: { code: state.fail } };
    }
    if (path === "/v1/credentials/github/accounts") return { status: 200, body: { accounts: state.accounts, github_user_connections: null } };
    if (/^\/v1\/credentials\/workspaces\/[^/]+\/github$/.test(path)) {
      if (args.method === "PUT") state.binding = { mode: args.body.mode, credential_id: args.body.credential_id ?? null, effective: null };
      return { status: 200, body: state.binding };
    }
    const id = path.split("/")[5];
    if (args.method === "DELETE") {
      state.accounts = state.accounts.filter((a) => a.credential_id !== id);
      return { status: 200, body: { ok: true } };
    }
    state.accounts = state.accounts.map((a) => ({ ...a, is_default: a.credential_id === id }));
    return { status: 200, body: { account: state.accounts.find((a) => a.credential_id === id) } };
  };
  return { state, edgeCalls, edge };
}
const A = `crd_${"a".repeat(26)}`;
const B = `crd_${"b".repeat(26)}`;
const account = (id, login, extra = {}) => ({
  credential_id: id, login, github_user_id: 1, avatar: null, avatar_data_url: null, status: "active",
  is_default: false, app_kind: "oauth_app", version: 1, created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", ...extra,
});
const openGit = async (w) => {
  await sleep(150);
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(600);
};
const accountRow = (w, id) => card(w).querySelector(`[data-github-account-row="${id}"]`);
const chooseInMenu = async (w, id, label) => {
  buttonIn(accountRow(w, id), "Más acciones de GitHub").dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  await sleep(80);
  const item = menuItem(w, label);
  assert.ok(item, `menu offers «${label}»`);
  item.focus();
  item.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await sleep(300);
};
const pick = async (w, value) => {
  const select = card(w).querySelector("[data-github-workspace-binding] select");
  select.value = value;
  select.dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(300);
};
/** Las escrituras de cuentas y los avisos al motor, en orden. */
const writes = (e) => e.calls.filter((c) => /^(PUT|DELETE) /.test(c.command) || c.command === "github_account_changed");

test("pool: lists the organization accounts and assigns the workspace account, without installations even for a legacy GitHub App account", async () => {
  const e = engine();
  const { edge, edgeCalls } = pooled(e, [account(A, "octo-dev", { is_default: true, app_kind: "github_app" }), account(B, "octo-alt", { status: "reauthorize" })]);
  const app = await boot("listo", "github-account-pool", { ...BASE, ...e.table, danil_edge_fetch: edge });
  const { w } = app;
  await openGit(w);

  const rows = [...card(w).querySelectorAll("[data-github-account-row]")];
  assert.deepEqual(rows.map((r) => r.dataset.githubAccountRow), [A, B]);
  assert.ok(rows[0].querySelector("[data-github-default]")?.textContent.includes("Predeterminada"));
  assert.ok(rows[1].textContent.includes("Reconectar"), "reauthorize state shown on its row");
  assert.ok(buttonIn(card(w), "Conectar otra cuenta"));
  assertNoInstallations(w, e.calls);
  assert.equal(edgeCalls.some((c) => c.path.includes("installations")), false, "the edge route is not read either");

  const binding = card(w).querySelector("[data-github-workspace-binding]");
  assert.ok(binding?.textContent.includes("Cuenta en este workspace"));
  const select = binding.querySelector("select");
  assert.deepEqual([...select.options].map((o) => o.textContent), ["Predeterminada (@octo-dev)", "@octo-dev", "@octo-alt", "Ninguna"]);
  assert.equal(select.value, "default");
  await pick(w, B);
  const put = edgeCalls.find((c) => c.method === "PUT" && /\/github$/.test(c.path));
  assert.deepEqual(put?.body, { mode: "account", credential_id: B });
  assert.equal(typeof put?.idempotencyKey, "string");
  assert.equal(card(w).querySelector("[data-github-workspace-binding]")?.dataset.githubWorkspaceBinding, "account");
  assert.deepEqual(app.failures, []);
});

test("choose, makeDefault and disconnect each tell the engine, right after the write, that the workspace account changed", async () => {
  const e = engine();
  e.table["plugin:dialog|message"] = () => "Ok";
  const { edge } = pooled(e, [account(A, "octo-dev", { is_default: true }), account(B, "octo-alt")]);
  const app = await boot("listo", "github-account-engine-notice", { ...BASE, ...e.table, danil_edge_fetch: edge });
  const { w } = app;
  await openGit(w);
  assert.deepEqual(writes(e), [], "reading does not touch the engine cache");

  const expectNotice = (write) => {
    const seen = writes(e);
    assert.equal(seen.length, 2, JSON.stringify(seen.map((c) => c.command)));
    assert.match(seen[0].command, write);
    assert.equal(seen[1].command, "github_account_changed");
    assert.deepEqual(seen[1].args, { id: "w" }, "names the engine workspace");
    e.calls.length = 0;
  };

  // Ida y vuelta entre dos cuentas del mismo workspace: un aviso por cambio.
  await pick(w, B);
  expectNotice(/^PUT \/v1\/credentials\/workspaces\/[^/]+\/github$/);
  await pick(w, A);
  expectNotice(/^PUT \/v1\/credentials\/workspaces\/[^/]+\/github$/);

  await chooseInMenu(w, B, "Hacer predeterminada");
  expectNotice(new RegExp(`^PUT /v1/credentials/github/accounts/${B}/default$`));
  assert.ok(accountRow(w, B).querySelector("[data-github-default]"));

  await chooseInMenu(w, A, "Desconectar");
  expectNotice(new RegExp(`^DELETE /v1/credentials/github/accounts/${A}$`));
  assert.equal(accountRow(w, A), null);
  assert.deepEqual(app.failures, []);
});

test("a rejected change does not tell the engine; a failed notice does not undo or report a saved change", async () => {
  const e = engine();
  const { edge, state } = pooled(e, [account(A, "octo-dev", { is_default: true }), account(B, "octo-alt")]);
  e.table.github_account_changed = (args) => {
    e.calls.push({ command: "github_account_changed", args });
    throw workerFailure("workspace_missing");
  };
  const app = await boot("listo", "github-account-engine-notice-failures", { ...BASE, ...e.table, danil_edge_fetch: edge });
  const { w } = app;
  await openGit(w);

  state.fail = "github_unavailable";
  await pick(w, B);
  assert.deepEqual(writes(e).map((c) => c.command.split(" ")[0]), ["PUT"], "nothing changed, nothing to tell");
  assert.equal(card(w).querySelector("[data-github-workspace-binding] select").value, "default");

  state.fail = null;
  e.calls.length = 0;
  await pick(w, B);
  assert.equal(writes(e).filter((c) => c.command === "github_account_changed").length, 1);
  assert.equal(card(w).querySelector("[data-github-workspace-binding]").dataset.githubWorkspaceBinding, "account");
  assert.equal(card(w).querySelector('[role="alert"]'), null);
  assert.deepEqual(app.failures, []);
});

test("connecting an account tells the engine once it arrives and never opens an installation page", async () => {
  for (const first of [true, false]) {
    const e = engine();
    let approved = false;
    e.table.github_account_status = () => (approved || !first ? STATUS : DISCONNECTED);
    e.table.github_account_authorize = () => ({ url: "https://github.com/login/oauth/authorize?state=s", expires_at: null, opened: true });
    const { edge, state } = pooled(e, first ? [] : [account(A, "octo-dev", { is_default: true })]);
    const app = await boot("listo", `github-account-connect-${first ? "first" : "another"}`, { ...BASE, ...e.table, danil_edge_fetch: edge });
    const { w } = app;
    await openGit(w);

    buttonIn(card(w), first ? "Conectar GitHub" : "Conectar otra cuenta").click();
    await sleep(100);
    assert.equal(writes(e).length, 0, "still waiting for the browser");
    approved = true;
    state.accounts = first ? [account(A, "octo-dev", { is_default: true })] : [...state.accounts, account(B, "octo-alt")];
    await sleep(3_600);

    assert.deepEqual(writes(e).map((c) => [c.command, c.args]), [["github_account_changed", { id: "w" }]]);
    assert.ok(accountRow(w, first ? A : B), "the new account is listed");
    assert.ok(card(w).querySelector("[data-github-workspace-binding]"), "the workspace selector is offered");
    assert.equal(e.calls.filter((c) => c.command === "open_external").length, 0);
    assertNoInstallations(w, e.calls);
    assert.deepEqual(app.failures, []);
  }
});

const PERMISSIONS = "https://github.com/settings/connections/applications/test-client";
const ORGS = Array.from({ length: 24 }, (_, i) => `test-org-${i + 1}`);
const approve = (w) => card(w).querySelector("[data-github-approve-organizations]");
const orgToggle = (w, id) => accountRow(w, id).querySelector("[data-github-organizations] button");
const orgNames = (w, id) => [...accountRow(w, id).querySelectorAll("[data-github-organizations] li")].map((li) => li.textContent);

test("Approve organizations opens GitHub and each return re-reads the accounts and tells the engine", async () => {
  const e = engine();
  const { edge, edgeCalls, state } = pooled(e, [account(A, "octo-dev", { is_default: true, permissions_url: PERMISSIONS, organizations: ORGS }), account(B, "octo-alt", { permissions_url: PERMISSIONS })]);
  const app = await boot("listo", "github-account-approve-orgs", { ...BASE, ...e.table, danil_edge_fetch: edge });
  const { w } = app;
  await openGit(w);
  const reads = () => edgeCalls.filter((c) => c.method === "GET" && c.path === "/v1/credentials/github/accounts").length;
  const back = async () => {
    w.document.dispatchEvent(new w.Event("visibilitychange"));
    w.dispatchEvent(new w.Event("focus"));
    await sleep(300);
  };

  await back();
  assert.deepEqual(writes(e), [], "a plain focus does not touch the engine");
  assert.equal(card(w).querySelectorAll("[data-github-approve-organizations]").length, 1, "one action for the whole section");
  assert.equal(approve(w).textContent.trim(), "Aprobar organizaciones");
  orgToggle(w, A).click();
  const row = accountRow(w, B);

  approve(w).click();
  await sleep(100);
  assert.deepEqual(e.calls.filter((c) => c.command === "open_external").map((c) => c.args), [{ target: PERMISSIONS }]);
  assert.deepEqual(writes(e), [], "nothing to tell before coming back");

  // Una vuelta sin aprobar todavía no gasta el aviso de la siguiente.
  let before = reads();
  await back();
  assert.equal(reads(), before + 1, "visibilitychange and focus share one read");
  state.accounts = state.accounts.map((a) => (a.credential_id === A ? { ...a, organizations: [...ORGS, "test-org-new"] } : a));
  before = reads();
  await back();
  assert.equal(reads(), before + 1);
  assert.deepEqual(writes(e).map((c) => [c.command, c.args]), [["github_account_changed", { id: "w" }], ["github_account_changed", { id: "w" }]]);
  assert.equal(orgNames(w, A).at(-1), "test-org-new", "the list stays open and shows the new organization");
  assert.equal(accountRow(w, B), row, "an unchanged account keeps its row");
  assertNoInstallations(w, e.calls);
  assert.deepEqual(app.failures, []);
});

test("Approve organizations needs an active OAuth account with permissions_url", async () => {
  const cases = { missing: {}, null: { permissions_url: null }, app: { permissions_url: PERMISSIONS, app_kind: "github_app" }, reauthorize: { permissions_url: PERMISSIONS, status: "reauthorize" } };
  for (const [name, extra] of Object.entries(cases)) {
    const e = engine();
    const { edge } = pooled(e, [account(A, "octo-dev", { is_default: true, ...extra })]);
    const app = await boot("listo", `github-account-no-approve-${name}`, { ...BASE, ...e.table, danil_edge_fetch: edge });
    await openGit(app.w);
    assert.ok(accountRow(app.w, A), name);
    assert.equal(approve(app.w), null, name);
    assert.deepEqual(app.failures, []);
  }
});

test("authorized organizations start collapsed, open into a bounded list and tell none from unknown", async () => {
  const C = `crd_${"c".repeat(26)}`;
  const e = engine();
  const { edge } = pooled(e, [account(A, "octo-dev", { is_default: true, organizations: ORGS }), account(B, "octo-alt", { organizations: [] }), account(C, "octo-old")]);
  const app = await boot("listo", "github-account-orgs", { ...BASE, ...e.table, danil_edge_fetch: edge });
  const { w } = app;
  await openGit(w);

  assert.equal(orgToggle(w, A).textContent.trim(), "Organizaciones autorizadas (24)");
  assert.equal(orgToggle(w, A).getAttribute("aria-expanded"), "false");
  assert.deepEqual(orgNames(w, A), []);
  orgToggle(w, A).click();
  assert.equal(orgToggle(w, A).getAttribute("aria-expanded"), "true");
  assert.deepEqual(orgNames(w, A), ORGS);
  const list = accountRow(w, A).querySelector("[data-github-organizations] ul");
  assert.ok(/max-h-/.test(list.className) && list.classList.contains("overflow-y-auto"), "the list scrolls on its own");
  orgToggle(w, A).click();
  assert.deepEqual(orgNames(w, A), []);

  assert.equal(accountRow(w, B).querySelector("[data-github-organizations]").textContent.trim(), "Sin organizaciones autorizadas");
  assert.equal(orgToggle(w, B), null);
  assert.equal(accountRow(w, C).querySelector("[data-github-organizations]"), null, "an older edge shows nothing");
  assert.deepEqual(app.failures, []);
});

test("while the account list loads or fails, the same card keeps the connected account, says why and retries", async () => {
  const e = engine();
  const { edge } = pooled(e, [account(A, "octo-dev", { is_default: true, permissions_url: "https://github.com/settings/connections/applications/abc" })]);
  let release;
  let answer = () => new Promise((resolve) => { release = () => resolve({ status: 503, body: { code: "github_unavailable" } }); });
  const app = await boot("listo", "github-account-list-fails", {
    ...BASE, ...e.table,
    danil_edge_fetch: (args) => (args?.path === "/v1/credentials/github/accounts" ? answer(args) : edge(args)),
  });
  const { w } = app;
  await openGit(w);

  const list = () => card(w).querySelector("[data-github-accounts]");
  const failed = () => card(w).querySelector("[data-github-accounts-failed]");
  assert.ok(list()?.textContent.includes("Cuentas de la organización"), "one view, also while loading");
  assert.ok(list().querySelector('[data-github-login="octo-dev"]'));
  assert.ok(list().querySelector('[aria-label="Cargando cuentas"]'));
  assert.equal(failed(), null, "loading is not a failure");
  assert.equal(buttonIn(list(), "Conectar otra cuenta").disabled, true);

  release();
  await sleep(200);
  assert.ok(failed()?.textContent.includes("GitHub no contestó"), "says the reason");
  assert.equal(list().querySelector('[aria-label="Cargando cuentas"]'), null);
  assert.equal(card(w).querySelectorAll('[data-github-login="octo-dev"]').length, 1, "the account stays, once");

  answer = edge;
  buttonIn(failed(), "Reintentar").click();
  await sleep(300);
  assert.equal(failed(), null);
  assert.ok(accountRow(w, A));
  assert.equal(card(w).querySelectorAll('[data-github-login="octo-dev"]').length, 1);
  assert.ok(card(w).querySelector("[data-github-approve-organizations]"));
  assert.deepEqual(app.failures, []);
});

test("an empty list with a connected account is reported, not shown as a complete one", async () => {
  const e = engine();
  const { edge } = pooled(e, []);
  const app = await boot("listo", "github-account-list-empty", { ...BASE, ...e.table, danil_edge_fetch: edge });
  await openGit(app.w);
  assert.ok(card(app.w).querySelector('[data-github-login="octo-dev"]'));
  assert.ok(buttonIn(card(app.w).querySelector("[data-github-accounts-failed]"), "Reintentar"));
  assert.deepEqual(app.failures, []);
});
