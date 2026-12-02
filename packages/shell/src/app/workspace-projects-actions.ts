import { batch, type Accessor, type Setter } from "solid-js";
import type { DraftsPort } from "../../../features/chat/src/queries/types";
import type { WorkspaceProjectsStore } from "../../../features/projects/src";
import {
  bareTaskRef,
  projectTargetFolder,
  type CreateWorkspaceProjectInput,
  type WorkspaceProject,
} from "../../../platform-client/src/workspace-projects.ts";
import type { ActiveViewStore } from "../../../ui/src/lib/activeView.ts";
import { pedirElCampo } from "../../../ui/src/lib/focus.ts";
import type { Project, Source } from "../../../ui/src/lib/model";
import type { SessionRow } from "../../../ui/src/lib/session-row";

export type WorkspaceProjectsActionsDeps = {
  workspaceProjects: WorkspaceProjectsStore;
  activeView: ActiveViewStore;
  sesiones: Accessor<Record<string, SessionRow[]>>;
  projectList: Accessor<Project[]>;
  taskSources: Accessor<Source[] | null>;
  drafts: DraftsPort;
  abrirSesion: (proyecto: string, id: string, propagateError?: boolean) => Promise<void>;
  restoreDraftConfiguration: () => void;
  setFolder: Setter<string | null>;
  soltarCola: () => void;
  /** Syncs the active workspace's target machine (`runOn`) with the project's chosen machine. */
  syncProjectMachine?: (machineId: string | null | undefined) => void;
};

/** Resolves source ids to attach to a multi-folder Project draft from its linked folders. */
function projectContextSourceIds(
  wp: WorkspaceProject,
  folders: readonly Project[],
  catalog: readonly Source[],
): string[] {
  if (wp.folderIds.length === 1 || !wp.folderIds.length) return [];
  const attachedFolders = folders.filter((f) => wp.folderIds.includes(f.id));
  const ids = new Set<string>();
  const catalogIds = new Set(catalog.map((s) => s.id));
  for (const folder of attachedFolders) {
    for (const sourceId of folder.sources ?? []) {
      if (catalogIds.has(sourceId)) ids.add(sourceId);
    }
    const dir = folder.working_directory ?? null;
    for (const source of catalog) {
      if (dir && source.path && source.path === dir) ids.add(source.id);
      else if (source.name === folder.name) ids.add(source.id);
    }
  }
  return [...ids];
}

function findExistingSession(
  wp: WorkspaceProject,
  sesiones: Record<string, SessionRow[]>,
): { folder: string; id: string } | null {
  if (wp.sessionId) {
    const bareSession = bareTaskRef(wp.sessionId);
    const matchesSession = (row: SessionRow) =>
      row.id === wp.sessionId || bareTaskRef(row.id) === bareSession;
    if (wp.sessionFolder !== undefined && wp.sessionFolder !== null) {
      const inFolder = sesiones[wp.sessionFolder]?.find(matchesSession);
      if (inFolder) return { folder: wp.sessionFolder, id: inFolder.id };
    }
    for (const [folder, rows] of Object.entries(sesiones)) {
      const hit = rows.find(matchesSession);
      if (hit) return { folder, id: hit.id };
    }
  }
  const ownedBare = new Set(wp.taskIds.map(bareTaskRef));
  for (const [folder, rows] of Object.entries(sesiones)) {
    const hit = rows.find(
      (row) =>
        row.workspace_project_id === wp.id ||
        wp.taskIds.includes(row.id) ||
        ownedBare.has(bareTaskRef(row.id)),
    );
    if (hit) return { folder, id: hit.id };
  }
  return null;
}

export function createWorkspaceProjectsActions(deps: WorkspaceProjectsActionsDeps) {
  const {
    workspaceProjects,
    activeView,
    sesiones,
    projectList,
    taskSources,
    drafts,
    abrirSesion,
    restoreDraftConfiguration,
    setFolder,
    soltarCola,
    syncProjectMachine,
  } = deps;

  function openProjectDraft(wp: WorkspaceProject) {
    const targetFolder = projectTargetFolder(wp);
    const contextIds = projectContextSourceIds(wp, projectList(), taskSources() ?? []);
    batch(() => {
      syncProjectMachine?.(wp.machineId);
      drafts.replaceAttached(contextIds);
      activeView.openDraft(targetFolder, null, wp.id);
      restoreDraftConfiguration();
      setFolder(null);
      soltarCola();
    });
    pedirElCampo();
  }

  function openWorkspaceProject(id: string) {
    const wp = workspaceProjects.byId(id);
    if (!wp) return;
    const existing = findExistingSession(wp, sesiones());
    if (existing) {
      void abrirSesion(existing.folder, existing.id);
      return;
    }
    openProjectDraft(wp);
  }

  function newTaskInWorkspaceProject(id: string) {
    const wp = workspaceProjects.byId(id);
    if (!wp) return;
    openProjectDraft(wp);
  }

  async function createAndOpenWorkspaceProject(input: CreateWorkspaceProjectInput) {
    const created = await workspaceProjects.createProject(input);
    syncProjectMachine?.(created.machineId ?? input.machineId);
    openWorkspaceProject(created.id);
  }

  async function saveEditedWorkspaceProject(id: string, input: CreateWorkspaceProjectInput) {
    const updated = await workspaceProjects.updateProject(id, input);
    if (!updated) return;
    syncProjectMachine?.(updated.machineId ?? input.machineId);
    if (activeView.view().kind === "draft" && activeView.workspaceProjectId() === id) {
      const targetFolder = projectTargetFolder(updated);
      const contextIds = projectContextSourceIds(updated, projectList(), taskSources() ?? []);
      batch(() => {
        drafts.replaceAttached(contextIds);
        activeView.openDraft(targetFolder, null, updated.id);
      });
    }
  }

  async function archiveWorkspaceProject(id: string) {
    const viewingArchived =
      activeView.workspaceProjectId() === id ||
      workspaceProjects.projectOfSession(activeView.sessionId())?.id === id;
    await workspaceProjects.archiveProject(id);
    if (viewingArchived) {
      batch(() => {
        drafts.replaceAttached([]);
        activeView.openDraft("", null, null);
        restoreDraftConfiguration();
        setFolder(null);
        soltarCola();
      });
    }
  }

  return {
    openWorkspaceProject,
    newTaskInWorkspaceProject,
    createAndOpenWorkspaceProject,
    saveEditedWorkspaceProject,
    archiveWorkspaceProject,
  };
}
