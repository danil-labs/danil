import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  isWorkspaceProjectMissingError,
  sendMessageWithWorkspaceProject,
} from "../../../../packages/features/chat/src/queries/send-workspace-project.ts";
import {
  ensureWorkspaceProjectOnMachine,
  resolveOnlineWorkspaceProjectsMachine,
  syncWorkspaceProjectDeleteOnMachine,
  syncWorkspaceProjectUpdateOnMachine,
} from "../../../../packages/features/projects/src/queries/workspaceProjectsEngine.ts";
import { createWorkspaceProjectsStore } from "../../../../packages/features/projects/src/queries/workspaceProjectsStore.ts";
import {
  PUSH_RETRY_CEILING_MS,
  PUSH_RETRY_MAX_ATTEMPTS,
  createPushRetryTracker,
  isTerminalClientStatus,
  reconcileLocalProjectsWithRemote,
} from "../../../../packages/features/projects/src/queries/workspaceProjectsSync.ts";
import { readBootProjectsCount, writeBootProjectsCount } from "../../../../packages/session/src/rail-boot-hints.ts";
import {
  bareTaskRef,
  filterStandaloneSessions,
  isProjectOwnedTask,
  isValidWorkspaceProjectId,
  mergeWorkspaceProjects,
  normalizeTaskRef,
  parseWorkspaceProject,
  parseWorkspaceProjects,
  parseWorkspaceProjectsSnapshot,
  projectTargetFolder,
  workspaceProjectCreatePayload,
  workspaceProjectPath,
  workspaceProjectTaskPath,
  workspaceProjectUpdatePayload,
  workspaceProjectsPath,
  workspaceProjectsStorageKey,
} from "../../../../packages/platform-client/src/workspace-projects.ts";
import {
  deskEdgeWorkspaceProjects,
  webEdgeWorkspaceProjects,
} from "../../../../packages/session/src/workspace-projects.ts";
import { createWorkspaceProjectsActions } from "../../../../packages/shell/src/app/workspace-projects-actions.ts";
import {
  resolveInitialProjectMachineId,
  selectableProjectMachines,
} from "../../../../packages/shell/src/shell/project-machine.ts";
import { createActiveView } from "../../../../packages/ui/src/lib/activeView.ts";
import {
  base64DecodedBytes,
  DEFAULT_PROJECT_COLOR,
  DEFAULT_PROJECT_ICON,
  filterFoldersByQuery,
  isProjectColorHex,
  isProjectIconId,
  isValidProjectIconImage,
  normalizeProjectColor,
  normalizeProjectIcon,
  normalizeProjectIconImage,
  PROJECT_COLOR_PALETTE,
  PROJECT_ICON_IDS,
  PROJECT_ICON_IMAGE_MAX_BYTES,
  PROJECT_ICON_IMAGE_SIZE,
  projectColorTint,
  squareCropRect,
} from "../../../../packages/ui/src/projectIcons.ts";

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

test("project icon catalog and color palette expose curated standard Lucide icons and hex colors", () => {
  assert.equal(PROJECT_ICON_IDS.length, 24);
  assert.equal(PROJECT_COLOR_PALETTE.length, 12);
  assert.equal(PROJECT_ICON_IMAGE_SIZE, 96);
  assert.equal(PROJECT_ICON_IMAGE_MAX_BYTES, 64 * 1024);

  for (const id of PROJECT_ICON_IDS) assert.equal(isProjectIconId(id), true);
  assert.equal(isProjectIconId("unknown-icon"), false);
  assert.equal(normalizeProjectIcon("code-2"), "code-2");
  assert.equal(normalizeProjectIcon("unknown-icon"), DEFAULT_PROJECT_ICON);

  for (const hex of PROJECT_COLOR_PALETTE) assert.equal(isProjectColorHex(hex), true);
  assert.equal(isProjectColorHex("#abc"), false);
  assert.equal(isProjectColorHex("blue"), false);
  assert.equal(normalizeProjectColor("#10b981"), "#10B981");
  assert.equal(normalizeProjectColor("not-a-color"), DEFAULT_PROJECT_COLOR);
  assert.equal(projectColorTint("#10b981", "24"), "#10B98124");
});

