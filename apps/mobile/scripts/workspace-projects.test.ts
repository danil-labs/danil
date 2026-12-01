/**
 * Workspace Projects (`Proyectos`) and Tasks view rules (`src/lib/workspaceProjects.ts`):
 * - Tolerant parsing for `/v1/workspaces/:id/projects` and `workspace_projects_v1`
 * - Project tasks never spill into the standalone `Tareas` list
 * - Tasks filter keeps Grouping (`Agrupar`) and Ordering (`Ordenar`) only (no folder/agent filters)
 *
 *   node --test apps/mobile/scripts/workspace-projects.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  WORKSPACE_PROJECTS_FEATURE,
  isProjectTask,
  mergeWorkspaceProjects,
  parseWorkspaceProject,
  parseWorkspaceProjects,
  projectTasksOf,
  readEngineWorkspaceProjects,
  sanitizeTasksView,
  standaloneTasks,
  workspaceProjectsPath,
} from "../src/lib/workspaceProjects.ts";

test("workspaceProjectsPath solo acepta ids numéricos de cuenta", () => {
  assert.equal(workspaceProjectsPath("42"), "workspaces/42/projects");
  assert.equal(workspaceProjectsPath("ws_abc"), null);
  assert.equal(workspaceProjectsPath("0"), null);
});

test("parseWorkspaceProjects tolera snake_case, camelCase y campos opcionales", () => {
  const parsed = parseWorkspaceProjects({
    projects: [
      { id: "p1", name: "Checkout", folder_ids: ["repo-a", "repo-a"], bot_names: ["architect"], task_ids: ["t1"] },
      { id: "p2", name: "Docs", folderIds: ["repo-b"], bots: [{ name: "qa" }], tasks: [{ id: "t2" }], description: "Guías" },
      { id: "", name: "Ignorado" },
    ],
  });
  assert.deepEqual(parsed, [
    { id: "p1", name: "Checkout", folderIds: ["repo-a"], botNames: ["architect"], taskIds: ["t1"] },
    { id: "p2", name: "Docs", description: "Guías", folderIds: ["repo-b"], botNames: ["qa"], taskIds: ["t2"] },
  ]);
  assert.equal(parseWorkspaceProjects({ other: true }), null);
  assert.deepEqual(parseWorkspaceProject({ project: { id: "p3", name: "API" } }), {
    id: "p3",
    name: "API",
    folderIds: [],
    botNames: [],
    taskIds: [],
  });
});

test("las tareas de Proyectos no se filtran hacia la lista suelta de Tareas", () => {
  const projects = [
    { id: "prj_1", name: "Checkout", folderIds: ["f1"], botNames: ["architect"], taskIds: ["t_by_list", "vm/t_by_key"] },
  ];
  const tasks = [
    { id: "t_standalone", host: "vm", folder: "f1" },
    { id: "t_by_list", host: "vm", folder: "f1" },
    { id: "t_by_key", host: "vm", folder: "f1" },
    { id: "t_by_field", host: "vm", folder: "f1", workspace_project_id: "prj_1" },
    { id: "t_by_legacy_field", host: "vm", folder: "f1", project_id: "prj_1" },
  ];
  assert.equal(isProjectTask(tasks[0], projects), false);
  assert.equal(isProjectTask(tasks[1], projects), true);
  assert.equal(isProjectTask(tasks[2], projects), true);
  assert.equal(isProjectTask(tasks[3], projects), true);
  assert.equal(isProjectTask(tasks[4], projects), true);
  assert.deepEqual(
    standaloneTasks(tasks, projects).map((t) => t.id),
    ["t_standalone"],
    "solo la tarea suelta aparece en Tareas",
  );
  assert.deepEqual(
    projectTasksOf(projects[0], tasks).map((t) => t.id),
    ["t_by_list", "t_by_key", "t_by_field", "t_by_legacy_field"],
    "las cuatro tareas del proyecto viven dentro de su vista de Proyecto",
  );
});

test("mergeWorkspaceProjects combina remotos y locales sin perder tareas locales", () => {
  const merged = mergeWorkspaceProjects(
    [{ id: "prj_1", name: "App", folderIds: ["f1"], botNames: [], taskIds: ["t1"] }],
    [
      { id: "prj_1", name: "App", folderIds: ["f2"], botNames: ["qa"], taskIds: ["t2"] },
      { id: "prj_local", name: "Local", folderIds: [], botNames: [], taskIds: [] },
    ],
  );
  assert.deepEqual(merged, [
    { id: "prj_1", name: "App", folderIds: ["f1", "f2"], botNames: ["qa"], taskIds: ["t1", "t2"] },
    { id: "prj_local", name: "Local", folderIds: [], botNames: [], taskIds: [] },
  ]);
});

test("readEngineWorkspaceProjects cae limpiamente a null sin workspace_projects_v1 o sin comando en lista cerrada", async () => {
  let called = 0;
  const oldHost = {
    power: () => "on" as const,
    features: () => [] as readonly string[],
    call: async () => {
      called += 1;
      return { value: [], cachedAt: null };
    },
  };
  assert.equal(await readEngineWorkspaceProjects(oldHost, "w1"), null);
  assert.equal(called, 0);

  const capableHost = {
    power: () => "on" as const,
    features: () => [WORKSPACE_PROJECTS_FEATURE],
    call: async () => {
      called += 1;
      return { value: [], cachedAt: null };
    },
  };
  // `list_workspace_projects` is not in the closed APP_COMMANDS list yet -> falls back gracefully without error.
  assert.equal(await readEngineWorkspaceProjects(capableHost, "w1"), null);
});

test("sanitizeTasksView conserva solo Agrupar y Ordenar y elimina filtros heredados de carpeta o agente", () => {
  const clean = sanitizeTasksView({
    folders: ["vm/f1", "vm/f2"],
    agent: "architect",
    group: "status",
    sort: "recent",
  });
  assert.deepEqual(clean, {
    folders: [],
    agent: null,
    group: "status",
    sort: "recent",
  });
});
