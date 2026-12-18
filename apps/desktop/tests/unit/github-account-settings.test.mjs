/**
 * Git Control -> GitHub: verifies SWR cache hydration without skeleton, parallel
 * status+installations refresh, cache invalidation on disconnect, and removal of
 * the host_mode toggle against the built bundle (`dist/`).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";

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
  install_url: "https://github.com/apps/danil/installations/new?state=s",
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
  install_url: STATUS.install_url,
  organization_id: "org_a",
  scope: "organization",
};

const INSTALLS = {
  installations: [{
    key: "danil-labs", installation_id: 7,
    account: { login: "danil-labs", type: "Organization", avatar: null, avatar_data: null },
    repository_selection: "all", html_url: "https://github.com/organizations/danil-labs/settings/installations/7",
  }],
  install_url: STATUS.install_url,
};

const CACHE_KEY_A = "danil.web.github-account.v2.user_a::org_a";
const CACHE_KEY_B = "danil.web.github-account.v2.user_a::org_b";
const CACHED_SNAPSHOT = JSON.stringify({ status: STATUS, installs: INSTALLS, updatedAt: 1_700_000_000_000 });
const CACHED_SNAPSHOT_B = JSON.stringify({
  status: { ...STATUS, login: "other-gh", organization_id: "org_b" },
  installs: INSTALLS,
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
      github_account_installations: record("github_account_installations", () => INSTALLS),
      github_account_disconnect: record("github_account_disconnect", () => ({ ok: true })),
      open_external: record("open_external", () => null),
    },
  };
}

const card = (w) => w.document.querySelector("[data-github-account]");
const row = (w, key) => w.document.querySelector(`[data-github-installation="${key}"]`);
const buttonIn = (root, label) => [...(root?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === label || b.getAttribute("aria-label") === label);
const menuItem = (w, label) => [...w.document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent.trim() === label);
const text = (w) => w.document.body.textContent ?? "";
const workerFailure = (code) => ({ what: code, detail: `credentials.error.${code}` });

test("cached snapshot hydrates account and orgs immediately without skeleton and revalidates in parallel", async () => {
  let resolveStatus;
  let resolveInstalls;
  const statusPending = new Promise((r) => { resolveStatus = r; });
  const installsPending = new Promise((r) => { resolveInstalls = r; });
  const e = engine();
  e.table.github_account_status = (args) => {
    e.calls.push({ command: "github_account_status", args });
    return statusPending;
  };
  e.table.github_account_installations = (args) => {
    e.calls.push({ command: "github_account_installations", args });
    return installsPending;
  };

  const app = await boot("listo", "github-account-cache-hit", { ...BASE, ...e.table }, undefined, { [CACHE_KEY_A]: CACHED_SNAPSHOT });
  const { w } = app;
  await sleep(150);
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(300);

  assert.equal(card(w)?.dataset.githubAccount, "account");
  assert.ok(card(w).querySelector('[data-github-login="octo-dev"]')?.textContent.includes("@octo-dev"));
  assert.ok(card(w).textContent.includes("Conectada a tu cuenta de Danil."), "renders standard account_desc copy");
  assert.equal(card(w).textContent.includes("Conectada para la organización"), false, "does not render removed account_org_desc copy");
  assert.ok(row(w, "danil-labs")?.textContent.includes("Todos los repositorios"), "cached orgs render immediately");
  assert.equal(card(w).querySelector('[aria-busy="true"]'), null, "no skeleton while revalidating warm cache");

  assert.equal(e.calls.filter((c) => c.command === "github_account_status").length, 1);
  assert.equal(e.calls.filter((c) => c.command === "github_account_installations").length, 1, "installations requested in parallel with status");

  resolveStatus({ ...STATUS, login: "octocat" });
  resolveInstalls({
    installations: [
      ...INSTALLS.installations,
      {
        key: "acme-fresh",
        installation_id: 99,
        account: { login: "acme-fresh", type: "Organization", avatar: null, avatar_data: null },
        repository_selection: "all",
        html_url: null,
      },
    ],
    install_url: INSTALLS.install_url,
  });
  await sleep(300);

  assert.ok(card(w).querySelector('[data-github-login="octocat"]')?.textContent.includes("@octocat"));
  assert.ok(row(w, "acme-fresh"), "fresh org appears after silent background refresh");
  assert.equal(card(w).querySelector('[aria-busy="true"]'), null);
  const persisted = JSON.parse(w.localStorage.getItem(CACHE_KEY_A) ?? "null");
  assert.ok(persisted?.installs?.installations?.some((i) => i.key === "acme-fresh"), "cache updated with fresh data");
  assert.deepEqual(app.failures, []);
});

test("when cached connected status comes back disconnected, installs are cleared without error and cache updates", async () => {
  let resolveStatus;
  let rejectInstalls;
  const e = engine();
  e.table.github_account_status = (args) => {
    e.calls.push({ command: "github_account_status", args });
    return new Promise((r) => { resolveStatus = r; });
  };
  e.table.github_account_installations = (args) => {
    e.calls.push({ command: "github_account_installations", args });
    return new Promise((_, rej) => { rejectInstalls = rej; });
  };

  const app = await boot("listo", "github-account-cache-disconnected", { ...BASE, ...e.table }, undefined, { [CACHE_KEY_A]: CACHED_SNAPSHOT });
  const { w } = app;
  await sleep(150);
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(300);

  assert.ok(row(w, "danil-labs"), "cached row shown initially");
  rejectInstalls(workerFailure("github_not_connected"));
  resolveStatus({ connected: false, status: null, login: null, avatar: null, avatar_data: null, version: null, install_url: INSTALLS.install_url, organization_id: "org_a", scope: "organization" });
  await sleep(300);

  assert.equal(row(w, "danil-labs"), null, "installations cleared once status reports disconnected");
  assert.equal(card(w)?.querySelector('[role="alert"]'), null, "speculative installations failure is ignored when disconnected");
  const persisted = JSON.parse(w.localStorage.getItem(CACHE_KEY_A) ?? "null");
  assert.equal(persisted?.status?.connected, false);
  assert.equal(persisted?.installs, null);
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
  assert.equal(row(w, "danil-labs"), null);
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
    return { connected: false, status: null, login: null, avatar: null, avatar_data: null, version: null, install_url: INSTALLS.install_url };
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
    e.table.github_account_installations = (args) => {
      e.calls.push({ command: "github_account_installations", args });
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
  assert.ok(row(w, "danil-labs"), "connected account shows organizations");
  assert.ok(card(w)?.querySelector("[data-github-add-organization]"), "renders + Add organization button");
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
  assert.ok(card(w)?.querySelector("[data-github-add-organization]"), "GitHub shows + Add organization");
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
  assert.ok(card(w)?.textContent.includes("Conectada a tu cuenta de Danil."), "renders standard account_desc copy");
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
  assert.ok(
    card(wq)?.textContent.includes("Apruebas en el navegador y eliges a qué organizaciones llega Danil."),
    "disconnected state renders standard connect_desc copy",
  );
  assert.equal(card(wq)?.textContent.includes("Esta conexión aplica solo a"), false, "does not render removed connect_org_desc text");
  buttonIn(card(wq), "Conectar GitHub").click();
  await sleep(300);

  const reached = card(wq)?.querySelector("[data-github-quota-reached]");
  assert.ok(reached, "renders quota reached callout on 409 github_token_quota_reached");
  assert.ok(reached.textContent.includes("10"));
  assert.deepEqual(appQuota.failures, []);
});

test("pool: lists the organization accounts, hides OAuth App installations and assigns the workspace account", async () => {
  const A = `crd_${"a".repeat(26)}`;
  const B = `crd_${"b".repeat(26)}`;
  const account = (id, login, extra = {}) => ({
    credential_id: id, login, github_user_id: 1, avatar: null, avatar_data_url: null, status: "active",
    is_default: false, app_kind: "oauth_app", version: 1, created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", ...extra,
  });
  let binding = { mode: "default", credential_id: null, effective: { credential_id: A, login: "octo-dev", avatar_data_url: null, status: "active", app_kind: "oauth_app" } };
  const edgeCalls = [];
  const edge = (args) => {
    edgeCalls.push(args);
    if (args?.path === "/v1/credentials/github/accounts") {
      return { status: 200, body: { accounts: [account(A, "octo-dev", { is_default: true }), account(B, "octo-alt", { status: "reauthorize" })], github_user_connections: null } };
    }
    if (/^\/v1\/credentials\/workspaces\/[^/]+\/github$/.test(args?.path ?? "")) {
      if (args.method === "PUT") binding = { mode: args.body.mode, credential_id: args.body.credential_id ?? null, effective: null };
      return { status: 200, body: binding };
    }
    return BASE.danil_edge_fetch(args);
  };
  const e = engine();
  const app = await boot("listo", "github-account-pool", { ...BASE, ...e.table, danil_edge_fetch: edge });
  const { w } = app;
  await sleep(150);
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(600);

  const rows = [...card(w).querySelectorAll("[data-github-account-row]")];
  assert.deepEqual(rows.map((r) => r.dataset.githubAccountRow), [A, B]);
  assert.ok(rows[0].querySelector("[data-github-default]")?.textContent.includes("Predeterminada"));
  assert.ok(rows[1].textContent.includes("Reconectar"), "reauthorize state shown on its row");
  assert.ok(buttonIn(card(w), "Conectar otra cuenta"));
  assert.equal(card(w).querySelector("[data-github-installations]"), null, "OAuth App accounts have no installations");
  assert.equal(card(w).querySelector("[data-github-add-organization]"), null, "no install_url button for OAuth App");
  assert.equal(e.calls.filter((c) => c.command === "github_account_installations").length, 0, "installations are not requested");

  const select = card(w).querySelector("[data-github-workspace-binding] select");
  assert.ok(select, "workspace selector rendered");
  assert.deepEqual([...select.options].map((o) => o.textContent), ["Predeterminada (@octo-dev)", "@octo-dev", "@octo-alt", "Ninguna"]);
  assert.equal(select.value, "default");
  select.value = B;
  select.dispatchEvent(new w.Event("change", { bubbles: true }));
  await sleep(300);
  const put = edgeCalls.find((c) => c.method === "PUT" && /\/github$/.test(c.path));
  assert.deepEqual(put?.body, { mode: "account", credential_id: B });
  assert.equal(typeof put?.idempotencyKey, "string");
  assert.equal(card(w).querySelector("[data-github-workspace-binding]")?.dataset.githubWorkspaceBinding, "account");
  assert.deepEqual(app.failures, []);
});
