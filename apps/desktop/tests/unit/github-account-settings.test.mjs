/**
 * Git Control -> GitHub: verifies SWR cache hydration without skeleton, parallel
 * status+installations refresh, cache invalidation on disconnect, and removal of
 * the host_mode toggle against the built bundle (`dist/`).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";

const W = { id: "w", name: "Danil", context_root: null };
const BASE = {
  window_ready: null,
  window_vitals: null,
  setup_required: false,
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
const github = () => ({
  id: "github",
  name: "GitHub",
  summary: frase("providers.github.summary"),
  vocabulary: { change: frase("providers.github.change"), change_short: frase("providers.github.change_short"), change_prefix: "#", checks: frase("providers.github.checks") },
  connected: null,
  select_area: true,
  setup_url: null,
  fields: [],
  token_label: frase("providers.github.token_label"),
  token_help: frase("providers.github.token_help"),
  token_url: "https://github.com/settings/tokens",
  area_label: frase("providers.github.area_label"),
  areas_label: frase("providers.github.areas_label"),
  area_help: frase("providers.github.area_help"),
  browser_login: true,
  login_help: frase("providers.github.login_help.browser"),
  unverified: null,
});

const STATUS = {
  connected: true,
  status: "active",
  login: "nosoypoot",
  avatar: null,
  avatar_data: null,
  version: 2,
  install_url: "https://github.com/apps/danil/installations/new?state=s",
};

const INSTALLS = {
  installations: [
    {
      key: "danil-labs",
      installation_id: 7,
      account: { login: "danil-labs", type: "Organization", avatar: null, avatar_data: null },
      repository_selection: "all",
      html_url: "https://github.com/organizations/danil-labs/settings/installations/7",
    },
  ],
  install_url: "https://github.com/apps/danil/installations/new?state=s",
};

const CACHE_KEY_W = "danil.web.github-account.v1.w";
const CACHED_SNAPSHOT = JSON.stringify({
  status: STATUS,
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

  const app = await boot("listo", "github-account-cache-hit", { ...BASE, ...e.table }, undefined, { [CACHE_KEY_W]: CACHED_SNAPSHOT });
  const { w } = app;
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(300);

  assert.equal(card(w)?.dataset.githubAccount, "account");
  assert.ok(card(w).querySelector('[data-github-login="nosoypoot"]')?.textContent.includes("@nosoypoot"));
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
  const persisted = JSON.parse(w.localStorage.getItem(CACHE_KEY_W) ?? "null");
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

  const app = await boot("listo", "github-account-cache-disconnected", { ...BASE, ...e.table }, undefined, { [CACHE_KEY_W]: CACHED_SNAPSHOT });
  const { w } = app;
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(300);

  assert.ok(row(w, "danil-labs"), "cached row shown initially");
  rejectInstalls(workerFailure("github_not_connected"));
  resolveStatus({ connected: false, status: null, login: null, avatar: null, avatar_data: null, version: null, install_url: INSTALLS.install_url });
  await sleep(300);

  assert.equal(row(w, "danil-labs"), null, "installations cleared once status reports disconnected");
  assert.equal(w.document.querySelector('[role="alert"]'), null, "speculative installations failure is ignored when disconnected");
  const persisted = JSON.parse(w.localStorage.getItem(CACHE_KEY_W) ?? "null");
  assert.equal(persisted?.status?.connected, false);
  assert.equal(persisted?.installs, null);
  assert.deepEqual(app.failures, []);
});

test("disconnect clears the cached entry for the workspace", async () => {
  const e = engine();
  e.table["plugin:dialog|message"] = () => "Ok";
  const app = await boot("listo", "github-account-disconnect-cache", { ...BASE, ...e.table }, undefined, { [CACHE_KEY_W]: CACHED_SNAPSHOT });
  const { w } = app;
  w.dispatchEvent(new w.CustomEvent("harness:open-settings", { detail: "fuentes" }));
  await sleep(500);
  assert.ok(w.localStorage.getItem(CACHE_KEY_W), "cache exists before disconnect");

  buttonIn(card(w), "Más acciones de GitHub").dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  await sleep(80);
  assert.ok(menuItem(w, "Desconectar"));
  menuItem(w, "Desconectar").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await sleep(300);

  assert.ok(e.calls.some((c) => c.command === "github_account_disconnect"));
  assert.equal(w.localStorage.getItem(CACHE_KEY_W), null, "cache entry deleted on disconnect");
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