test("project icon image validation enforces PNG/JPEG/WebP data URLs <= 64 KB and center-square crop math", () => {
  assert.equal(isValidProjectIconImage(TINY_PNG), true);
  assert.equal(normalizeProjectIconImage(`  ${TINY_PNG}  `), TINY_PNG);
  assert.equal(isValidProjectIconImage("data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA="), true);
  assert.equal(isValidProjectIconImage("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), false);
  assert.equal(isValidProjectIconImage("https://example.com/icon.png"), false);
  assert.equal(isValidProjectIconImage("data:image/png;base64,"), false);

  const overLimitBase64 = "A".repeat(Math.ceil(((PROJECT_ICON_IMAGE_MAX_BYTES + 256) * 4) / 3));
  assert.ok(base64DecodedBytes(overLimitBase64) > PROJECT_ICON_IMAGE_MAX_BYTES);
  assert.equal(isValidProjectIconImage(`data:image/png;base64,${overLimitBase64}`), false);
  assert.equal(normalizeProjectIconImage(`data:image/png;base64,${overLimitBase64}`), null);

  assert.deepEqual(squareCropRect(640, 480), { sx: 80, sy: 0, size: 480 });
  assert.deepEqual(squareCropRect(300, 500), { sx: 0, sy: 100, size: 300 });
  assert.deepEqual(squareCropRect(96, 96), { sx: 0, sy: 0, size: 96 });
});

test("filterFoldersByQuery performs instant accent- and case-insensitive multi-term filtering", () => {
  const folders = [
    { id: "p1", name: "Frontend Diseño", working_directory: "/repos/web-ui" },
    { id: "p2", name: "Backend API", working_directory: "/repos/core-api" },
    { id: "p3", name: "Mobile App", working_directory: "/repos/danil-mobile" },
  ];
  assert.deepEqual(
    filterFoldersByQuery(folders, "diseno").map((f) => f.id),
    ["p1"],
  );
  assert.deepEqual(
    filterFoldersByQuery(folders, "core api").map((f) => f.id),
    ["p2"],
  );
  assert.deepEqual(
    filterFoldersByQuery(folders, "mobile").map((f) => f.id),
    ["p3"],
  );
  assert.deepEqual(filterFoldersByQuery(folders, "nonexistent"), []);
  assert.equal(filterFoldersByQuery(folders, "   ").length, 3);
});

test("workspace-projects platform client handles routes, tolerant parsing, single-folder fallback, and standalone filtering", () => {
  assert.equal(workspaceProjectsPath("77"), "/v1/workspaces/77/projects");
  assert.equal(workspaceProjectPath("77", "prj_9"), "/v1/workspaces/77/projects/prj_9");
  assert.equal(workspaceProjectTaskPath("77", "vm_1~sess_42"), "/v1/workspaces/77/projects/tasks/sess_42");
  assert.equal(workspaceProjectTaskPath("77", "bad ref"), null);
  assert.equal(workspaceProjectsPath("local-ws"), null);

  const parsed = parseWorkspaceProjects({
    projects: [
      {
        id: "prj_1",
        name: "Core",
        icon: "rocket",
        color: "#f97316",
        icon_image: TINY_PNG,
        folder_ids: ["p1"],
        session_id: "s_proj",
        session_folder: "p1",
      },
      {
        id: "prj_2",
        name: "Multi",
        folderIds: ["p1", "p2"],
      },
    ],
  });
  assert.ok(parsed && parsed.length === 2);
  assert.equal(parsed[0].icon, "rocket");
  assert.equal(parsed[0].color, "#F97316");
  assert.equal(parsed[0].iconImage, TINY_PNG);
  assert.equal(projectTargetFolder(parsed[0]), "p1", "1-folder project targets that folder");
  assert.equal(projectTargetFolder(parsed[1]), "", "multi-folder project targets workspace root");
  assert.equal(projectTargetFolder({ folderIds: [] }), "", "0-folder project targets workspace root");

  const merged = mergeWorkspaceProjects(
    [{ ...parsed[0], updatedAt: 100 }],
    [{ ...parsed[0], name: "Core v2", icon: "sparkles", updatedAt: 200 }],
  );
  assert.equal(merged[0].name, "Core v2");
  assert.equal(merged[0].icon, "sparkles");

  const sessions = {
    p1: [
      { id: "s_standalone", workspace_project_id: null },
      { id: "s_proj", workspace_project_id: null },
      { id: "s_tagged", workspace_project_id: "prj_2" },
      { id: "s_orphan", workspace_project_id: "prj_deleted" },
    ],
  };
  assert.equal(isProjectOwnedTask(sessions.p1[0], parsed), false);
  assert.equal(isProjectOwnedTask(sessions.p1[1], parsed), true);
  assert.equal(isProjectOwnedTask(sessions.p1[2], parsed), true);
  assert.equal(isProjectOwnedTask(sessions.p1[3], parsed), false);
  assert.equal(isProjectOwnedTask(sessions.p1[2], []), false);

  const standalone = filterStandaloneSessions(sessions, parsed);
  assert.deepEqual(
    standalone.p1.map((row) => row.id),
    ["s_standalone", "s_orphan"],
    "tasks pointing to a missing/deleted project stay visible in standalone Tareas",
  );
  assert.deepEqual(
    filterStandaloneSessions(sessions, []).p1.map((row) => row.id),
    ["s_standalone", "s_proj", "s_tagged", "s_orphan"],
    "no tasks are hidden when the workspace has no known projects",
  );
});

test("ActiveView preserves workspaceProjectId across project draft, provisional, and task states", () => {
  const active = createActiveView();
  active.openDraft("p1", null, "prj_1");
  assert.equal(active.workspaceProjectId(), "prj_1");
  assert.equal(active.project(), "p1");

  active.setProvisional("prov_1");
  assert.equal(active.workspaceProjectId(), "prj_1");
  active.clearProvisional("prov_1");
  assert.equal(active.workspaceProjectId(), "prj_1");

  active.openTask("p1", "s_proj", "w1", "prj_1");
  assert.equal(active.workspaceProjectId(), "prj_1");
  assert.equal(active.sessionId(), "s_proj");

  active.openDraft("");
  assert.equal(active.workspaceProjectId(), null);
});

test("parseWorkspaceProjectsSnapshot folds chat_session_id and task_projects into standalone filtering with bareTaskRef", () => {
  assert.equal(bareTaskRef("m1~task_42"), "task_42");
  assert.equal(bareTaskRef("task_42"), "task_42");

  const snapshot = parseWorkspaceProjectsSnapshot({
    projects: [
      {
        id: "prj_live",
        name: "Live API",
        chat_session_id: "sess_chat",
        folders: [{ id: "repo_1", label: "web" }],
      },
    ],
    task_projects: {
      task_grouped: "prj_live",
    },
  });
  assert.ok(snapshot);
  assert.equal(snapshot.projects.length, 1);
  assert.equal(snapshot.projects[0].sessionId, "sess_chat");
  assert.deepEqual(snapshot.projects[0].folderIds, ["repo_1"]);
  assert.equal(snapshot.taskProjects.task_grouped, "prj_live");
  assert.ok(snapshot.projects[0].taskIds.includes("sess_chat"));
  assert.ok(snapshot.projects[0].taskIds.includes("task_grouped"));

  const sessions = {
    repo_1: [
      { id: "m1~sess_chat" },
      { id: "m2~task_grouped" },
      { id: "m2~task_free" },
    ],
  };
  const standalone = filterStandaloneSessions(sessions, snapshot.projects);
  assert.deepEqual(
    standalone.repo_1.map((row) => row.id),
    ["m2~task_free"],
  );
});

test("webEdgeWorkspaceProjects and deskEdgeWorkspaceProjects archive projects via DELETE with tolerant fallback", async () => {
  const webCalls: Array<{ path: string; method?: string }> = [];
  const webSource = webEdgeWorkspaceProjects(
    {
      call: async (path) => {
        webCalls.push({ path, method: "GET" });
        return Response.json({ items: [{ id: "77", engine_workspace_id: "ws_1" }], next_cursor: null });
      },
      mutation: async (path, init) => {
        webCalls.push({ path, method: init?.method });
        if (path.endsWith("/prj_missing")) throw new Error("404");
        return new Response(null, { status: 204 });
      },
    },
    () => "ctx_web",
  );
  assert.equal(await webSource.archive?.("ws_1", "prj_9"), true);
  assert.equal(await webSource.archive?.("ws_1", "prj_missing"), false);
  assert.ok(webCalls.some((c) => c.method === "DELETE" && c.path === "workspaces/77/projects/prj_9"));

  const deskCalls: Array<{ method: string; path: string }> = [];
  const deskSource = deskEdgeWorkspaceProjects(
    async (_ctx, method, path) => {
      deskCalls.push({ method, path });
      if (method === "GET") {
        return { status: 200, body: { items: [{ id: "88", engine_workspace_id: "ws_2" }], next_cursor: null } };
      }
      if (path.endsWith("/prj_unimpl")) return { status: 501 };
      return { status: 204 };
    },
    () => "ctx_desk",
  );
  assert.equal(await deskSource.archive?.("ws_2", "prj_5"), true);
  assert.equal(await deskSource.archive?.("ws_2", "prj_unimpl"), false);
  assert.ok(deskCalls.some((c) => c.method === "DELETE" && c.path === "/v1/workspaces/88/projects/prj_5"));
});

test("webEdgeWorkspaceProjects sends Idempotency-Key on POST, PATCH, DELETE, and PUT mutations and pure model avoids Tauri/engine-client", async () => {
  const modelSource = readFileSync(
    new URL("../../../../packages/platform-client/src/workspace-projects-model.ts", import.meta.url),
    "utf8",
  );
  const specifiers = [...modelSource.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((m) => m[1]);
  assert.ok(specifiers.length > 0);
  for (const spec of specifiers) {
    assert.equal(/(?:^|\/)client(?:\.ts)?$|engine-client|@tauri-apps/.test(spec), false, `pure model must not import ${spec}`);
  }

  const mutations: Array<{ method: string; path: string; idempotencyKey: string | null }> = [];
  const webSource = webEdgeWorkspaceProjects(
    {
      call: async () => Response.json({ items: [{ id: "77", engine_workspace_id: "ws_idem" }], next_cursor: null }),
      mutation: async (path, init) => {
        const headers = new Headers(init?.headers);
        mutations.push({
          method: init?.method ?? "POST",
          path,
          idempotencyKey: headers.get("Idempotency-Key"),
        });
        if (init?.method === "POST") {
          return Response.json({ project: { id: "prj_idem1234", name: "Idem", version: 1, folders: [] } }, { status: 201 });
        }
        if (init?.method === "PATCH") {
          return Response.json({ project: { id: "prj_idem1234", name: "Idem v2", version: 2, folders: [] } }, { status: 200 });
        }
        return new Response(null, { status: 204 });
      },
    },
    () => "ctx_idem",
  );

  const created = await webSource.create("ws_idem", { id: "prj_idem1234", name: "Idem", folderIds: [] });
  assert.equal(created?.id, "prj_idem1234");
  const updated = await webSource.update?.("ws_idem", "prj_idem1234", { ifVersion: 1, name: "Idem v2" });
  assert.equal(updated?.version, 2);
  assert.equal(await webSource.assignTask("ws_idem", "vm_1~sess_7", "prj_idem1234"), true);
  assert.equal(await webSource.archive?.("ws_idem", "prj_idem1234"), true);

  assert.deepEqual(
    mutations.map((m) => [m.method, m.path]),
    [
      ["POST", "workspaces/77/projects"],
      ["PATCH", "workspaces/77/projects/prj_idem1234"],
      ["PUT", "workspaces/77/projects/tasks/sess_7"],
      ["DELETE", "workspaces/77/projects/prj_idem1234"],
    ],
  );
  for (const m of mutations) {
    assert.ok(m.idempotencyKey && m.idempotencyKey.length >= 8, `${m.method} must send Idempotency-Key`);
  }
  assert.equal(new Set(mutations.map((m) => m.idempotencyKey)).size, 4, "each mutation gets a fresh Idempotency-Key");
});

test("archiveWorkspaceProject removes the project and resets activeView cleanly when currently open", async () => {
  const activeView = createActiveView();
  let projectsList = [
    { id: "prj_1", name: "Core", icon: "rocket" as const, color: "#10B981", folderIds: ["p1"], taskIds: ["s_1"], sessionId: "s_1" },
    { id: "prj_2", name: "Docs", icon: "book-open" as const, color: "#6366F1", folderIds: [], taskIds: [] },
  ];
  const archived: string[] = [];
  let attached: string[] = ["src_1"];
  let restored = 0;
  let clearedQueue = 0;
  const actions = createWorkspaceProjectsActions({
    workspaceProjects: {
      projects: () => projectsList,
      loading: () => false,
      byId: (id) => projectsList.find((p) => p.id === id) ?? null,
      projectOfSession: (sid) => projectsList.find((p) => p.sessionId === sid) ?? null,
      createProject: async () => { throw new Error("unused"); },
      updateProject: async () => null,
      archiveProject: async (id) => {
        archived.push(id);
        projectsList = projectsList.filter((p) => p.id !== id);
        return true;
      },
      bindSession: () => {},
    },
    activeView,
    sesiones: () => ({}),
    projectList: () => [],
    taskSources: () => [],
    drafts: {
      replaceAttached: (ids: string[]) => { attached = ids; },
    } as never,
    abrirSesion: async () => {},
    restoreDraftConfiguration: () => { restored += 1; },
    setFolder: (() => {}) as never,
    soltarCola: () => { clearedQueue += 1; },
  });

  // Archiving an inactive project leaves the currently open project intact.
  activeView.openDraft("p1", null, "prj_1");
  await actions.archiveWorkspaceProject("prj_2");
  assert.deepEqual(archived, ["prj_2"]);
  assert.equal(activeView.workspaceProjectId(), "prj_1");

  // Archiving the currently open project returns cleanly to the blank draft.
  await actions.archiveWorkspaceProject("prj_1");
  assert.deepEqual(archived, ["prj_2", "prj_1"]);
  assert.equal(activeView.view().kind, "draft");
  assert.equal(activeView.workspaceProjectId(), null);
  assert.equal(activeView.project(), "");
  assert.deepEqual(attached, []);
  assert.equal(restored, 1);
  assert.equal(clearedQueue, 1);
});

test("ensureWorkspaceProjectOnMachine sends create_workspace_project with id to the exact target machine", async () => {
  const calls: Array<{ command: string; args: unknown; options: unknown }> = [];
  const invoke = (async (command: string, args?: unknown, options?: unknown) => {
    calls.push({ command, args, options });
    return { id: "prj_cloud_1", name: "Checkout" };
  }) as never;

  const wp = {
    id: "prj_cloud_1",
    name: "Checkout",
    icon: "rocket" as const,
    color: "#10B981",
    iconImage: null,
    folderIds: ["repo_a"],
    taskIds: [],
  };
  const opts = { headers: { "x-terminus-machine": "vm_cloud_7" } };
  const ok = await ensureWorkspaceProjectOnMachine(wp, opts, invoke);
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "create_workspace_project");
  assert.deepEqual(calls[0].args, {
    id: "prj_cloud_1",
    name: "Checkout",
    folders: ["repo_a"],
    icon: "rocket",
    color: "#10B981",
    iconImage: null,
  });
  assert.deepEqual(calls[0].options, opts);

  // Older engine that silently ignores `id` and returns a different random id returns false.
  const ignoredId = await ensureWorkspaceProjectOnMachine(
    wp,
    opts,
    (async () => ({ id: "prj_random_other" })) as never,
  );
  assert.equal(ignoredId, false);

  // Already-exists error is treated as materialized (`true`); unknown/unsupported error returns `false`.
  assert.equal(
    await ensureWorkspaceProjectOnMachine(
      wp,
      opts,
      (async () => { throw new Error("already_exists"); }) as never,
    ),
    true,
  );
  assert.equal(
    await ensureWorkspaceProjectOnMachine(
      wp,
      opts,
      (async () => { throw new Error("unknown field `id`"); }) as never,
    ),
    false,
  );
});

test("sendMessageWithWorkspaceProject materializes before send_message and falls back on older engines or missing project errors", async () => {
  const wp = {
    id: "prj_new_42",
    name: "Payments",
    icon: "layers" as const,
    color: "#6366F1",
    iconImage: null,
    folderIds: ["repo_pay"],
    taskIds: [],
  };
  const targetOptions = { headers: { "x-terminus-machine": "vm_cloud_9" } };

  // 1) Happy path: materializes on the target machine BEFORE send_message, then sends with workspaceProjectId.
  const order: Array<{ command: string; args: Record<string, unknown>; machine?: string }> = [];
  const invokeHappy = (async (
    command: string,
    args?: Record<string, unknown>,
    options?: { headers?: Record<string, string> },
  ) => {
    order.push({ command, args: args ?? {}, machine: options?.headers?.["x-terminus-machine"] });
    if (command === "create_workspace_project") return { id: wp.id };
    return "sess_ok_1";
  }) as never;

  const sid1 = await sendMessageWithWorkspaceProject({
    args: { project: "repo_pay", prompt: "hello", clientMessageId: "cm_1" },
    options: targetOptions,
    workspaceProjectId: wp.id,
    supportsWorkspaceProjects: true,
    ensureWorkspaceProject: (_id, opts) => ensureWorkspaceProjectOnMachine(wp, opts, invokeHappy),
    invoke: invokeHappy,
  });
  assert.equal(sid1, "sess_ok_1");
  assert.deepEqual(
    order.map((c) => [c.command, c.machine]),
    [
      ["create_workspace_project", "vm_cloud_9"],
      ["send_message", "vm_cloud_9"],
    ],
  );
  assert.equal(order[0].args.id, "prj_new_42");
  assert.equal(order[1].args.workspaceProjectId, "prj_new_42");
  assert.equal(order[1].args.workspace_project_id, "prj_new_42");

  // 2) Older engine rejects create_workspace_project with explicit id -> falls back cleanly without workspaceProjectId.
  const oldEngineCalls: Array<{ command: string; args: Record<string, unknown> }> = [];
  const invokeOld = (async (command: string, args?: Record<string, unknown>) => {
    oldEngineCalls.push({ command, args: args ?? {} });
    if (command === "create_workspace_project") throw new Error("unknown field `id`");
    return "sess_old_ok";
  }) as never;

  const sid2 = await sendMessageWithWorkspaceProject({
    args: { project: "repo_pay", prompt: "hi", sources: ["src_1"], clientMessageId: "cm_2" },
    options: targetOptions,
    workspaceProjectId: wp.id,
    supportsWorkspaceProjects: true,
    ensureWorkspaceProject: (_id, opts) => ensureWorkspaceProjectOnMachine(wp, opts, invokeOld),
    invoke: invokeOld,
  });
  assert.equal(sid2, "sess_old_ok");
  assert.deepEqual(oldEngineCalls.map((c) => c.command), ["create_workspace_project", "send_message"]);
  assert.equal("workspaceProjectId" in oldEngineCalls[1].args, false);
  assert.equal("workspace_project_id" in oldEngineCalls[1].args, false);
  assert.equal(oldEngineCalls[1].args.project, "repo_pay");
  assert.deepEqual(oldEngineCalls[1].args.sources, ["src_1"]);

  // 3) If send_message still rejects with workspace_projects.error.missing, automatically retries ONCE without workspaceProjectId.
  const retryCalls: Array<Record<string, unknown>> = [];
  let assigned: Array<{ projectId: string; sessionId: string }> = [];
  const invokeRetry = (async (command: string, args?: Record<string, unknown>) => {
    if (command === "create_workspace_project") return null;
    retryCalls.push(args ?? {});
    if (args?.workspaceProjectId) {
      throw { what: { clave: "workspace_projects.error.missing" }, detail: "command_failed" };
    }
    return "sess_retried_ok";
  }) as never;

  const sid3 = await sendMessageWithWorkspaceProject({
    args: { project: "repo_pay", prompt: "retry me", clientMessageId: "cm_3" },
    options: targetOptions,
    workspaceProjectId: wp.id,
    supportsWorkspaceProjects: true,
    ensureWorkspaceProject: (_id, opts) => ensureWorkspaceProjectOnMachine(wp, opts, invokeRetry),
    invoke: invokeRetry,
  });
  assigned = [...assigned, { projectId: wp.id, sessionId: sid3 }];
  assert.equal(sid3, "sess_retried_ok");
  assert.equal(retryCalls.length, 2);
  assert.equal(retryCalls[0].workspaceProjectId, "prj_new_42");
  assert.equal("workspaceProjectId" in retryCalls[1], false);
  assert.equal("workspace_project_id" in retryCalls[1], false);
  assert.equal(retryCalls[1].clientMessageId, "cm_3");
  assert.deepEqual(assigned, [{ projectId: "prj_new_42", sessionId: "sess_retried_ok" }]);

  // 4) Unrelated errors are NOT swallowed or retried.
  let unrelatedAttempts = 0;
  await assert.rejects(
    () =>
      sendMessageWithWorkspaceProject({
        args: { project: "repo_pay", prompt: "fail", clientMessageId: "cm_4" },
        options: targetOptions,
        workspaceProjectId: wp.id,
        supportsWorkspaceProjects: true,
        ensureWorkspaceProject: async () => true,
        invoke: (async () => {
          unrelatedAttempts += 1;
          throw new Error("network_down");
        }) as never,
      }),
    /network_down/,
  );
  assert.equal(unrelatedAttempts, 1);

  // Error classifier handles raw strings, Errors, Failure envelopes, and nested detail.
  assert.equal(isWorkspaceProjectMissingError("workspace_projects.error.missing"), true);
  assert.equal(isWorkspaceProjectMissingError(new Error("workspace_projects.error.archived")), true);
  assert.equal(
    isWorkspaceProjectMissingError({ detail: { what: { clave: "workspace_projects.error.missing" } } }),
    true,
  );
  assert.equal(isWorkspaceProjectMissingError(new Error("history.error.busy")), false);
});

test("workspaceProjectsStore best-effort syncs create, update, and archive to online workspace_projects_v1 machine without breaking CRUD", async () => {
  const { createRoot } = await import("solid-js");
  const engineCalls: Array<{ command: string; args: Record<string, unknown>; machine?: string }> = [];
  const invokeEngine = (async (
    command: string,
    args?: Record<string, unknown>,
    options?: { headers?: Record<string, string> },
  ) => {
    engineCalls.push({ command, args: args ?? {}, machine: options?.headers?.["x-terminus-machine"] });
    if (command === "delete_workspace_project") throw new Error("unsupported");
    return { id: args?.id };
  }) as never;

  const onlineOptions = resolveOnlineWorkspaceProjectsMachine(
    [
      { id: "vm_off", local: false, active: false, on: false, features: ["workspace_projects_v1"] },
      { id: "vm_live", local: false, active: true, on: true, features: ["workspace_projects_v1"] },
    ],
    "vm_live",
  );
  assert.deepEqual(onlineOptions, { headers: { "x-terminus-machine": "vm_live" } });
  assert.equal(
    resolveOnlineWorkspaceProjectsMachine(
      [{ id: "vm_off", local: false, active: true, on: false, features: ["workspace_projects_v1"] }],
      "vm_off",
    ),
    null,
  );

  await createRoot(async (dispose) => {
    try {
      const store = createWorkspaceProjectsStore({
        workspaceId: () => "ws_sync_1",
        accountWorkspaceId: () => null,
        targetMachineOptions: () => onlineOptions,
        invokeEngine,
      });
      const created = await store.createProject({ name: "Core", folderIds: ["f1"], icon: "rocket", color: "#10B981" });
      await store.updateProject(created.id, { name: "Core v2", folderIds: ["f1", "f2"] });
      const archived = await store.archiveProject(created.id);
      assert.equal(archived, true);
      await Promise.resolve();
      assert.deepEqual(
        engineCalls.map((c) => [c.command, c.machine]),
        [
          ["create_workspace_project", "vm_live"],
          ["update_workspace_project", "vm_live"],
          ["delete_workspace_project", "vm_live"],
        ],
      );
      assert.equal(engineCalls[0].args.id, created.id);
      assert.equal(engineCalls[1].args.name, "Core v2");
      assert.equal(engineCalls[2].args.id, created.id);
    } finally {
      dispose();
    }
  });

  // Update fallback: if update_workspace_project reports missing, materializes via create_workspace_project.
  const updateFallbackCalls: string[] = [];
  const okFallback = await syncWorkspaceProjectUpdateOnMachine(
    { id: "prj_u1", name: "Sync", icon: "layers", color: "#6366F1", iconImage: null, folderIds: [] },
    onlineOptions ?? undefined,
    (async (command: string) => {
      updateFallbackCalls.push(command);
      if (command === "update_workspace_project") throw new Error("workspace_projects.error.missing");
      return { id: "prj_u1" };
    }) as never,
  );
  assert.equal(okFallback, true);
  assert.deepEqual(updateFallbackCalls, ["update_workspace_project", "create_workspace_project"]);

  assert.equal(
    await syncWorkspaceProjectDeleteOnMachine(
      "prj_u1",
      onlineOptions ?? undefined,
      (async () => { throw new Error("offline"); }) as never,
    ),
    false,
  );
});

test("workspace_projects locale files define friendly en and es messages for engine errors", () => {
  for (const lang of ["en", "es"]) {
    const raw = JSON.parse(
      readFileSync(new URL(`../../src/locales/${lang}/workspace_projects.json`, import.meta.url), "utf8"),
    ) as Record<string, string>;
    for (const key of [
      "workspace_projects.error.missing",
      "workspace_projects.error.archived",
      "workspace_projects.error.invalid_name",
    ]) {
      assert.equal(typeof raw[key], "string", `${lang}: ${key}`);
      assert.ok(raw[key].trim().length > 0, `${lang}: ${key} non-empty`);
    }
  }
});

test("machineId persists in parseWorkspaceProjects and mergeWorkspaceProjects even when remote omits it", () => {
  const parsed = parseWorkspaceProjects({
    projects: [
      { id: "p1", name: "Cloud API", machine_id: "vm_cloud_1", folderIds: ["f1"] },
      { id: "p2", name: "Local App", machineId: "mac_local", folderIds: [] },
    ],
  });
  assert.equal(parsed?.[0]?.machineId, "vm_cloud_1");
  assert.equal(parsed?.[1]?.machineId, "mac_local");

  // Remote omits machineId (e.g. cloud API doesn't store machineId yet): local machineId is preserved.
  const merged = mergeWorkspaceProjects(
    [{ id: "p1", name: "Cloud API", icon: "layers", color: "#6366F1", folderIds: ["f1"], taskIds: [], updatedAt: 200 }],
    [{ id: "p1", name: "Cloud API", icon: "layers", color: "#6366F1", folderIds: ["f1"], machineId: "vm_cloud_1", taskIds: [], updatedAt: 100 }],
  );
  assert.equal(merged[0]?.machineId, "vm_cloud_1");

  // Local newer edit switches machineId to a different machine and wins over remote.
  const switched = mergeWorkspaceProjects(
    [{ id: "p1", name: "Cloud API", icon: "layers", color: "#6366F1", folderIds: ["f1"], machineId: "vm_cloud_1", taskIds: [], updatedAt: 100 }],
    [{ id: "p1", name: "Cloud API", icon: "layers", color: "#6366F1", folderIds: ["f1"], machineId: "vm_cloud_2", taskIds: [], updatedAt: 300 }],
  );
  assert.equal(switched[0]?.machineId, "vm_cloud_2");
});

test("selectableProjectMachines and resolveInitialProjectMachineId match Desktop vs Web rules", () => {
  const inventory = [
    { id: "local", local: true, active: true, hosts: true, materializes: false, refuses: false },
    { id: "vm_1", local: false, active: false, hosts: true, materializes: true, refuses: false },
    { id: "vm_refused", local: false, active: false, hosts: false, materializes: false, refuses: true },
    { id: "vm_2", local: false, active: false, hosts: true, materializes: true, refuses: false },
  ];

  const desktopOpts = selectableProjectMachines(inventory, true);
  assert.deepEqual(desktopOpts.map((m) => m.id), ["local", "vm_1", "vm_2"]);

  const webOpts = selectableProjectMachines(inventory, false);
  assert.deepEqual(webOpts.map((m) => m.id), ["vm_1", "vm_2"]);

  // Edit mode pre-selects project's machineId if still in options.
  assert.equal(resolveInitialProjectMachineId(desktopOpts, "vm_2", "vm_1"), "vm_2");
  // Missing project machineId falls back to workspace runOn.
  assert.equal(resolveInitialProjectMachineId(desktopOpts, "vm_deleted", "vm_1"), "vm_1");
  // No runOn falls back to active machine on Desktop.
  assert.equal(resolveInitialProjectMachineId(desktopOpts, null, null), "local");
  // On Web (no active local), falls back to first remote option.
  assert.equal(resolveInitialProjectMachineId(webOpts, null, null), "vm_1");
  // Empty inventory returns null.
  assert.equal(resolveInitialProjectMachineId([], "vm_1", "vm_2"), null);
});

test("workspaceProjectsStore materializes on the chosen machineId and actions sync workspace runOn", async () => {
  const { createRoot } = await import("solid-js");
  const engineCalls: Array<{ command: string; machine?: string; args: Record<string, unknown> }> = [];
  const fleet = [
    { id: "local", local: true, active: true, on: true, features: ["workspace_projects_v1"] },
    { id: "vm_cloud_7", local: false, active: false, on: true, features: ["workspace_projects_v1"] },
    { id: "vm_cloud_8", local: false, active: false, on: true, features: ["workspace_projects_v1"] },
  ];
  const syncedMachines: Array<string | null | undefined> = [];

  await createRoot(async (dispose) => {
    try {
      const store = createWorkspaceProjectsStore({
        workspaceId: () => "ws_machine_pick",
        accountWorkspaceId: () => null,
        targetMachineOptions: (preferred) =>
          resolveOnlineWorkspaceProjectsMachine(fleet, preferred ?? "local"),
        invokeEngine: (async (
          command: string,
          args?: Record<string, unknown>,
          options?: { headers?: Record<string, string> },
        ) => {
          engineCalls.push({
            command,
            machine: options?.headers?.["x-terminus-machine"],
            args: args ?? {},
          });
          return { id: args?.id };
        }) as never,
      });

      const activeView = createActiveView();
      const actions = createWorkspaceProjectsActions({
        workspaceProjects: store,
        activeView,
        sesiones: () => ({}),
        projectList: () => [],
        taskSources: () => [],
        drafts: {
          replaceAttached: () => {},
        } as never,
        abrirSesion: async () => {},
        restoreDraftConfiguration: () => {},
        setFolder: (() => {}) as never,
        soltarCola: () => {},
        syncProjectMachine: (machineId) => {
          syncedMachines.push(machineId);
        },
      });

      await actions.createAndOpenWorkspaceProject({
        name: "Cloud Service",
        folderIds: ["f1"],
        machineId: "vm_cloud_7",
      });
      const created = store.projects().find((p) => p.name === "Cloud Service");
      assert.ok(created);
      assert.equal(created.machineId, "vm_cloud_7");

      // Edit switches target machine to vm_cloud_8 -> materializes/syncs on vm_cloud_8 and updates runOn.
      await actions.saveEditedWorkspaceProject(created.id, {
        name: "Cloud Service",
        folderIds: ["f1"],
        machineId: "vm_cloud_8",
      });
      assert.equal(store.byId(created.id)?.machineId, "vm_cloud_8");

      // Opening the draft syncs runOn to vm_cloud_8.
      actions.newTaskInWorkspaceProject(created.id);

      await Promise.resolve();
      assert.deepEqual(
        engineCalls.map((c) => [c.command, c.machine]),
        [
          ["create_workspace_project", "vm_cloud_7"],
          ["update_workspace_project", "vm_cloud_8"],
        ],
      );
      assert.ok(syncedMachines.includes("vm_cloud_7"));
      assert.equal(syncedMachines.at(-1), "vm_cloud_8");
    } finally {
      dispose();
    }
  });
});

test("workspaceProjectCreatePayload and workspaceProjectUpdatePayload strictly match workspaces z.strictObject", () => {
  const ALLOWED_CREATE_KEYS = new Set(["id", "name", "folders", "bots", "chat_session_id", "icon", "color", "icon_image"]);
  const ALLOWED_PATCH_KEYS = new Set(["if_version", "name", "folders", "bots", "chat_session_id", "icon", "color", "icon_image"]);

  assert.equal(isValidWorkspaceProjectId("prj_abcd1234"), true);
  assert.equal(isValidWorkspaceProjectId("proj-bad"), false);
  assert.equal(normalizeTaskRef("vm_cloud~sess_42"), "sess_42");
  assert.equal(normalizeTaskRef("bad/ref with space"), null);

  const createBody = workspaceProjectCreatePayload({
    id: "prj_sync123456",
    name: "  Platform  ",
    description: "ignored by strict schema",
    icon: "rocket",
    color: "#10B981",
    iconImage: null,
    machineId: "vm_cloud_1",
    folderIds: ["f1", "f2", "f1"],
  });
  for (const key of Object.keys(createBody)) {
    assert.ok(ALLOWED_CREATE_KEYS.has(key), `unexpected POST key: ${key}`);
  }
  assert.deepEqual(createBody, {
    id: "prj_sync123456",
    name: "Platform",
    icon: "rocket",
    color: "#10B981",
    folders: [{ id: "f1" }, { id: "f2" }],
  });
  assert.equal("folder_ids" in createBody, false);
  assert.equal("description" in createBody, false);
  assert.equal("machineId" in createBody, false);

  // Invalid local id is omitted from POST payload.
  const createWithoutBadId = workspaceProjectCreatePayload({
    id: "proj-123",
    name: "Legacy Local",
    folderIds: [],
  });
  assert.equal("id" in createWithoutBadId, false);

  const patchBody = workspaceProjectUpdatePayload({
    ifVersion: 3,
    name: "Platform v2",
    description: "must not be sent",
    icon: "sparkles",
    color: "#3B82F6",
    iconImage: null,
    machineId: "vm_cloud_2",
    folderIds: ["f2"],
    sessionId: "vm_cloud_2~sess_99",
    sessionFolder: "f2",
  });
  for (const key of Object.keys(patchBody)) {
    assert.ok(ALLOWED_PATCH_KEYS.has(key), `unexpected PATCH key: ${key}`);
  }
  assert.deepEqual(patchBody, {
    if_version: 3,
    name: "Platform v2",
    icon: "sparkles",
    color: "#3B82F6",
    icon_image: null,
    folders: [{ id: "f2" }],
    chat_session_id: "sess_99",
  });
  assert.equal("folder_ids" in patchBody, false);
  assert.equal("session_id" in patchBody, false);
  assert.equal("session_folder" in patchBody, false);
  assert.equal("description" in patchBody, false);

  const parsed = parseWorkspaceProject({ id: "prj_v1234567", name: "V", version: 4, folders: [{ id: "f1" }] });
  assert.equal(parsed?.version, 4);
});

test("assignTask normalizes fleet-prefixed task refs and cross-device sync prunes remote archives, pushes unsynced local projects, and retries PATCH on 409/missing version", async () => {
  // 1) deskEdgeWorkspaceProjects.assignTask strips fleet `machine~` prefix.
  const deskSent: Array<{ method: string; path: string; body: unknown }> = [];
  const deskSource = deskEdgeWorkspaceProjects(
    async (_ctx, method, path, body) => {
      deskSent.push({ method, path, body });
      if (path === "/v1/workspaces" || path.startsWith("/v1/workspaces?")) {
        return { status: 200, body: { items: [{ id: "77", engine_workspace_id: "ws_sync_x" }], next_cursor: null } };
      }
      return { status: 204, body: null };
    },
    () => "ctx_1",
  );
  assert.equal(await deskSource.assignTask("ws_sync_x", "vm_1~task_abc_9", "prj_12345678"), true);
  assert.ok(
    deskSent.some((c) => c.method === "PUT" && c.path === "/v1/workspaces/77/projects/tasks/task_abc_9"),
    "assignTask sends bare task ref without fleet prefix",
  );

  // 2) mergeWorkspaceProjects drops previously synced (version != null) items deleted remotely,
  //    while keeping unsynced local-only (version == null) items.
  const mergedAfterArchive = mergeWorkspaceProjects(
    [{ id: "prj_kept0001", name: "Kept", icon: "layers", color: "#6366F1", folderIds: [], taskIds: [], version: 2, updatedAt: 200 }],
    [
      { id: "prj_kept0001", name: "Kept", icon: "layers", color: "#6366F1", machineId: "vm_1", folderIds: [], taskIds: [], version: 1, updatedAt: 100 },
      { id: "prj_gone0002", name: "Archived On Phone", icon: "layers", color: "#6366F1", folderIds: [], taskIds: [], version: 1, updatedAt: 150 },
      { id: "prj_local003", name: "Created Offline", icon: "layers", color: "#6366F1", machineId: "local", folderIds: [], taskIds: [], updatedAt: 160 },
    ],
  );
  assert.deepEqual(mergedAfterArchive.map((p) => p.id), ["prj_kept0001", "prj_local003"]);
  assert.equal(mergedAfterArchive[0]?.version, 2);
  assert.equal(mergedAfterArchive[0]?.machineId, "vm_1");

  // 3) Full store sync: pushes unsynced local project once on refresh, prunes remotely deleted synced project,
  //    and retries PATCH with fresh version after a 409 conflict.
  const { createRoot } = await import("solid-js");
  let remoteList = [
    {
      id: "prj_srv00001",
      name: "Server Project",
      icon: "layers" as const,
      color: "#6366F1",
      folderIds: ["f1"],
      taskIds: [],
      version: 1,
      updatedAt: 100,
    },
  ];
  const createdCalls: Array<Record<string, unknown>> = [];
  const patchCalls: Array<{ id: string; ifVersion?: number; name?: string }> = [];
  let rejectFirstPatch = true;

  const mockSource = {
    async read() {
      return { projects: remoteList.map((p) => ({ ...p })), taskProjects: {} };
    },
    async create(_ws: string, input: { id?: string; name: string; folderIds: string[] }) {
      createdCalls.push({ ...input });
      const created = {
        id: input.id ?? "prj_pushed99",
        name: input.name,
        icon: "layers" as const,
        color: "#6366F1",
        folderIds: input.folderIds,
        taskIds: [],
        version: 1,
        updatedAt: Date.now(),
      };
      remoteList = [...remoteList.filter((p) => p.id !== created.id), created];
      return created;
    },
    async update(_ws: string, projectId: string, patch: { ifVersion?: number; name?: string }) {
      patchCalls.push({ id: projectId, ifVersion: patch.ifVersion, name: patch.name });
      if (rejectFirstPatch) {
        rejectFirstPatch = false;
        // Simulate server moved ahead to version 2 on another device -> 409 null.
        remoteList = remoteList.map((p) => (p.id === projectId ? { ...p, version: 2 } : p));
        return null;
      }
      const existing = remoteList.find((p) => p.id === projectId);
      if (!existing || patch.ifVersion !== existing.version) return null;
      const next = { ...existing, name: patch.name ?? existing.name, version: existing.version + 1, updatedAt: Date.now() };
      remoteList = remoteList.map((p) => (p.id === projectId ? next : p));
      return next;
    },
    async assignTask() {
      return true;
    },
    forget() {},
  };

  await createRoot(async (dispose) => {
    try {
      // Seed offline unsynced project first (no source yet).
      let activeSource: typeof mockSource | undefined = undefined;
      const store = createWorkspaceProjectsStore({
        workspaceId: () => "ws_cross_dev",
        accountWorkspaceId: () => null,
        source: () => activeSource,
      });
      const offline = await store.createProject({ name: "Offline Draft", folderIds: ["f9"], machineId: "mac_1" });
      assert.equal(offline.version, undefined);

      // Go online and refresh: pushes offline project up ONCE and fetches server project.
      activeSource = mockSource;
      await store.refresh();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(createdCalls.length, 1, "unsynced local project pushed once");
      assert.equal(createdCalls[0].id, offline.id);
      assert.equal(store.byId(offline.id)?.version, 1);
      assert.equal(store.byId(offline.id)?.machineId, "mac_1");
      assert.ok(store.byId("prj_srv00001"));

      // Edit server project: first PATCH (ifVersion=1) hits 409, re-reads remote (version=2), retries PATCH with ifVersion=2 -> version=3.
      await store.updateProject("prj_srv00001", { name: "Server Project Renamed" });
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(
        patchCalls.map((c) => [c.id, c.ifVersion]),
        [
          ["prj_srv00001", 1],
          ["prj_srv00001", 2],
        ],
      );
      assert.equal(store.byId("prj_srv00001")?.version, 3);

      // Archive on another device -> refresh prunes it instead of resurrecting from local cache.
      remoteList = remoteList.filter((p) => p.id !== "prj_srv00001");
      await store.refresh();
      assert.equal(store.byId("prj_srv00001"), null, "remotely archived synced project is pruned");
      assert.ok(store.byId(offline.id), "still-present synced project remains");
    } finally {
      dispose();
    }
  });
});

function withMemoryStorage<T>(fn: (mem: Map<string, string>) => T | Promise<T>): Promise<T> | T {
  const prevDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const mem = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
      key: (i: number) => [...mem.keys()][i] ?? null,
      get length() { return mem.size; },
    },
  });
  const restore = () => {
    if (prevDesc) Object.defineProperty(globalThis, "localStorage", prevDesc);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  };
  try {
    const out = fn(mem);
    if (out && typeof (out as Promise<T>).then === "function") {
      return (out as Promise<T>).finally(restore);
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

test("reconcileLocalProjectsWithRemote persists remote-only projects locally alongside merged and unsynced draft items", () => {
  const reconciled = reconcileLocalProjectsWithRemote(
    [
      { id: "prj_kept0001", name: "Local Copy", icon: "layers", color: "#6366F1", machineId: "mac_1", folderIds: [], taskIds: ["t1"], version: 1 },
      { id: "prj_gone0002", name: "Removed Remotely", icon: "layers", color: "#6366F1", folderIds: [], taskIds: [], version: 1 },
      { id: "prj_draft003", name: "Unsynced Draft", icon: "layers", color: "#6366F1", folderIds: ["f9"], taskIds: [] },
    ],
    [
      { id: "prj_kept0001", name: "Server Updated", icon: "rocket", color: "#10B981", folderIds: ["f1"], taskIds: ["t2"], version: 2 },
      { id: "prj_remote04", name: "Created On Another Device", icon: "sparkles", color: "#3B82F6", folderIds: ["f2"], taskIds: [], version: 1 },
    ],
  );
  assert.deepEqual(
    reconciled.map((p) => p.id),
    ["prj_kept0001", "prj_draft003", "prj_remote04"],
  );
  assert.equal(reconciled[0]?.name, "Server Updated");
  assert.equal(reconciled[0]?.machineId, "mac_1");
  assert.equal(reconciled[2]?.version, 1);
});

test("workspaceProjectsStore stays loading while remote is in flight, preserves boot count, and caches all remote projects", async () => {
  await withMemoryStorage(async () => {
    const { createRoot, createSignal } = await import("solid-js");
    const ws = "ws_boot_cache";
    // Seed 1 stale cached project + expected boot hint of 3.
    localStorage.setItem(
      workspaceProjectsStorageKey(ws),
      JSON.stringify([{ id: "prj_cached01", name: "Cached One", icon: "layers", color: "#6366F1", folderIds: [], taskIds: [], version: 1 }]),
    );
    writeBootProjectsCount(ws, 3);

    let resolveRead: ((snap: { projects: Array<Record<string, unknown>>; taskProjects: Record<string, string> } | null) => void) | null = null;
    const remoteQueue: Array<Promise<{ projects: Array<Record<string, unknown>>; taskProjects: Record<string, string> } | null>> = [];

    const source = {
      async read() {
        if (remoteQueue.length > 0) return await remoteQueue.shift()!;
        return await new Promise<{ projects: Array<Record<string, unknown>>; taskProjects: Record<string, string> } | null>((resolve) => {
          resolveRead = resolve;
        });
      },
      async create() { return null; },
      async assignTask() { return true; },
      forget() {},
    };

    const [ready, setReady] = createSignal(0);

    await createRoot(async (dispose) => {
      try {
        const store = createWorkspaceProjectsStore({
          workspaceId: () => ws,
          accountWorkspaceId: () => null,
          source: () => source as never,
          readySignal: ready,
        });

        // Wait a microtask so createEffect runs its initial readLocal() + refresh() while source.read() stays pending.
        await Promise.resolve();
        // While initial read is in flight, local 1 project shows, loading stays true, and boot count stays 3.
        assert.equal(store.projects().length, 1);
        assert.equal(store.loading(), true);
        assert.equal(readBootProjectsCount(ws), 3);

        // Even if an early read returns null while readySignal() === 0, loading stays true & boot count is preserved.
        resolveRead?.(null);
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(store.loading(), true);
        assert.equal(readBootProjectsCount(ws), 3);

        // Once readySignal > 0 and server returns all 3 projects, loading finishes, localStorage caches all 3, and boot count stays 3.
        remoteQueue.push(
          Promise.resolve({
            projects: [
              { id: "prj_cached01", name: "Cached One", icon: "layers", color: "#6366F1", folderIds: [], taskIds: [], version: 1 },
              { id: "prj_remote02", name: "Two", icon: "rocket", color: "#10B981", folderIds: [], taskIds: [], version: 1 },
              { id: "prj_remote03", name: "Three", icon: "sparkles", color: "#3B82F6", folderIds: [], taskIds: [], version: 1 },
            ],
            taskProjects: {},
          }),
        );
        setReady(1);
        await new Promise((r) => setTimeout(r, 25));
        assert.equal(store.loading(), false);
        assert.equal(store.projects().length, 3);
        const persisted = parseWorkspaceProjects(JSON.parse(localStorage.getItem(workspaceProjectsStorageKey(ws)) ?? "[]")) ?? [];
        assert.deepEqual(
          persisted.map((p) => p.id),
          ["prj_cached01", "prj_remote02", "prj_remote03"],
        );
        assert.equal(readBootProjectsCount(ws), 3);
      } finally {
        dispose();
      }
    });
  });
});

test("webEdgeWorkspaceProjects reuses accountOf and waitCatalog without redundant GET workspaces calls", async () => {
  const calls: string[] = [];
  let catalogAccount: string | null = "77";
  let waited = 0;

  const transport = {
    call: async (path: string) => {
      calls.push(path);
      if (path === "workspaces" || path.startsWith("workspaces?")) {
        return Response.json({ items: [{ id: "99", engine_workspace_id: "ws_fallback" }], next_cursor: null });
      }
      return Response.json({ projects: [], task_projects: {} });
    },
    mutation: async () => new Response(null, { status: 204 }),
  };

  // 1) Immediate cache hit via accountOf skips GET workspaces completely.
  const srcImmediate = webEdgeWorkspaceProjects(transport, () => "ctx_1", {
    accountOf: (_ctx, ws) => (ws === "ws_known" ? catalogAccount : null),
    waitCatalog: async () => { waited += 1; },
  });
  await srcImmediate.read("ws_known");
  assert.deepEqual(calls, ["workspaces/77/projects"]);
  assert.equal(waited, 0);

  // 2) Unsettled initially: awaits waitCatalog once, then uses accountOf without GET workspaces.
  calls.length = 0;
  let settled = false;
  const srcAfterWait = webEdgeWorkspaceProjects(transport, () => "ctx_1", {
    accountOf: (_ctx, ws) => (settled && ws === "ws_late" ? "88" : null),
    waitCatalog: async () => {
      waited += 1;
      settled = true;
    },
  });
  await srcAfterWait.read("ws_late");
  assert.equal(waited, 1);
  assert.deepEqual(calls, ["workspaces/88/projects"]);

  // 3) Fallback to GET workspaces only if accountOf remains null even after waitCatalog.
  calls.length = 0;
  await srcAfterWait.read("ws_fallback");
  assert.equal(calls.length, 2);
  assert.match(calls[0], /^workspaces(\?|$)/);
  assert.equal(calls[1], "workspaces/99/projects");
  catalogAccount = "77";
  assert.equal(catalogAccount, "77");
});

function createListenerRegistry() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    addEventListener(type: string, fn: () => void) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
    emit(type: string) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn();
    },
    count(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

async function withWindowDocument<T>(
  fn: (env: {
    win: ReturnType<typeof createListenerRegistry>;
    doc: ReturnType<typeof createListenerRegistry> & { visibilityState: string };
  }) => Promise<T>,
): Promise<T> {
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const win = createListenerRegistry();
  const docBase = createListenerRegistry();
  const doc = Object.assign(docBase, { visibilityState: "visible" });
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: win });
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: doc });
  try {
    return await fn({ win, doc });
  } finally {
    if (prevWin) Object.defineProperty(globalThis, "window", prevWin);
    else delete (globalThis as { window?: unknown }).window;
    if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
    else delete (globalThis as { document?: unknown }).document;
  }
}

