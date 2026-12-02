/**
 * Workspace Projects (`Proyectos`) and Tasks view rules (`src/lib/workspaceProjects.ts`):
 * - Tolerant parsing for `/v1/workspaces/:id/projects` and `workspace_projects_v1`
 * - Icon, color, and small 96x96 image data URL validation (`<= 64 KB`), no bots required
 * - Searchable folder filtering & single-folder workdir fallback (`projectTargetFolder`)
 * - Project tasks never spill into the standalone `Tareas` list
 * - Tasks filter keeps Grouping (`Agrupar`) and Ordering (`Ordenar`) only (no folder/agent filters)
 *
 *   node --test apps/mobile/scripts/workspace-projects.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_PROJECT_COLOR,
  DEFAULT_PROJECT_ICON,
  PROJECT_COLOR_PALETTE,
  PROJECT_ICON_IDS,
  PROJECT_ICON_IMAGE_MAX_BYTES,
  filterFoldersByQuery,
  isValidProjectIconImage,
  normalizeProjectColor,
  normalizeProjectIcon,
  squareCropRect,
} from "@terminus/design";
import {
  WORKSPACE_PROJECTS_FEATURE,
  isProjectTask,
  mergeWorkspaceProjects,
  parseWorkspaceProject,
  parseWorkspaceProjects,
  projectTargetFolder,
  projectTasksOf,
  readEngineWorkspaceProjects,
  sanitizeTasksView,
  standaloneTasks,
  workspaceProjectPath,
  workspaceProjectsPath,
} from "../src/lib/workspaceProjects.ts";

test("workspaceProjectsPath y workspaceProjectPath solo aceptan ids numéricos de cuenta", () => {
  assert.equal(workspaceProjectsPath("42"), "workspaces/42/projects");
  assert.equal(workspaceProjectPath("42", "prj_1"), "workspaces/42/projects/prj_1");
  assert.equal(workspaceProjectsPath("ws_abc"), null);
  assert.equal(workspaceProjectsPath("0"), null);
  assert.equal(workspaceProjectPath("42", "   "), null);
});

test("catálogo de íconos, colores e imagen pequeña (<= 64 KB) valida correctamente", () => {
  assert.ok(PROJECT_ICON_IDS.length >= 20 && PROJECT_ICON_IDS.length <= 24);
  assert.ok(PROJECT_COLOR_PALETTE.length >= 10 && PROJECT_COLOR_PALETTE.length <= 12);
  assert.equal(normalizeProjectIcon("rocket"), "rocket");
  assert.equal(normalizeProjectIcon("not-an-icon"), DEFAULT_PROJECT_ICON);
  assert.equal(normalizeProjectColor("#10b981"), "#10B981");
  assert.equal(normalizeProjectColor("red"), DEFAULT_PROJECT_COLOR);

  const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
  assert.equal(isValidProjectIconImage(tinyPng), true);
  assert.equal(isValidProjectIconImage("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), false);
  const oversized = `data:image/png;base64,${"A".repeat(Math.ceil(((PROJECT_ICON_IMAGE_MAX_BYTES + 128) * 4) / 3))}`;
  assert.equal(isValidProjectIconImage(oversized), false);

  assert.deepEqual(squareCropRect(400, 200), { sx: 100, sy: 0, size: 200 });
  assert.deepEqual(squareCropRect(200, 400), { sx: 0, sy: 100, size: 200 });
});

test("parseWorkspaceProjects tolera snake_case, camelCase, icon/color/icon_image y no exige bots", () => {
  const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
  const parsed = parseWorkspaceProjects({
    projects: [
      {
        id: "p1",
        name: "Checkout",
        icon: "rocket",
        color: "#10b981",
        icon_image: tinyPng,
        folder_ids: ["repo-a", "repo-a"],
        session_id: "t1",
        session_folder: "repo-a",
        task_ids: ["t1"],
      },
      {
        id: "p2",
        name: "Docs",
        icon: "invalid-icon",
        color: "bad",
        folderIds: ["repo-b"],
        tasks: [{ id: "t2" }],
        description: "Guías",
      },
      { id: "", name: "Ignorado" },
    ],
  });
  assert.deepEqual(parsed, [
    {
      id: "p1",
      name: "Checkout",
      icon: "rocket",
      color: "#10B981",
      iconImage: tinyPng,
      folderIds: ["repo-a"],
      sessionId: "t1",
      sessionFolder: "repo-a",
      taskIds: ["t1"],
    },
    {
      id: "p2",
      name: "Docs",
      description: "Guías",
      icon: DEFAULT_PROJECT_ICON,
      color: DEFAULT_PROJECT_COLOR,
      folderIds: ["repo-b"],
      taskIds: ["t2"],
    },
  ]);
  assert.equal(parseWorkspaceProjects({ other: true }), null);
  assert.deepEqual(parseWorkspaceProject({ project: { id: "p3", name: "API" } }), {
    id: "p3",
    name: "API",
    icon: DEFAULT_PROJECT_ICON,
    color: DEFAULT_PROJECT_COLOR,
    folderIds: [],
    taskIds: [],
  });
});

test("projectTargetFolder usa el respaldo de carpeta única cuando hay 1 carpeta y raíz del workspace en otro caso", () => {
  assert.equal(projectTargetFolder({ folderIds: ["repo-a"] }), "repo-a");
  assert.equal(projectTargetFolder({ folderIds: [] }), "");
  assert.equal(projectTargetFolder({ folderIds: ["repo-a", "repo-b"] }), "");
});

test("filterFoldersByQuery filtra instantáneamente sin acentos ni mayúsculas", () => {
  const folders = [
    { id: "f1", name: "Administración Web", working_directory: "/code/admin" },
    { id: "f2", name: "Core API", working_directory: "/code/api" },
    { id: "f3", name: "Docs", working_directory: "/notes/guias" },
  ];
  assert.deepEqual(
    filterFoldersByQuery(folders, "administracion").map((f) => f.id),
    ["f1"],
  );
  assert.deepEqual(
    filterFoldersByQuery(folders, "guias").map((f) => f.id),
    ["f3"],
  );
  assert.deepEqual(
    filterFoldersByQuery(folders, "").map((f) => f.id),
    ["f1", "f2", "f3"],
  );
});

test("las tareas de Proyectos no se filtran hacia la lista suelta de Tareas", () => {
  const projects = [
    {
      id: "prj_1",
      name: "Checkout",
      icon: "rocket" as const,
      color: "#6366F1",
      folderIds: ["f1"],
      sessionId: "t_session",
      taskIds: ["t_by_list", "vm/t_by_key"],
    },
  ];
  const tasks = [
    { id: "t_standalone", host: "vm", folder: "f1" },
    { id: "t_session", host: "vm", folder: "f1" },
    { id: "t_by_list", host: "vm", folder: "f1" },
    { id: "t_by_key", host: "vm", folder: "f1" },
    { id: "t_by_field", host: "vm", folder: "f1", workspace_project_id: "prj_1" },
    { id: "t_by_legacy_field", host: "vm", folder: "f1", project_id: "prj_1" },
    { id: "t_orphan", host: "vm", folder: "f1", workspace_project_id: "prj_deleted" },
  ];
  assert.equal(isProjectTask(tasks[0], projects), false);
  assert.equal(isProjectTask(tasks[1], projects), true);
  assert.equal(isProjectTask(tasks[2], projects), true);
  assert.equal(isProjectTask(tasks[3], projects), true);
  assert.equal(isProjectTask(tasks[4], projects), true);
  assert.equal(isProjectTask(tasks[5], projects), true);
  assert.equal(isProjectTask(tasks[6], projects), false);
  assert.equal(isProjectTask(tasks[4], []), false);
  assert.deepEqual(
    standaloneTasks(tasks, projects).map((t) => t.id),
    ["t_standalone", "t_orphan"],
    "solo la tarea suelta y cualquier tarea cuyo proyecto ya no existe aparecen en Tareas",
  );
  assert.deepEqual(
    standaloneTasks(tasks, []).map((t) => t.id),
    tasks.map((t) => t.id),
    "si no hay proyectos cargados, ninguna tarea se oculta",
  );
  assert.deepEqual(
    projectTasksOf(projects[0], tasks).map((t) => t.id),
    ["t_session", "t_by_list", "t_by_key", "t_by_field", "t_by_legacy_field"],
    "las tareas del proyecto viven dentro de su vista de Proyecto",
  );
});

test("mergeWorkspaceProjects combina remotos y locales conservando ediciones recientes y tareas locales", () => {
  const merged = mergeWorkspaceProjects(
    [{ id: "prj_1", name: "App", icon: "layers", color: "#6366F1", folderIds: ["f1"], taskIds: ["t1"], updatedAt: 100 }],
    [
      { id: "prj_1", name: "App Core", icon: "rocket", color: "#10B981", folderIds: ["f1", "f2"], taskIds: ["t2"], updatedAt: 200 },
      { id: "prj_local", name: "Local", icon: "code-2", color: "#3B82F6", folderIds: [], taskIds: [] },
    ],
  );
  assert.deepEqual(merged, [
    {
      id: "prj_1",
      name: "App Core",
      icon: "rocket",
      color: "#10B981",
      iconImage: null,
      folderIds: ["f1", "f2"],
      taskIds: ["t1", "t2"],
      updatedAt: 200,
    },
    { id: "prj_local", name: "Local", icon: "code-2", color: "#3B82F6", folderIds: [], taskIds: [] },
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
  assert.equal(await readEngineWorkspaceProjects(capableHost, "w1"), null);
});

test("sanitizeTasksView conserva solo Agrupar y Ordenar y elimina filtros heredados de carpeta o agente", async () => {
  const { GROUPINGS, applySidebarView, groupLabel, groupingLabel } = await import("@terminus/tasks");
  assert.deepEqual([...GROUPINGS], ["none", "folder", "status", "agent", "provider", "machine"]);
  assert.equal(groupingLabel("es", "agent"), "Por Danil Bot");
  assert.equal(groupingLabel("es", "provider"), "Por proveedor IA");
  assert.equal(groupingLabel("en", "agent"), "By Danil Bot");
  assert.equal(groupingLabel("en", "provider"), "By AI provider");

  const clean = sanitizeTasksView({
    folders: ["vm/f1", "vm/f2"],
    agent: "architect",
    group: "agent",
    sort: "recent",
  });
  assert.deepEqual(clean, {
    folders: [],
    agent: null,
    group: "agent",
    sort: "recent",
  });

  const cleanProvider = sanitizeTasksView({
    folders: ["vm/f1"],
    agent: "qa",
    group: "provider",
    sort: "status",
  });
  assert.deepEqual(cleanProvider, {
    folders: [],
    agent: null,
    group: "provider",
    sort: "status",
  });

  const sample = [
    { id: "t1", agent: "qa", provider: "claude", esperando: false },
    { id: "t2", agent: null, provider: "codex", esperando: false },
    { id: "t3", agent: "QA", provider: "", esperando: false },
  ];
  const byBot = applySidebarView(sample, clean, { live: [], approving: [] });
  assert.deepEqual(
    byBot.map((g) => [groupLabel("es", g, (id) => id, (id) => id, (n) => (n.toLowerCase() === "qa" ? "QA Bot" : n)), g.tasks.map((t) => t.id)]),
    [
      ["QA Bot", ["t1", "t3"]],
      ["Sin Danil Bot", ["t2"]],
    ],
  );

  const byProvider = applySidebarView(sample, cleanProvider, { live: [], approving: [] });
  assert.deepEqual(
    byProvider.map((g) => [groupLabel("es", g, (id) => id), g.tasks.map((t) => t.id)]),
    [
      ["Claude Code", ["t1"]],
      ["Codex", ["t2"]],
      ["Sin proveedor IA", ["t3"]],
    ],
  );
});

test("edgeControlPlane.archiveWorkspaceProject llama a DELETE /v1/workspaces/:id/projects/:projectId con respaldo tolerante", async () => {
  const { edgeControlPlane } = await import("../src/lib/edge.ts");
  const seen: Array<{ url: string; method: string; session: string | null }> = [];
  const edge = edgeControlPlane(
    { origin: "https://edge.danil.ai", timeoutMs: 5000 },
    {
      context: () => "ctx_mob",
      organization: () => "org_1",
      fetch: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const headers = new Headers(init?.headers);
        seen.push({ url, method, session: headers.get("X-Danil-Session") });
        const echo = {
          "X-Danil-Session-Applied": "ctx_mob",
          "X-Danil-Session-Applied-Org": "org_1",
        };
        if (url.endsWith("/identity/csrf")) {
          return new Response(JSON.stringify({ csrf_token: "tok" }), { status: 200, headers: { ...echo, "Content-Type": "application/json" } });
        }
        if (url.endsWith("/prj_404")) {
          return new Response(JSON.stringify({ code: "not_found" }), { status: 404, headers: { ...echo, "Content-Type": "application/json" } });
        }
        return new Response(null, { status: 204, headers: echo });
      },
    },
  );

  assert.equal(await edge.archiveWorkspaceProject("42", "prj_9"), true);
  assert.equal(await edge.archiveWorkspaceProject("42", "prj_404"), false);
  assert.equal(await edge.archiveWorkspaceProject("local-ws", "prj_9"), false);
  assert.ok(
    seen.some(
      (call) =>
        call.method === "DELETE" &&
        call.url === "https://edge.danil.ai/v1/workspaces/42/projects/prj_9" &&
        call.session === "ctx_mob",
    ),
  );
});
