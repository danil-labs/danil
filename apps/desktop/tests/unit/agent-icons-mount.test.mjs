import assert from "node:assert/strict";
import test from "node:test";
import { until } from "../helpers/desktop-account.mjs";
import { sleep } from "../helpers/jsdom-app.mjs";
import { boot as bootDesk, WITH_TASK } from "../helpers/mount-guard.mjs";

const failures = (app) => app.failures.filter((msg) => !msg.includes("Not implemented: HTMLCanvasElement"));
const profile = (icon) => ({ display_name: null, background: null, veil: 0.82, provider: null, model: null, effort: null, hidden: false, ...(icon === undefined ? {} : { icon }) });
const definition = (name, over = {}) => ({
  name, description: `Agente ${name}`, instructions: "", tools: [], model: null, origin: `.agents/agents/${name}/agent.md`,
  folder: null, providers: ["codex"], own: true, own_scope: { kind: "workspace" }, level: "workspace", ...over,
});

/**
 * Los cinco casos del tech-lead (Anexo A) más un `icon` desconocido. El motor manda `icon`
 * (`extensions.danil.icon` de su `agent.json`) en `list_agents`, `list_agent_profiles` y
 * `list_machine_agents`; el front solo lo pinta o pinta el respaldo.
 */
const AGENTS = {
  revisor: { def: definition("revisor", { own: false, own_scope: null, level: "repo", origin: "/repo/.agents/agents/revisor/agent.md" }), icon: "comet" },
  planner: { def: definition("planner", { own_scope: { kind: "project", id: "p" }, level: "project" }), icon: "cloud" },
  asistente: { def: definition("asistente"), icon: "heart" },
  vendedor: { def: definition("vendedor", { package: "business" }), icon: "bubble" },
  mio: { def: definition("mio"), icon: undefined },
  raro: { def: definition("raro"), icon: "ventas" },
};

function scenario({ writable }) {
  const writes = [];
  const saves = [];
  const icons = Object.fromEntries(Object.entries(AGENTS).map(([name, a]) => [name, a.icon]));
  // `mio` trae una cara del almacén de antes (`profile.json` → `body`): el front no la lee ni la reenvía.
  const profiles = () => Object.fromEntries(Object.keys(AGENTS).map((name) => [name, { ...profile(icons[name]), ...(name === "mio" ? { body: "moon" } : {}) }]));
  const responses = {
    ...WITH_TASK,
    machine_list: [{ id: "local", local: true, active: true, on: true, hosts: true, features: writable ? ["agent_icon_v1"] : [] }],
    list_projects: [{ id: "p", name: "Proyecto", node: null, sources: [] }],
    list_agents: () => ({ agents: Object.values(AGENTS).map((a) => ({ ...a.def, icon: icons[a.def.name] })), rechazados: [] }),
    list_agent_status: Object.keys(AGENTS).map((name) => ({ name, status: "awake", minutes_since_last_turn: 1, live_tasks: 0 })),
    list_agent_profiles: () => profiles(),
    list_machine_agents: () => ({
      own: Object.values(AGENTS).filter((a) => a.def.own).map((a) => ({ agent: { ...a.def, icon: icons[a.def.name] }, profile: profile(icons[a.def.name]), folders: ["/repo"] })),
      repository: [{ agent: { ...AGENTS.revisor.def, icon: icons.revisor }, profile: profile(icons.revisor), folders: ["p"] }],
    }),
    save_agent_profile: (args) => {
      saves.push(args);
      return profile(icons[args.name]);
    },
    set_agent_icon: (args, options) => {
      writes.push({ ...args, machine: options?.headers?.["x-terminus-machine"] });
      icons[args.name] = args.icon;
      return { ...AGENTS[args.name].def, icon: args.icon };
    },
    keep_awake_status: { mode: "agent", active: false, supported: true },
    telegram_status: { token_saved: false, bot_username: null, enabled: false, paired_chats: 0, pairing: null, topics_enabled: false, topics: 0 },
    handler_action: () => ({ handlers: [] }),
  };
  return { writes, saves, responses };
}

/** Lo que pinta el avatar dentro de `root`: su id, y si es una cara o un astro. */
const painted = (root) => {
  const face = root?.querySelector(".astro-face");
  if (!face) return null;
  const svg = face.querySelector("svg");
  return { icon: face.dataset.agentIcon, face: svg?.dataset.agentFace ?? null, astro: svg?.getAttribute("viewBox") === "0 0 64 64" };
};

async function openSettingsAgents(doc) {
  doc.querySelector('button[aria-label="Configuración"]')?.click();
  assert.ok(await until(() => doc.getElementById("cfg-tab-agents-skills")), "settings dialog opens");
  doc.getElementById("cfg-tab-agents-skills").click();
}