test("workspaceProjectsStore ignores equivalent dependency recomputations without extra reads", async () => {
  await withMemoryStorage(async () => {
    const { createRoot, createSignal } = await import("solid-js");
    let readCount = 0;
    const source = {
      async read() {
        readCount += 1;
        return { projects: [], taskProjects: {} };
      },
      async create() {
        return null;
      },
      async assignTask() {
        return true;
      },
      forget() {},
    };

    const [wsState, setWsState] = createSignal({ ws: "ws_memo_1", account: "77", rev: 1 });
    const [groups, setGroups] = createSignal(["g1", "g2"]);

    await createRoot(async (dispose) => {
      try {
        createWorkspaceProjectsStore({
          workspaceId: () => wsState().ws,
          accountWorkspaceId: () => wsState().account,
          source: () => source as never,
          readySignal: () => groups().length,
        });
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(readCount, 1);

        // New object/array references with identical scalar values trigger 0 extra reads.
        setWsState({ ws: "ws_memo_1", account: "77", rev: 2 });
        setGroups(["g1", "g3"]);
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(readCount, 1);

        // Once the workspace was read, more session groups or a new account id (the source resolves it) read nothing.
        setGroups(["g1", "g3", "g4"]);
        setWsState({ ws: "ws_memo_1", account: "78", rev: 3 });
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(readCount, 1, "boot dependencies settling after the first read do not read again");

        // Another workspace is another read.
        setWsState({ ws: "ws_memo_2", account: "78", rev: 4 });
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(readCount, 2);
      } finally {
        dispose();
      }
    });
  });
});

