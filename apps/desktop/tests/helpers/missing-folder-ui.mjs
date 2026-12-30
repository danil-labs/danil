import assert from "node:assert/strict";
import { sleep, waitFor } from "./jsdom-app.mjs";
import { bootByFolder, TASK_AFTER_QUEUE } from "./mount-guard.mjs";

const workTreeCalls = [];
const deletedProjects = [];
const listAgentsProjects = [];

const makeAgent = (name, extra = {}) => ({
  name,
  description: `Bot ${name}`,
  instructions: "",
  tools: [],
  model: null,
  origin: extra.own === false ? "repo" : "workspace",
  folder: null,
  providers: ["codex"],
  own: true,
  own_scope: { kind: "workspace" },
  ...extra,
});

const agentsByProject = {
  "": [makeAgent("direccion", { own: true, own_scope: { kind: "workspace" } })],
  "git-ok": [makeAgent("bot-repo-vivo", { own: false, own_scope: null })],
  "folder-ok": [makeAgent("bot-carpeta-viva", { own: true, own_scope: { kind: "project", id: "folder-ok" } })],
  "folder-legacy": [makeAgent("bot-motor-viejo", { own: false, own_scope: null })],
  "remote-cloneable": [makeAgent("bot-clonable", { own: false, own_scope: null })],
  "missing-git": [makeAgent("bot-fantasma-git", { own: false, own_scope: null })],
  "missing-folder": [makeAgent("bot-fantasma-folder", { own: true, own_scope: { kind: "project", id: "missing-folder" } })],
};

const projects = [
  {
    id: "git-ok",
    name: "Repo vivo",
    kind: "git",
    working_directory: "/lab/repo-vivo",
    path_exists: true,
    sessions: 1,
    sources: [],
    portfolio: null,
  },
  {
    id: "folder-ok",
    name: "Clients",
    kind: "folder",
    working_directory: "/lab/clients",
    path_exists: true,
    sessions: 0,
    sources: [],
    portfolio: null,
  },
  {
    id: "folder-legacy",
    name: "Finance",
    kind: "folder",
    working_directory: "/lab/finance",
    sessions: 0,
    sources: [],
    portfolio: null,
  },
  {
    id: "remote-cloneable",
    name: "Clonable",
    kind: "git",
    materialized: false,
    path_exists: false,
    remote_url: "https://example.com/clonable.git",
    sessions: 0,
    sources: [],
    portfolio: null,
  },
  {
    id: "missing-git",
    name: "Repo borrado",
    kind: "git",
    working_directory: "/lab/gone-git",
    path_exists: false,
    sessions: 2,
    sources: [],
    portfolio: null,
  },
  {
    id: "missing-folder",
    name: "Carpeta borrada",
    kind: "folder",
    working_directory: "/lab/gone-folder",
    materialized: true,
    path_exists: false,
    sessions: 1,
    sources: [],
    portfolio: null,
  },
];

const row = (id, title) => ({
  ...TASK_AFTER_QUEUE.list_live_sessions[0],
  id,
  title,
});

const app = await bootByFolder("listo", "missing-folders-ui", {
  ...TASK_AFTER_QUEUE,
  list_projects: () => structuredClone(projects),
  list_live_sessions: ({ project }) => {
    if (project === "git-ok") return [row("t-git-ok", "Tarea en repo vivo")];
    if (project === "missing-git") return [row("t-missing-git", "Historial git borrado")];
    if (project === "missing-folder") return [row("t-missing-folder", "Historial carpeta borrada")];
    return [];
  },
  list_agents: (args) => {
    const project = args?.project ?? "";
    listAgentsProjects.push(project);
    return { agents: structuredClone(agentsByProject[project] ?? []) };
  },
  list_agent_status: () => [],
  list_agent_profiles: () => ({}),
  list_session_git: {},
  "plugin:dialog|open": () => "/lab/relocated-git",
  set_project_work_tree: (args) => {
    workTreeCalls.push(args);
    const target = projects.find((p) => p.id === args.id);
    if (target) {
      target.working_directory = args.dir;
      target.path_exists = true;
    }
    return {};
  },
  delete_project: (args) => {
    deletedProjects.push(args);
    const index = projects.findIndex((p) => p.id === args.id);
    if (index !== -1) projects.splice(index, 1);
    return {};
  },
});