async function openProfile(doc, name) {
  doc.querySelector('[data-rail-section="agents"][data-collapsed="true"] [data-rail-section-toggle="agents"]')?.click();
  const entry = () => doc.querySelector(`[data-rail-section="agents"] [data-dock-agent="${name}"]`);
  assert.ok(await until(() => entry()), `the dock lists ${name}`);
  entry().click();
  const header = () => doc.querySelector("[data-agent-page] header");
  assert.ok(await until(() => header()?.textContent.includes(name)), `${name}'s page opens`);
  header().querySelector('button[aria-label="Configuración del agente"]').click();
  const view = () => doc.querySelector('button[aria-label="Volver a la conversación"]')?.parentElement.parentElement;
  assert.ok(await until(() => view()?.querySelector("span.font-mono")?.textContent.trim() === name && view().querySelector("[data-icon-picker]")), `${name}'s view opens`);
  return view;
}

test("every kind of agent paints the icon it declares, the same in every surface; an unknown icon gets the fallback", async (t) => {
  const { responses } = scenario({ writable: true });
  const app = await bootDesk("listo", "agent-icons-kinds", responses);
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const doc = app.w.document;
  // La tira del riel y el dock: los agentes del contexto sin proyecto (los del workspace).
  for (const name of ["asistente", "vendedor"]) assert.ok(await until(() => painted(doc.querySelector(`[data-dock-agent-pill="${name}"]`))?.face === AGENTS[name].icon), `${name}: strip`);
  const fallback = painted(doc.querySelector('[data-dock-agent-pill="raro"]'));
  assert.ok(fallback?.astro && !fallback.face && fallback.icon !== "ventas", "an icon the library does not know gets the fallback");
  assert.ok(painted(doc.querySelector('[data-dock-agent-pill="mio"]'))?.astro, "an agent without an icon gets the fallback");
  // La vista de la carpeta: los de su repo y los instalados en ese proyecto, con el mismo componente.
  for (let i = 0; i < 80 && !doc.querySelector('[data-folder-group="p"] [data-folder-open]'); i++) await sleep(25);
  doc.querySelector('[data-folder-group="p"] [data-folder-open]').click();
  await sleep(120);
  const tab = [...doc.querySelectorAll('[role="tab"]')].find((el) => el.textContent.trim() === "Agentes");
  tab.dispatchEvent(new app.w.MouseEvent("mousedown", { bubbles: true, button: 0 }));
  tab.click();
  const inFolder = (name) => [...doc.querySelectorAll("li > button")].find((b) => b.querySelector(".astro-face") && b.textContent.trim().startsWith(name));
  assert.ok(await until(() => painted(inFolder("revisor"))?.icon === "comet"), "repo agent: the folder's agents");
  assert.ok(await until(() => painted(inFolder("planner"))?.face === "cloud"), "project agent: the folder's agents");
  // Configuración › Agentes y skills: los del workspace y los de paquete.
  await openSettingsAgents(doc);
  const row = (name) => doc.querySelector(`[aria-labelledby="agents-own"] [data-agent-entry="${name}"]`);
  for (const name of ["asistente", "vendedor"]) assert.ok(await until(() => painted(row(name))?.face === AGENTS[name].icon), `${name}: Settings`);
  assert.equal(painted(row("raro"))?.icon, fallback.icon, "the same fallback in Settings");
  assert.deepEqual(failures(app), []);
});

test("a package agent's picker is locked with its reason; an agent the user made saves its icon through the engine command", async (t) => {
  const { writes, saves, responses } = scenario({ writable: true });
  const app = await bootDesk("listo", "agent-icons-picker", responses);
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const doc = app.w.document;

  let view = await openProfile(doc, "vendedor");
  assert.equal(painted(view())?.face, "bubble", "the package agent's view paints its declared face");
  assert.ok(view().querySelector("[data-icon-picker][data-icon-locked]"), "its picker is locked");
  assert.ok([...view().querySelectorAll("[data-icon-option]")].every((b) => b.disabled), "no option can be chosen");
  assert.match(view().querySelector("[data-icon-locked-reason]").textContent, /viene del paquete Danil Business; su ícono lo define el paquete/);
  view().querySelector('[data-icon-option="heart"]').click();
  await sleep(100);
  assert.equal(writes.length, 0, "nothing is written for a package agent");
  view().querySelector('button[aria-label="Volver a la conversación"]').click();
  await sleep(100);

  view = await openProfile(doc, "mio");
  assert.ok(painted(view())?.astro, "the user's agent starts with the fallback");
  assert.equal(view().querySelector("[data-icon-locked-reason]"), null, "its picker is open");
  assert.equal(view().querySelector('[aria-pressed="true"][data-icon-option]'), null, "nothing declared: no option is marked");
  view().querySelector('[data-icon-option="blossom"]').click();
  assert.ok(await until(() => writes.length === 1), "the pick goes to the engine");
  assert.deepEqual({ name: writes[0].name, icon: writes[0].icon }, { name: "mio", icon: "blossom" }, "set_agent_icon writes the declaration, nothing else");
  assert.ok(await until(() => painted(view())?.face === "blossom"), "the view paints what the engine now returns");
  assert.ok(await until(() => painted(doc.querySelector('[data-dock-agent="mio"]'))?.face === "blossom"), "and so does the dock");
  assert.equal(view().querySelector('[data-icon-option="blossom"]').getAttribute("aria-pressed"), "true");

  // Guardar el nombre visible no reenvía la cara del almacén de antes: `body` va siempre en `null`.
  const nameInput = view().querySelector('input[placeholder="mio"]');
  nameInput.value = "Mío";
  nameInput.dispatchEvent(new app.w.Event("input", { bubbles: true }));
  nameInput.dispatchEvent(new app.w.Event("change", { bubbles: true }));
  assert.ok(await until(() => saves.length === 1), "the display name is saved");
  assert.equal(saves[0].displayName, "Mío");
  assert.equal(saves[0].body, null, "save_agent_profile never carries a body");
  assert.deepEqual(failures(app), []);
});