test("workspaceProjectsStore coalesces focus and visibilitychange within 30s and ignores harness:machines", async () => {
  await withMemoryStorage(async () => {
    await withWindowDocument(async ({ win, doc }) => {
      const { createRoot } = await import("solid-js");
      let clock = 100_000;
      let readCount = 0;
      const source = {
        async read() {
          readCount += 1;
          return { projects: [], taskProjects: {} };
        },
        async create() {
          return null;
        },
        async assignTask() {
          return true;
        },
        forget() {},
      };

      await createRoot(async (dispose) => {
        try {
          createWorkspaceProjectsStore({
            workspaceId: () => "ws_focus_1",
            accountWorkspaceId: () => null,
            source: () => source as never,
            now: () => clock,
          });
          await new Promise((r) => setTimeout(r, 15));
          assert.equal(readCount, 1);
          assert.equal(win.count("harness:machines"), 0);

          // Machine inventory events do not trigger project refetches.
          clock += 60_000;
          win.emit("harness:machines");
          await new Promise((r) => setTimeout(r, 15));
          assert.equal(readCount, 1);

          // A focus + visibilitychange burst inside 30s triggers at most 1 read.
          doc.visibilityState = "visible";
          doc.emit("visibilitychange");
          clock += 20;
          win.emit("focus");
          clock += 10_000;
          win.emit("focus");
          clock += 19_979;
          doc.emit("visibilitychange");
          await new Promise((r) => setTimeout(r, 15));
          assert.equal(readCount, 2);

          // Hidden visibility does not trigger refreshes even after 30s.
          clock += 40_000;
          doc.visibilityState = "hidden";
          doc.emit("visibilitychange");
          win.emit("focus");
          await new Promise((r) => setTimeout(r, 15));
          assert.equal(readCount, 2);

          // Becoming visible after the cooldown allows 1 refresh.
          doc.visibilityState = "visible";
          doc.emit("visibilitychange");
          await new Promise((r) => setTimeout(r, 15));
          assert.equal(readCount, 3);
        } finally {
          dispose();
        }
      });
      assert.equal(win.count("focus"), 0);
      assert.equal(doc.count("visibilitychange"), 0);
    });
  });
});