try {
  const doc = app.w.document;

  // 0. Danil Bots: no solicita ni pinta bots de carpetas faltantes en disco (aunque tengan tareas),
  // pero conserva los bots del workspace y los de carpetas existentes, motor viejo y clonables.
  const botsToggle = doc.querySelector('[data-rail-section-toggle="agents"]');
  assert.ok(botsToggle, "sección Danil Bots presente en el riel");
  if (botsToggle.getAttribute("aria-expanded") !== "true") {
    botsToggle.click();
    await sleep(100);
  }
  for (let i = 0; i < 60 && !doc.querySelector('[data-dock-agent="direccion"]'); i++) await sleep(25);
  const visibleBots = () =>
    [...doc.querySelectorAll("[data-dock-agent]")].map((el) => el.getAttribute("data-dock-agent")).sort();
  assert.deepEqual(
    visibleBots(),
    ["bot-carpeta-viva", "bot-clonable", "bot-motor-viejo", "bot-repo-vivo", "direccion"],
    "Danil Bots conserva bots de workspace, carpetas existentes, motor viejo y clonables, y oculta los de carpetas faltantes",
  );
  assert.equal(
    listAgentsProjects.includes("missing-git"),
    false,
    "no se llama list_agents para repo git faltante en disco",
  );
  assert.equal(
    listAgentsProjects.includes("missing-folder"),
    false,
    "no se llama list_agents para carpeta sin git faltante en disco",
  );

  // 0b. Abrir una tarea histórica de una carpeta faltante conserva el historial y los bots del workspace
  // sin cargar ni mostrar los bots fantasma de esa carpeta.
  const missingTaskRow = doc.querySelector('[data-sesion="t-missing-folder"]');
  assert.ok(missingTaskRow, "tarea histórica de carpeta faltante presente antes de abrirla");
  missingTaskRow.click();
  await sleep(120);
  assert.deepEqual(
    visibleBots(),
    ["bot-carpeta-viva", "bot-clonable", "bot-motor-viejo", "bot-repo-vivo", "direccion"],
    "abrir tarea histórica de carpeta faltante mantiene bots de workspace/existentes y no muestra bots fantasma",
  );
  assert.equal(
    listAgentsProjects.includes("missing-folder"),
    false,
    "abrir tarea histórica de carpeta faltante no pide list_agents de esa carpeta",
  );

  // 1. TasksAddMenu (+ -> Iniciar sesión en): filtra faltantes (con y sin Git),
  // conserva carpetas sin Git existentes, motores viejos (undefined) y proyectos clonables (materialized: false).
  const addTrigger = doc.querySelector("[data-tasks-add]");
  assert.ok(addTrigger, "botón + de Tareas presente");
  addTrigger.click();
  const addMenu = await waitFor(() => doc.querySelector("[data-tasks-add-menu]"), { message: "menú + abierto" });
  const offeredIds = [...addMenu.querySelectorAll("[data-add-menu-folder-id]")].map((el) =>
    el.getAttribute("data-add-menu-folder-id"),
  );
  assert.deepEqual(
    offeredIds,
    ["git-ok", "folder-ok", "folder-legacy", "remote-cloneable"],
    "TasksAddMenu oculta missing-git y missing-folder y conserva existentes y clonables",
  );
  doc.dispatchEvent(new app.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await waitFor(() => !doc.querySelector("[data-tasks-add-menu]"), { message: "menú + cerrado tras Escape" });

  // 1b. ProjectPicker en el compositor de Nueva tarea también oculta carpetas faltantes.
  const newTaskBtn = doc.querySelector("[data-sidebar-new-task]");
  assert.ok(newTaskBtn, "botón Nueva tarea presente");
  newTaskBtn.click();
  const pickerTrigger = await waitFor(() => doc.querySelector('button[aria-label="Proyecto"]'), {
    message: "selector de proyecto del compositor presente",
  });
  pickerTrigger.click();
  await waitFor(
    () => doc.querySelector('[role="dialog"], [data-popper-positioner], [data-kb-popper]'),
    { message: "ProjectPicker abierto" },
  );
  const moreBtn = doc.querySelector("[data-more-projects]");
  if (moreBtn) {
    moreBtn.click();
    await waitFor(() => !doc.querySelector("[data-more-projects]"), { message: "más proyectos desplegados" });
  }
  const pickerText = doc.querySelector('[role="dialog"], [data-popper-positioner], [data-kb-popper]')?.textContent
    ?? doc.body.textContent;
  assert.ok(pickerText.includes("Clients"), "ProjectPicker conserva carpeta sin Git existente");
  assert.ok(pickerText.includes("Finance"), "ProjectPicker conserva carpeta de motor viejo");
  assert.ok(pickerText.includes("Clonable"), "ProjectPicker conserva proyecto clonable");
  const pickerRows = [...doc.querySelectorAll('[data-project-picker] ~ *, [data-kb-popper] button')].map((el) => el.textContent?.trim() ?? "");
  assert.equal(pickerRows.some((text) => text.includes("Repo borrado")), false, "ProjectPicker oculta repo faltante");
  assert.equal(pickerRows.some((text) => text.includes("Carpeta borrada")), false, "ProjectPicker oculta carpeta faltante");
  doc.dispatchEvent(new app.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await sleep(60);

  // 2. FolderGroupHeader: carpetas faltantes con historial conservan sus tareas,
  // muestran indicador «No encontrada en disco», ocultan Nueva tarea y ofrecen Ubicar carpeta y Quitar.
  assert.ok(doc.querySelector('[data-sesion="t-missing-git"]'), "se conserva el historial de la carpeta git faltante");
  assert.ok(doc.querySelector('[data-sesion="t-missing-folder"]'), "se conserva el historial de la carpeta sin git faltante");

  const okHeader = doc.querySelector('[data-folder-group="git-ok"]');
  assert.ok(okHeader, "cabecera de carpeta existente");
  assert.equal(okHeader.hasAttribute("data-folder-missing"), false);
  assert.ok(okHeader.querySelector('button[aria-label="Nueva tarea en Repo vivo"]'), "carpeta existente mantiene botón de nueva tarea");

  const missingGitHeader = doc.querySelector('[data-folder-group="missing-git"]');
  assert.ok(missingGitHeader, "cabecera de carpeta git faltante presente");
  assert.equal(missingGitHeader.hasAttribute("data-folder-missing"), true);
  assert.equal(missingGitHeader.hasAttribute("data-destino"), false, "carpeta faltante no acepta soltar tareas");
  assert.equal(
    missingGitHeader.querySelector("[data-folder-missing-label]")?.textContent?.trim(),
    "No encontrada en disco",
  );
  assert.equal(
    missingGitHeader.querySelector('button[aria-label="Nueva tarea en Repo borrado"]'),
    null,
    "carpeta faltante no ofrece botón de nueva tarea",
  );
  assert.ok(
    missingGitHeader.querySelector("[data-locate-folder-action]"),
    "carpeta faltante ofrece acción directa de Ubicar carpeta",
  );

  // Menú de cabecera en carpeta faltante: Ubicar carpeta + Quitar (sin Nuevo agente ni Cambiarle el nombre).
  const missingGitMenuBtn = missingGitHeader.querySelector('button[aria-haspopup="menu"]');
  assert.ok(missingGitMenuBtn);
  missingGitMenuBtn.click();
  await sleep(80);
  const locateItem = doc.querySelector("[data-locate-folder]");
  const removeItem = doc.querySelector("[data-remove-folder]");
  assert.equal(locateItem?.textContent?.trim(), "Ubicar carpeta");
  assert.equal(removeItem?.textContent?.trim(), "Quitar");
  const menuTexts = [...doc.querySelectorAll('[role="menu"] [role="menuitem"]')].map((el) => el.textContent?.trim());
  assert.deepEqual(menuTexts, ["Ubicar carpeta", "Quitar"]);

  // Ubicar carpeta invoca set_project_work_tree con la ruta elegida.
  locateItem.click();
  await sleep(120);
  assert.deepEqual(workTreeCalls, [{ id: "missing-git", dir: "/lab/relocated-git" }]);

  // Quitar carpeta faltante abre confirmación y llama delete_project.
  const missingFolderHeader = doc.querySelector('[data-folder-group="missing-folder"]');
  assert.ok(missingFolderHeader);
  missingFolderHeader.querySelector('button[aria-haspopup="menu"]').click();
  await sleep(80);
  doc.querySelector("[data-remove-folder]").click();
  await sleep(80);
  const confirmRemove = [...doc.querySelectorAll("button")].find(
    (el) => el.textContent?.trim() === "Quitar" && el.getAttribute("role") !== "menuitem",
  );
  assert.ok(confirmRemove, "botón de confirmación Quitar presente");
  confirmRemove.click();
  await sleep(120);
  assert.deepEqual(deletedProjects, [{ id: "missing-folder" }]);

  assert.deepEqual(app.failures, []);
  console.log("PASS: TasksAddMenu and FolderGroupHeader respect path_exists");
  process.exit(0);
} finally {
  app.w.close();
}