test("an engine that does not announce agent_icon_v1 leaves the picker locked until it updates", async (t) => {
  const { writes, responses } = scenario({ writable: false });
  const app = await bootDesk("listo", "agent-icons-old-engine", responses);
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const doc = app.w.document;
  const view = await openProfile(doc, "mio");
  assert.match(view().querySelector("[data-icon-locked-reason]")?.textContent ?? "", /Disponible cuando la máquina se actualice/);
  view().querySelector('[data-icon-option="blossom"]').click();
  await sleep(100);
  assert.equal(writes.length, 0, "no write and no other store");
  assert.deepEqual(failures(app), []);
});

test("the same name in two levels: the dock shows the icon, name and visibility of the agent that wins in the context, not the first profile with that name", async (t) => {
  const declaration = (name, extra) => ({ ...definition(name), own: false, own_scope: null, level: "repo", ...extra });
  const WORKSPACE = [declaration("ventas", { own: true, own_scope: { kind: "workspace" }, level: "workspace", package: "business" })];
  const REPO_A = [declaration("ventas", {}), declaration("oculto", {})];
  const sessions = (id) => ({ id, title: `Tarea ${id}`, last_message: "", provider: "codex", model: "gpt-5.6", refs: [], updated_at: 0, turns: 1, parent: null, esperando: false });
  const app = await bootDesk("listo", "agent-icons-two-levels", {
    ...WITH_TASK,
    list_projects: [
      { id: "A", name: "Carpeta A", node: null, kind: "folder", working_directory: "/lab/a", sources: [] },
      { id: "B", name: "Carpeta B", node: null, kind: "folder", working_directory: "/lab/b", sources: [] },
    ],
    list_live_sessions: ({ project }) => (project === "A" ? [sessions("ta")] : project === "B" ? [sessions("tb")] : []),
    list_agents: ({ project }) => ({ agents: project === "A" ? [...REPO_A, ...WORKSPACE] : WORKSPACE, rechazados: [] }),
    list_agent_status: [],
    // Como el motor: el perfil de un nombre es el del agente que gana en esa carpeta.
    // Cada carpeta da el perfil del agente que gana ahí: nombre visible, ícono y si está oculto.
    list_agent_profiles: ({ project }) => ({
      ventas: project === "A" ? { ...profile("comet"), display_name: "Ventas del repo" } : { ...profile("bubble"), display_name: "Ventas Business" },
      oculto: { ...profile("heart"), hidden: true },
    }),
    keep_awake_status: { mode: "agent", active: false, supported: true },
  });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const doc = app.w.document;
  const card = () => doc.querySelector('[data-dock-agent="ventas"]');
  const open = async (folder) => {
    assert.ok(await until(() => doc.querySelector(`[data-folder-group="${folder}"] [data-folder-open]`)), `folder ${folder} has its header`);
    doc.querySelector(`[data-folder-group="${folder}"] [data-folder-open]`).click();
  };
  assert.ok(await until(() => card() || doc.querySelector("[data-dock-agent-pill]")), "the agents section renders");
  if (!card()) doc.querySelector("[data-dock-agent-pill]")?.closest("[data-rail-section]")?.querySelector("[data-rail-section-toggle]")?.click();
  const label = () => card()?.getAttribute("aria-label") ?? "";
  assert.ok(await until(() => painted(card())?.face === "bubble"), "without a project: the workspace «ventas» and its face");
  assert.match(label(), /^Ventas Business/, "and its display name");
  await open("A");
  assert.ok(await until(() => card()?.querySelector("[data-dock-origin]")?.dataset.dockOrigin === "repo" && painted(card())?.icon === "comet"), `in A: its repo «ventas» and its own icon (${JSON.stringify(painted(card()))})`);
  assert.match(label(), /^Ventas del repo/, "in A: the repo agent's display name, not the workspace one");
  await sleep(200);
  assert.equal(doc.querySelector('[data-dock-agent="oculto"]'), null, "in A: a repo agent hidden in its profile stays off the dock");
  await open("B");
  assert.ok(await until(() => painted(card())?.face === "bubble"), "in B: back to the workspace «ventas»");
  assert.match(label(), /^Ventas Business/);
  assert.deepEqual(failures(app), []);
});