test("pushUnsyncedLocal stops immediately on terminal 4xx and keeps local record intact", async () => {
  await withMemoryStorage(async () => {
    const { createRoot } = await import("solid-js");
    let clock = 10_000;
    let activeSource: Record<string, unknown> | undefined;
    let createAttempts = 0;

    let allowRead = true;
    let rejectCreate = true;
    const rejectingSource = {
      async read() {
        return allowRead ? { projects: [], taskProjects: {} } : null;
      },
      async create(_ws: string, input: { id?: string; name: string; folderIds: string[] }) {
        createAttempts += 1;
        if (rejectCreate) {
          throw Object.assign(new Error("Edge HTTP 422"), { status: 422 });
        }
        return {
          id: input.id ?? "prj_fixed001",
          name: input.name,
          icon: "layers" as const,
          color: "#6366F1",
          folderIds: input.folderIds,
          taskIds: [],
          version: 1,
          updatedAt: clock,
        };
      },
      async assignTask() {
        return true;
      },
      forget() {},
    };

    await createRoot(async (dispose) => {
      try {
        const store = createWorkspaceProjectsStore({
          workspaceId: () => "ws_push_4xx",
          accountWorkspaceId: () => null,
          source: () => activeSource as never,
          now: () => clock,
          random: () => 1,
        });
        const offline = await store.createProject({ name: "Offline Bad", folderIds: ["f1"] });
        assert.equal(offline.version, undefined);

        activeSource = rejectingSource;
        for (let i = 0; i < 4; i++) {
          clock += 120_000;
          await store.refresh();
          await new Promise((r) => setTimeout(r, 15));
        }
        assert.equal(createAttempts, 1);
        assert.equal(store.byId(offline.id)?.name, "Offline Bad");
        const stored = parseWorkspaceProjects(
          JSON.parse(localStorage.getItem(workspaceProjectsStorageKey("ws_push_4xx")) ?? "[]"),
        );
        assert.equal(stored?.[0]?.id, offline.id);

        // Editing while remote read is unavailable keeps version undefined, but clears terminal pushRetry state.
        allowRead = false;
        await store.updateProject(offline.id, { name: "Offline Fixed" });
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(createAttempts, 1);
        assert.equal(store.byId(offline.id)?.version, undefined);

        // Once remote recovers, refresh() can push the edited project only because pushRetry.clear() ran.
        allowRead = true;
        rejectCreate = false;
        clock += 120_000;
        await store.refresh();
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(createAttempts, 2);
        assert.equal(store.byId(offline.id)?.version, 1);
        assert.equal(store.byId(offline.id)?.name, "Offline Fixed");
      } finally {
        dispose();
      }
    });
  });
});

