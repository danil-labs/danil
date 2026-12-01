import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bareTaskRef,
  filterStandaloneSessions,
  isProjectOwnedTask,
  mergeWorkspaceProjects,
  parseWorkspaceProjects,
  parseWorkspaceProjectsSnapshot,
  projectTargetFolder,
  workspaceProjectPath,
  workspaceProjectsPath,
} from "../../../../packages/platform-client/src/workspace-projects.ts";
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
