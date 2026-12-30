/**
 * «Agregar proyecto» enseña GitHub recién conectado sin esperar a un agente: `list_git_hosts` solo lee la
 * caché del motor, así que el selector pide la cuenta con `check_git_host`. Contra la app construida (`dist/`).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";

globalThis.BroadcastChannel = class extends EventTarget {
  postMessage() {}
  close() {}
};

const W = { id: "w", name: "Danil", context_root: null };
const BASE = {
  window_ready: null, window_vitals: null, setup_required: false,
  list_providers: [], list_projects: [], list_sources: [], list_live_sessions: [], list_live_turns: [], list_surfaces: [],
  set_active_workspace: null,
  list_workspaces: { workspaces: [W], active: "w" },
  workspaces_startup: { workspaces: [W], active: "w" },
  check_environment: () => ({ githubCli: null }),
  list_project_repositories: [],
  service_poll: { cursor: 0, gap: false, replay: false, runtime: "test-service", reset: false },
};
const host = (connected) => ({
  id: "github", name: "GitHub", summary: { clave: "providers.github.summary" },
  vocabulary: { change: { clave: "providers.github.change" }, change_short: { clave: "providers.github.change_short" }, change_prefix: "#", checks: { clave: "providers.github.checks" } },
  connected, fields: [], select_area: true,
});
const ACCOUNT = { identity: { user: "octo-dev", name: "Octo" }, selected_areas: [{ key: "acme" }] };
const notConnected = { what: { clave: "providers.error.not_connected", datos: { name: "GitHub" } }, detail: "sin conexión guardada" };

async function open(name, check, listed = null) {
  const checks = [];
  const app = await boot("listo", name, {
    ...BASE,
    list_git_hosts: () => [host(listed)],
    check_git_host: (args) => { checks.push(args); return check(); },
    git_host_areas: () => [{ key: "acme", name: "acme" }],
    git_host_projects: () => [{ name: "app", slug: "app", clone_url: "https://github.com/acme/app.git" }],
  });
  await sleep(150);
  const { document } = app.w;
  document.querySelector("[data-tasks-add-trigger], [data-tasks-add]")?.click();
  await sleep(80);
  const item = document.querySelector("[data-add-menu-github]");
  assert.ok(item, "«Añadir desde GitHub» está en el menú de Tareas");
  item.click();
  await sleep(300);
  const dialog = () => document.querySelector('[role="dialog"]');
  return { ...app, checks, dialog, button: (label) => [...dialog().querySelectorAll("button")].find((b) => b.textContent.includes(label)) };
}

test("a freshly connected account lists its repositories although the engine cache is empty", async () => {
  const app = await open("add-github-empty-cache", () => host(ACCOUNT));
  assert.deepEqual(app.checks, [{ id: "github", scope: "w" }]);
  assert.ok(app.button("acme/app"), "los repositorios salen sin haber corrido un agente");
  assert.equal(app.dialog().querySelector("[data-github-missing]"), null);
  assert.deepEqual(app.failures, []);
});

test("an account already in the engine cache is not asked for again", async () => {
  const app = await open("add-github-warm-cache", () => assert.fail("no se pregunta"), ACCOUNT);
  assert.deepEqual(app.checks, []);
  assert.ok(app.button("acme/app"));
});

test("without GitHub it says so, opens Settings, and fills in after connecting when the window regains focus", async () => {
  let connected = false;
  const app = await open("add-github-missing", () => { if (connected) return host(ACCOUNT); throw notConnected; });
  assert.ok(app.dialog().querySelector("[data-github-missing]")?.textContent.includes("GitHub no está conectado"));
  assert.equal(app.dialog().querySelector('[role="alert"]'), null, "no tener GitHub no es un error");

  connected = true;
  app.w.dispatchEvent(new app.w.Event("focus"));
  await sleep(200);
  assert.ok(app.button("acme/app"), "al volver del navegador aparecen los repositorios");
  assert.equal(app.dialog().querySelector("[data-github-missing]"), null);
});

test("the connect button closes the dialog and opens source control settings", async () => {
  const app = await open("add-github-connect", () => { throw notConnected; });
  app.button("Conectar GitHub").click();
  await sleep(400);
  assert.equal(app.w.document.querySelector("[data-github-missing]"), null);
  assert.ok(app.w.document.querySelector("[data-github-account]"), "abre la conexión de GitHub");
});

test("a blocked workspace shows the engine's reason and still lets the person fix it", async () => {
  const app = await open("add-github-blocked", () => {
    throw { what: { clave: "providers.github.account.error.github_workspace_blocked" }, detail: "github_workspace_blocked" };
  });
  assert.ok(app.dialog().textContent.includes("Este workspace no tiene cuenta de GitHub"));
  assert.ok(app.button("Conectar GitHub"));
});

const machineOff = { code: "machine_off", detail: "machine_off" };

test("a sleeping machine fills in the repositories when it wakes, without sending a message", async () => {
  let awake = false;
  const actions = [];
  const app = await open("add-github-asleep", () => { if (awake) return host(ACCOUNT); throw machineOff; });
  assert.equal(app.button("acme/app"), undefined, "dormida todavía no contesta");
  app.w.addEventListener("harness:machine-action", () => actions.push("wake"));
  app.w.dispatchEvent(new app.w.Event("harness:service-resync"));
  await sleep(200);
  assert.equal(app.button("acme/app"), undefined, "un aviso con la máquina dormida no inventa repositorios");
  assert.deepEqual(actions, [], "encenderla se pide una vez, al abrir");
  awake = true;
  app.w.dispatchEvent(new app.w.Event("harness:service-resync"));
  await sleep(200);
  assert.ok(app.button("acme/app"), "al despertar salen los repositorios");
  assert.equal(app.dialog().querySelector("[data-github-missing]"), null);
  assert.equal(app.dialog().querySelector('[role="alert"]'), null, "el fallo de antes ya no se enseña");
});