test("pushUnsyncedLocal keeps 401 Unauthorized recoverable with backoff instead of marking terminal", async () => {
  assert.equal(isTerminalClientStatus(401), false);
  assert.equal(isTerminalClientStatus(408), false);
  assert.equal(isTerminalClientStatus(429), false);
  assert.equal(isTerminalClientStatus(422), true);

  await withMemoryStorage(async () => {
    const { createRoot } = await import("solid-js");
    let clock = 0;
    let activeSource: Record<string, unknown> | undefined;
    let createAttempts = 0;
    let expired = true;

    const reauthSource = {
      async read() {
        return { projects: [], taskProjects: {} };
      },
      async create(_ws: string, input: { id?: string; name: string; folderIds: string[] }) {
        createAttempts += 1;
        if (expired) {
          throw Object.assign(new Error("Edge HTTP 401"), { status: 401 });
        }
        return {
          id: input.id ?? "prj_reauth01",
          name: input.name,
          icon: "layers" as const,
          color: "#6366F1",
          folderIds: input.folderIds,
          taskIds: [],
          version: 1,
          updatedAt: clock,
        };
      },
      async assignTask() {
        return true;
      },
      forget() {},
    };

    await createRoot(async (dispose) => {
      try {
        const store = createWorkspaceProjectsStore({
          workspaceId: () => "ws_push_401",
          accountWorkspaceId: () => null,
          source: () => activeSource as never,
          now: () => clock,
          random: () => 1,
        });
        const offline = await store.createProject({ name: "Needs Reauth", folderIds: ["f1"] });
        assert.equal(offline.version, undefined);

        activeSource = reauthSource;
        await store.refresh();
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(createAttempts, 1);

        clock = 4_999;
        await store.refresh();
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(createAttempts, 1);

        expired = false;
        clock = 5_000;
        await store.refresh();
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(createAttempts, 2);
        assert.equal(store.byId(offline.id)?.version, 1);
      } finally {
        dispose();
      }
    });
  });
});

test("pushUnsyncedLocal applies capped exponential backoff with ceiling jitter and stops after max attempts", async () => {
  const sampleDelays = (r: number): number[] => {
    let clock = 0;
    const tracker = createPushRetryTracker({ now: () => clock, random: () => r });
    const delays: number[] = [];
    for (let i = 0; i < 5; i++) {
      const state = tracker.recordFailure("ws:prj", null);
      assert.equal(state.terminal, false);
      delays.push(state.nextAttemptAt - clock);
    }
    return delays;
  };
  const minJitter = sampleDelays(0);
  const midJitter = sampleDelays(0.5);
  const maxJitter = sampleDelays(1);
  assert.deepEqual(minJitter, [3_750, 7_500, 15_000, 30_000, 45_000]);
  assert.deepEqual(midJitter, [4_375, 8_750, 17_500, 35_000, 52_500]);
  assert.deepEqual(maxJitter, [5_000, 10_000, 20_000, 40_000, PUSH_RETRY_CEILING_MS]);
  assert.equal(minJitter[4] < PUSH_RETRY_CEILING_MS && midJitter[4] < PUSH_RETRY_CEILING_MS, true);

  const hintTracker = createPushRetryTracker({ now: () => 0, random: () => 0 });
  const hinted = hintTracker.recordFailure("ws:hint", { retry_after_ms: 90_000 });
  assert.equal(hinted.nextAttemptAt, 90_000);

  await withMemoryStorage(async () => {
    const { createRoot } = await import("solid-js");
    let clock = 0;
    let activeSource: Record<string, unknown> | undefined;
    let createAttempts = 0;

    const failingSource = {
      async read() {
        return { projects: [], taskProjects: {} };
      },
      async create() {
        createAttempts += 1;
        return null;
      },
      async assignTask() {
        return true;
      },
      forget() {},
    };

    await createRoot(async (dispose) => {
      try {
        const store = createWorkspaceProjectsStore({
          workspaceId: () => "ws_push_backoff",
          accountWorkspaceId: () => null,
          source: () => activeSource as never,
          now: () => clock,
          random: () => 1,
        });
        const offline = await store.createProject({ name: "Offline Retry", folderIds: ["f1"] });

        activeSource = failingSource;
        await store.refresh();
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(createAttempts, 1);

        // Steps follow 5s -> 10s -> 20s -> 40s -> 60s cap until PUSH_RETRY_MAX_ATTEMPTS.
        const stepDelays = [5_000, 10_000, 20_000, 40_000, 60_000];
        let nextAt = 0;
        for (const delay of stepDelays) {
          nextAt += delay;
          clock = nextAt - 1;
          await store.refresh();
          await new Promise((r) => setTimeout(r, 10));
          const before = createAttempts;
          clock = nextAt;
          await store.refresh();
          await new Promise((r) => setTimeout(r, 10));
          assert.equal(createAttempts, before + 1);
        }
        assert.equal(createAttempts, PUSH_RETRY_MAX_ATTEMPTS);

        // Further refreshes never enter an infinite retry loop.
        clock += 600_000;
        await store.refresh();
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(createAttempts, PUSH_RETRY_MAX_ATTEMPTS);
        assert.equal(store.byId(offline.id)?.name, "Offline Retry");
      } finally {
        dispose();
      }
    });
  });
});
