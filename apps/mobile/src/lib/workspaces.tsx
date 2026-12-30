import { ALPHA_DEMO } from "./alpha-mode";
import { useAccount } from "./account";
import { useAccountAgents } from "./accountAgents";
import type { EdgeWorkspace } from "./edge-workspaces";
import { t } from "./i18n";
import type { ProviderInfo, Workspace } from "@danil/protocol";
import { DEFAULT_SIDEBAR_VIEW, type SidebarView } from "@danil/tasks";
import { store } from "./store";
import { useFreeRouter } from "./useFreeRouter";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  type Agent,
  agentsInContext,
  type Folder,
  type HostSnapshot,
  type Task,
  type WorkspaceEntry,
  mergeSnapshots,
  snapshotOf,
  taskKey,
  wakeableStoppedHosts,
  withAccountFolders,
  workspaceEntries,
  workspacesOf,
} from "./engine";
import { HostError, type Host } from "./hosts";
import { useMachines } from "./machines";
import { keepSame } from "./reconcile";
import { normalizeProjectColor, normalizeProjectIcon, normalizeProjectIconImage } from "@danil/design";
import {
  type CreateWorkspaceProjectInput,
  type UpdateWorkspaceProjectInput,
  type WorkspaceProject,
  bareTaskRef,
  ensureWorkspaceProjectOnHost,
  isValidWorkspaceProjectId,
  mergeServerProjectWithLocal,
  mergeWorkspaceProjects,
  parseWorkspaceProjects,
  projectsStorageKey,
  readEngineWorkspaceProjects,
  reconcileLocalProjectsWithRemote,
  sanitizeTasksView,
  syncWorkspaceProjectDeleteOnHost,
  syncWorkspaceProjectUpdateOnHost,
} from "./workspaceProjects";
import { readSyncStoredValue, resolveActiveWorkspace } from "./workspaceSelection";

export type { CreateWorkspaceProjectInput, UpdateWorkspaceProjectInput, WorkspaceEntry, WorkspaceProject };

/** Lo que el teléfono enseña de un workspace, juntando todas sus máquinas. */
export type Snapshot = {
  /** Carpetas de cada máquina; `key` es `host/id`. */
  folders: Folder[];
  tasks: Task[];
  /** Las que cuelgan de su lanzador: no salen en la lista, sí en el chat de este. */
  delegated: Task[];
  agents: Agent[];
  /** `host/id` de las tareas con un turno en marcha. */
  live: Set<string>;
  /** Los proveedores (Codex, Claude…) de cada máquina, por su id. */
  providers: Record<string, ProviderInfo[]>;
  /** La copia más nueva del relay que se usó, si alguna máquina estaba apagada. */
  cachedAt: number | null;
};

type Workspaces = {
  list: WorkspaceEntry[];
  current: WorkspaceEntry | null;
  /** El workspace actual para el borde `/v1` (`X-Danil-Workspace`); `current.id` es el de sus máquinas. */
  accountId: string | null;
  /** `agents`: el contexto sin carpeta, solo los agentes del workspace. */
  snapshot: Snapshot | null;
  /** Los agentes visibles en una carpeta: los de su repo e instalación de proyecto más los del workspace. */
  agentsIn: (project: string | null) => Agent[];
  loading: boolean;
  selectionReady: boolean;
  select: (id: string) => void;
  /** El filtro de la lista de Tareas (`@danil/tasks`): solo Agrupar y Ordenar, por workspace. */
  view: SidebarView;
  setView: (view: SidebarView) => void;
  /** Proyectos del workspace (`/v1/workspaces/:id/projects`, `workspace_projects_v1` o respaldo local). */
  projects: WorkspaceProject[];
  /** Crea un Proyecto en el workspace actual con respaldo tolerante ante 404/501/offline. */
  createProject: (input: CreateWorkspaceProjectInput) => Promise<WorkspaceProject>;
  /** Actualiza nombre, ícono, color, imagen o carpetas vinculadas de un Proyecto. */
  updateProject: (projectId: string, patch: UpdateWorkspaceProjectInput) => Promise<WorkspaceProject | null>;
  /** Archiva un Proyecto en el borde y lo quita del estado local. */
  archiveProject: (projectId: string) => Promise<boolean>;
  /** Vincula una tarea recién creada dentro de un Proyecto para que no se mezcle con Tareas sueltas. */
  recordProjectTask: (projectId: string, taskId: string, meta?: { hostId?: string; folderId?: string }) => void;
  /** Las máquinas que tienen el workspace actual. */
  hostsOfCurrent: Host[];
  /** Relee el workspace; con el gesto de la lista enseña que carga. */
  reload: () => Promise<void>;
};

const Context = createContext<Workspaces | null>(null);
const KEY = "danil.workspace";
const REFRESH_ON = new Set(["cli-changed", "session", "providers"]);
const AUTO_WAKE_BACKOFF_MS = [5_000, 15_000, 30_000] as const;

export function useWorkspaces() {
  const value = useContext(Context);
  if (!value) throw new Error("useWorkspaces outside WorkspacesProvider");
  return value;
}

/** Misma clave que `sidebarViewKey` del escritorio, por workspace, con caracteres que acepta el llavero. */
const viewKey = (workspace: string) => `danil.view.${workspace}`.replace(/[^\w.-]/g, "_");

function newLocalProjectId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `prj_${uuid.replace(/-/g, "").slice(0, 12)}`;
  const raw = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.slice(0, 12);
  return `prj_${raw.length >= 8 ? raw : raw.padEnd(8, "0")}`;
}

export function WorkspacesProvider({ children }: { children: ReactNode }) {
  return ALPHA_DEMO ? <DemoWorkspacesProvider>{children}</DemoWorkspacesProvider> : <LiveWorkspacesProvider>{children}</LiveWorkspacesProvider>;
}

function DemoWorkspacesProvider({ children }: { children: ReactNode }) {
  const { hosts } = useMachines();
  const [view, setViewState] = useState<SidebarView>({ ...DEFAULT_SIDEBAR_VIEW, group: "none" });
  const setView = useCallback((next: SidebarView) => setViewState(sanitizeTasksView(next)), []);
  const entry: WorkspaceEntry = {
    id: "demo-workspace",
    name: t("alpha.workspace_demo"),
    members: new Map([["demo-host", "demo-workspace"]]),
    hosts: ["demo-host"],
    defaultPermissionMode: null,
  };
  const [projects, setProjects] = useState<WorkspaceProject[]>([
    {
      id: "demo-project",
      name: t("alpha.folder_demo"),
      icon: "layers",
      color: "#6366F1",
      folderIds: ["demo-folder"],
      taskIds: [],
    },
  ]);
  const createProject = useCallback(async (input: CreateWorkspaceProjectInput): Promise<WorkspaceProject> => {
    const machineId = input.machineId?.trim() || null;
    const made: WorkspaceProject = {
      id: newLocalProjectId(),
      name: input.name.trim(),
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      icon: normalizeProjectIcon(input.icon),
      color: normalizeProjectColor(input.color),
      ...(normalizeProjectIconImage(input.iconImage) ? { iconImage: normalizeProjectIconImage(input.iconImage) } : {}),
      folderIds: [...input.folderIds],
      ...(machineId ? { machineId } : {}),
      taskIds: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setProjects((old) => [...old, made]);
    return made;
  }, []);
  const updateProject = useCallback(
    async (projectId: string, patch: UpdateWorkspaceProjectInput): Promise<WorkspaceProject | null> => {
      let updated: WorkspaceProject | null = null;
      setProjects((old) =>
        old.map((p) => {
          if (p.id !== projectId) return p;
          updated = {
            ...p,
            ...(patch.name?.trim() ? { name: patch.name.trim() } : {}),
            ...(patch.icon !== undefined ? { icon: normalizeProjectIcon(patch.icon) } : {}),
            ...(patch.color !== undefined ? { color: normalizeProjectColor(patch.color) } : {}),
            ...(patch.iconImage !== undefined ? { iconImage: normalizeProjectIconImage(patch.iconImage) } : {}),
            ...(patch.folderIds !== undefined ? { folderIds: [...patch.folderIds] } : {}),
            ...(patch.machineId !== undefined ? { machineId: patch.machineId?.trim() || null } : {}),
            updatedAt: Date.now(),
          };
          return updated;
        }),
      );
      return updated;
    },
    [],
  );
  const archiveProject = useCallback(async (projectId: string): Promise<boolean> => {
    setProjects((old) => old.filter((p) => p.id !== projectId));
    return true;
  }, []);
  const recordProjectTask = useCallback((projectId: string, taskId: string, meta?: { hostId?: string; folderId?: string }) => {
    setProjects((old) =>
      old.map((p) =>
        p.id === projectId
          ? {
              ...p,
              sessionId: taskId,
              ...(meta?.folderId !== undefined ? { sessionFolder: meta.folderId } : {}),
              ...(meta?.hostId ? { sessionHost: meta.hostId } : {}),
              taskIds: p.taskIds.includes(taskId) ? p.taskIds : [...p.taskIds, taskId],
            }
          : p,
      ),
    );
  }, []);
  const snapshot: Snapshot = {
    folders: [{ id: "demo-folder", name: t("alpha.folder_demo"), key: "demo-host/demo-folder", host: "demo-host", kind: "folder" }],
    tasks: [
      {
        id: "demo-task",
        title: t("alpha.task_demo"),
        last_message: t("alpha.answer_demo"),
        provider: "codex",
        model: null,
        created_at: 0,
        updated_at: 0,
        esperando: false,
        agent: null,
        space: null,
        host: "demo-host",
        workspace: entry.id,
        folder: "demo-folder",
        folderKey: "demo-host/demo-folder",
      },
    ],
    delegated: [],
    agents: [
      {
        name: "atencion-demo",
        description: t("alpha.agent"),
        status: "asleep",
        liveTasks: 0,
        minutesSinceLastTurn: null,
        places: [{ host: "demo-host", folder: "demo-folder" }],
      },
    ],
    live: new Set(),
    providers: {},
    cachedAt: null,
  };
  return (
    <Context.Provider
      value={{
        list: [entry],
        current: entry,
        accountId: null,
        snapshot,
        agentsIn: () => snapshot.agents,
        loading: false,
        selectionReady: true,
        select: () => {},
        view,
        setView,
        projects,
        createProject,
        updateProject,
        archiveProject,
        recordProjectTask,
        hostsOfCurrent: hosts,
        reload: async () => {},
      }}
    >
      {children}
    </Context.Provider>
  );
}

function LiveWorkspacesProvider({ children }: { children: ReactNode }) {
  const { plane } = useAccount();
  const { hosts, registry, subscribe, rememberTitles, tick } = useMachines();
  const initialSaved = useMemo(() => readSyncStoredValue(KEY), []);
  const [perHost, setPerHost] = useState<Record<string, Workspace[] | null>>({});
  const [currentId, setCurrentId] = useState<string | null>(initialSaved);
  const [workspacePrefReady, setWorkspacePrefReady] = useState<boolean>(
    initialSaved !== null || typeof globalThis.localStorage !== "undefined",
  );
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [snapshotScope, setSnapshotScope] = useState("");
  const [enumeratedScope, setEnumeratedScope] = useState("");
  const [loading, setLoading] = useState(false);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asked = useRef(0);
  // La preferencia persistida nunca se pisa con un fallback transitorio (`groups[0]`): solo cambia por `select` o lectura de disco.
  const preferredIdRef = useRef<string | null>(initialSaved);
  // La recarga en vuelo lee lo último, no lo de su render: el workspace abierto, lo que listó cada máquina y qué recarga pintó.
  const currentNow = useRef<string | null>(initialSaved);
  currentNow.current = currentId;
  const perHostNow = useRef(perHost);
  const shown = useRef(0);
  // Lo último que contestó cada máquina del workspace abierto: hasta que vuelva a contestar, su parte se queda.
  const parts = useRef<{ entry: string | null; byHost: Map<string, HostSnapshot> }>({ entry: null, byHost: new Map() });
  const scopeRef = useRef<string | null>(plane.scope);
  scopeRef.current = plane.scope;
  const [remoteProjects, setRemoteProjects] = useState<Record<string, WorkspaceProject[]>>({});
  const [localProjects, setLocalProjects] = useState<Record<string, WorkspaceProject[]>>({});
  const localProjectsRef = useRef(localProjects);
  localProjectsRef.current = localProjects;
  const pushingProjectsRef = useRef<Set<string>>(new Set());
  const hasSnapshot = useRef(false);
  hasSnapshot.current = snapshot !== null;
  const autoWaking = useRef<Set<string>>(new Set());
  const autoWakeFailures = useRef<Map<string, number>>(new Map());
  const autoWakeTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const autoWakeUnstartable = useRef<Set<string>>(new Set());
  const [wakeRetryTick, setWakeRetryTick] = useState(0);
  const clearAutoWakeTimers = useCallback(() => {
    for (const handle of autoWakeTimers.current.values()) clearTimeout(handle);
    autoWakeTimers.current.clear();
  }, []);

  useEffect(() => {
    setRemoteProjects({});
    clearAutoWakeTimers();
    autoWakeFailures.current.clear();
    autoWakeUnstartable.current.clear();
  }, [plane.scope, clearAutoWakeTimers]);

  useEffect(() => () => clearAutoWakeTimers(), [clearAutoWakeTimers]);

  useEffect(() => {
    let active = true;
    void store
      .get(KEY)
      .then((saved) => {
        if (!active || !saved || preferredIdRef.current !== null) return;
        preferredIdRef.current = saved;
        currentNow.current = saved;
        setCurrentId(saved);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setWorkspacePrefReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Carga los Proyectos locales de respaldo del workspace activo (cuando el borde/motor aún devuelve 404/command_unsupported).
  useEffect(() => {
    if (!currentId) return;
    let active = true;
    const key = projectsStorageKey(currentId);
    void store
      .get(key)
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = parseWorkspaceProjects(JSON.parse(raw));
        if (parsed) setLocalProjects((old) => ({ ...old, [currentId]: parsed }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentId]);

  const list = useMemo<WorkspaceEntry[]>(() => workspaceEntries(hosts, perHost, registry), [hosts, perHost, registry]);

  const machineCount = hosts.length;
  // `quiet`: la recarga que dispara un evento o un cambio de máquina no enseña que carga si ya hay lista.
  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++asked.current;
      if (!quiet || !hasSnapshot.current) setLoading(true);
      // La máquina de cada tarea solo se dice con más de una máquina.
      const tag = (hostId: string) => {
        if (machineCount < 2) return null;
        const host = hosts.find((h) => h.id === hostId);
        return host ? { machine: host.label, on: host.power() === "on" } : null;
      };
      const loadEntry = async (entry: WorkspaceEntry) => {
        const scope = scopeRef.current;
        const having = hosts.filter((h) => entry.members.has(h.id));
        const hostIds = having.map((h) => h.id);
        const before = parts.current.entry === entry.id ? parts.current.byHost : new Map<string, HostSnapshot>();
        const answered = having.map((h) => before.get(h.id) ?? null);
        const show = () => {
          if (mine < shown.current || (currentNow.current !== null && currentNow.current !== entry.id)) return;
          shown.current = mine;
          parts.current = { entry: entry.id, byHost: new Map(answered.flatMap((p, i) => (p ? [[having[i].id, p] as const] : []))) };
          // Lo que ninguna máquina contestó lo pone el registro de la cuenta: un workspace dormido abre con sus carpetas.
          const merged = withAccountFolders(
            mergeSnapshots(
              answered.filter((p) => p !== null),
              tag,
            ),
            registry,
            entry.id,
            hostIds,
          );
          rememberTitles(merged.tasks.map((task) => [taskKey(task), task.title]));
          // Solo cambia lo que cambió: las filas iguales conservan su objeto y sus tarjetas no se repintan.
          setSnapshot((old) => (old ? keepSame<Snapshot>(old, merged) : merged));
          setSnapshotScope(JSON.stringify([entry.id, having.map((host) => host.id).sort()]));
        };
        const accountId = (registry?.find((row) => row.id === entry.id) as EdgeWorkspace | undefined)?.account_id ?? null;
        const edgeProjectsWork =
          plane.workspaceProjects && accountId
            ? plane
                .workspaceProjects(accountId)
                .then((found) => {
                  if (!found || scopeRef.current !== scope) return;
                  setRemoteProjects((old) => ({ ...old, [entry.id]: found }));
                  setLocalProjects((old) => {
                    const prev = old[entry.id] ?? [];
                    const reconciled = reconcileLocalProjectsWithRemote(prev, found);
                    void store.set(projectsStorageKey(entry.id), JSON.stringify(reconciled));
                    return { ...old, [entry.id]: reconciled };
                  });
                  if (plane.createWorkspaceProject) {
                    const remoteIds = new Set(found.map((item) => item.id));
                    const unsynced = (localProjectsRef.current[entry.id] ?? []).filter(
                      (item) => item.version === undefined && !remoteIds.has(item.id),
                    );
                    for (const item of unsynced) {
                      const key = `${entry.id}:${item.id}`;
                      if (pushingProjectsRef.current.has(key)) continue;
                      pushingProjectsRef.current.add(key);
                      void plane
                        .createWorkspaceProject(accountId, {
                          ...(isValidWorkspaceProjectId(item.id) ? { id: item.id } : {}),
                          name: item.name,
                          icon: item.icon,
                          color: item.color,
                          iconImage: item.iconImage,
                          folderIds: item.folderIds,
                        })
                        .then((created) => {
                          if (!created || scopeRef.current !== scope) return;
                          const synced = mergeServerProjectWithLocal(created, item);
                          setRemoteProjects((old) => ({
                            ...old,
                            [entry.id]: mergeWorkspaceProjects(
                              [...(old[entry.id] ?? []).filter((p) => p.id !== item.id && p.id !== synced.id), synced],
                              null,
                            ),
                          }));
                          setLocalProjects((old) => {
                            const next = [
                              ...(old[entry.id] ?? []).filter((p) => p.id !== item.id && p.id !== synced.id),
                              synced,
                            ];
                            void store.set(projectsStorageKey(entry.id), JSON.stringify(next));
                            return { ...old, [entry.id]: next };
                          });
                          if (plane.assignWorkspaceProjectTask && item.sessionId) {
                            void plane.assignWorkspaceProjectTask(accountId, bareTaskRef(item.sessionId), synced.id);
                          }
                        })
                        .catch(() => {})
                        .finally(() => {
                          pushingProjectsRef.current.delete(key);
                        });
                    }
                  }
                })
                .catch(() => {})
            : Promise.resolve();
        await Promise.all([
          edgeProjectsWork,
          ...having.map(async (host, i) => {
            const localWs = entry.members.get(host.id) as string;
            const [part, engineProjects] = await Promise.all([
              snapshotOf(host, localWs).catch(() => null),
              readEngineWorkspaceProjects(host, localWs).catch(() => null),
            ]);
            if (part) answered[i] = part;
            if (engineProjects && scopeRef.current === scope) {
              setRemoteProjects((old) => ({
                ...old,
                [entry.id]: mergeWorkspaceProjects(old[entry.id], engineProjects),
              }));
            }
            show();
          }),
        ]);
        if (!having.length) show();
      };
      const pick = (groups: WorkspaceEntry[]) => resolveActiveWorkspace(groups, preferredIdRef.current, currentNow.current);
      const sameEntry = (a: WorkspaceEntry | null, b: WorkspaceEntry | null) =>
        a?.id === b?.id && [...(a?.members ?? [])].join() === [...(b?.members ?? [])].join();
      try {
        // Con lo que ya se sabe del workspace, sus tareas se piden a la vez que la lista de workspaces.
        const early = pick(workspaceEntries(hosts, perHostNow.current, registry));
        const first = early ? loadEntry(early) : null;
        const answers = await Promise.all(
          hosts.map(async (host) => [host.id, (await workspacesOf(host).catch(() => ({ list: null }))).list] as const),
        );
        if (mine !== asked.current) return void (await first);
        const byHost = Object.fromEntries(answers);
        perHostNow.current = byHost;
        setPerHost(byHost);
        const entry = pick(workspaceEntries(hosts, byHost, registry));
        if ((entry?.id ?? null) !== currentNow.current) {
          currentNow.current = entry?.id ?? null;
          setCurrentId(currentNow.current);
        }
        if (!entry) {
          shown.current = mine;
          return setSnapshot(null);
        }
        await (sameEntry(early, entry) && first ? first : loadEntry(entry));
      } finally {
        if (mine === asked.current) {
          setLoading(false);
          setEnumeratedScope(JSON.stringify(hosts.map((host) => host.id).sort()));
        }
      }
    },
    [hosts, registry, rememberTitles, machineCount, plane],
  );
  const reload = useCallback(() => load(false), [load]);
  const refresh = useCallback(() => load(true), [load]);

  // Al cambiar las máquinas, su estado o al quedar lista la preferencia guardada del workspace.
  useEffect(() => {
    if (!workspacePrefReady) return;
    void refresh();
  }, [refresh, tick, workspacePrefReady]);

  useEffect(
    () =>
      subscribe((_host, events, gap) => {
        const relevant =
          gap ||
          events.some((event) => {
            const payload = event.payload as { workspace?: string | null; kind?: string } | null;
            const turn = event.name === "chat" && (payload?.kind === "started" || payload?.kind === "done");
            if (!REFRESH_ON.has(event.name) && !turn) return false;
            const local = list.find((g) => g.id === currentId)?.members.get(_host);
            return !payload?.workspace || payload.workspace === local;
          });
        if (!relevant) return;
        if (pending.current) clearTimeout(pending.current);
        pending.current = setTimeout(() => void refresh(), 600);
      }),
    [subscribe, refresh, currentId, list],
  );

  const select = useCallback(
    (id: string) => {
      setSnapshot(null);
      preferredIdRef.current = id;
      currentNow.current = id;
      setCurrentId(id);
      void store.set(KEY, id);
      void reload();
    },
    [reload],
  );

  const [view, setViewState] = useState<SidebarView>(DEFAULT_SIDEBAR_VIEW);
  const currentViewKey = currentId ? viewKey(currentId) : null;
  useEffect(() => {
    setViewState(DEFAULT_SIDEBAR_VIEW);
    if (!currentViewKey) return;
    void store.get(currentViewKey).then((saved) => saved && setViewState(sanitizeTasksView(JSON.parse(saved))));
  }, [currentViewKey]);
  const setView = useCallback(
    (next: SidebarView) => {
      const clean = sanitizeTasksView(next);
      setViewState(clean);
      if (currentViewKey) void store.set(currentViewKey, JSON.stringify(clean));
    },
    [currentViewKey],
  );

  const projects = useMemo<WorkspaceProject[]>(() => {
    if (!currentId) return [];
    return mergeWorkspaceProjects(remoteProjects[currentId], localProjects[currentId]);
  }, [currentId, remoteProjects, localProjects]);

  const saveLocalProjects = useCallback((workspaceId: string, updater: (prev: WorkspaceProject[]) => WorkspaceProject[]) => {
    setLocalProjects((old) => {
      const next = updater(old[workspaceId] ?? []);
      void store.set(projectsStorageKey(workspaceId), JSON.stringify(next));
      return { ...old, [workspaceId]: next };
    });
  }, []);

  const createProject = useCallback(
    async (input: CreateWorkspaceProjectInput): Promise<WorkspaceProject> => {
      const workspaceId = currentNow.current;
      const cleanName = input.name.trim();
      const machineId = input.machineId?.trim() || null;
      const normalized: CreateWorkspaceProjectInput = {
        name: cleanName,
        ...(input.description?.trim() ? { description: input.description.trim() } : {}),
        icon: normalizeProjectIcon(input.icon),
        color: normalizeProjectColor(input.color),
        iconImage: normalizeProjectIconImage(input.iconImage),
        folderIds: [...new Set(input.folderIds)],
        ...(machineId ? { machineId } : {}),
      };
      const accountId = workspaceId
        ? ((registry?.find((row) => row.id === workspaceId) as EdgeWorkspace | undefined)?.account_id ?? null)
        : null;
      const createdRemote =
        plane.createWorkspaceProject && accountId
          ? await plane.createWorkspaceProject(accountId, normalized).catch(() => null)
          : null;
      const resolvedMachineId = machineId ?? createdRemote?.machineId ?? null;
      const made: WorkspaceProject = createdRemote
        ? {
            ...createdRemote,
            ...(resolvedMachineId ? { machineId: resolvedMachineId } : {}),
          }
        : {
            id: newLocalProjectId(),
            name: normalized.name,
            ...(normalized.description ? { description: normalized.description } : {}),
            icon: normalizeProjectIcon(normalized.icon),
            color: normalizeProjectColor(normalized.color),
            ...(normalized.iconImage ? { iconImage: normalized.iconImage } : {}),
            folderIds: normalized.folderIds,
            ...(resolvedMachineId ? { machineId: resolvedMachineId } : {}),
            taskIds: [],
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
      if (workspaceId) {
        if (createdRemote) {
          setRemoteProjects((old) => ({
            ...old,
            [workspaceId]: mergeWorkspaceProjects([...(old[workspaceId] ?? []), made], null),
          }));
        }
        if (!createdRemote || resolvedMachineId) {
          saveLocalProjects(workspaceId, (prev) => [...prev.filter((p) => p.id !== made.id), made]);
        }
        const entry = list.find((w) => w.id === workspaceId);
        const preferredTarget = made.machineId
          ? hosts.find((h) => h.id === made.machineId && entry?.members.has(h.id))
          : undefined;
        const targets = preferredTarget ? [preferredTarget] : hosts;
        for (const host of targets) {
          const localWs = entry?.members.get(host.id);
          if (localWs && host.power() === "on") {
            void ensureWorkspaceProjectOnHost(host, localWs, made);
          }
        }
      }
      return made;
    },
    [hosts, list, plane, registry, saveLocalProjects],
  );

  const updateProject = useCallback(
    async (projectId: string, patch: UpdateWorkspaceProjectInput): Promise<WorkspaceProject | null> => {
      const workspaceId = currentNow.current;
      if (!workspaceId || !projectId) return null;
      const existing = projects.find((item) => item.id === projectId);
      if (!existing) return null;
      const updated: WorkspaceProject = {
        ...existing,
        ...(patch.name !== undefined && patch.name.trim() ? { name: patch.name.trim() } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.icon !== undefined ? { icon: normalizeProjectIcon(patch.icon) } : {}),
        ...(patch.color !== undefined ? { color: normalizeProjectColor(patch.color) } : {}),
        ...(patch.iconImage !== undefined ? { iconImage: normalizeProjectIconImage(patch.iconImage) } : {}),
        ...(patch.folderIds !== undefined ? { folderIds: [...new Set(patch.folderIds)] } : {}),
        ...(patch.machineId !== undefined ? { machineId: patch.machineId?.trim() || null } : {}),
        ...(patch.sessionId !== undefined ? { sessionId: patch.sessionId } : {}),
        ...(patch.sessionFolder !== undefined ? { sessionFolder: patch.sessionFolder } : {}),
        ...(patch.sessionHost !== undefined ? { sessionHost: patch.sessionHost } : {}),
        updatedAt: Date.now(),
      };
      saveLocalProjects(workspaceId, (prev) => {
        const has = prev.some((p) => p.id === projectId);
        return has ? prev.map((p) => (p.id === projectId ? updated : p)) : [...prev, updated];
      });
      const accountId =
        (registry?.find((row) => row.id === workspaceId) as EdgeWorkspace | undefined)?.account_id ?? null;
      if (accountId && (plane.updateWorkspaceProject || plane.createWorkspaceProject)) {
        const applyServerRecord = (server: WorkspaceProject) => {
          const merged = mergeServerProjectWithLocal(server, updated);
          setRemoteProjects((old) => ({
            ...old,
            [workspaceId]: mergeWorkspaceProjects(
              [...(old[workspaceId] ?? []).filter((p) => p.id !== projectId && p.id !== merged.id), merged],
              null,
            ),
          }));
          saveLocalProjects(workspaceId, (prev) => [
            ...prev.filter((p) => p.id !== projectId && p.id !== merged.id),
            merged,
          ]);
        };
        void (async () => {
          const initialVersion = patch.ifVersion ?? existing.version;
          if (initialVersion !== undefined && plane.updateWorkspaceProject) {
            const first = await plane
              .updateWorkspaceProject(accountId, projectId, { ...patch, ifVersion: initialVersion })
              .catch(() => null);
            if (first) return applyServerRecord(first);
          }
          const snapshot = plane.workspaceProjects
            ? await plane.workspaceProjects(accountId).catch(() => null)
            : null;
          if (!snapshot) return;
          const latest = snapshot.find((item) => item.id === projectId);
          if (latest && latest.version !== undefined && plane.updateWorkspaceProject) {
            const retried = await plane
              .updateWorkspaceProject(accountId, projectId, { ...patch, ifVersion: latest.version })
              .catch(() => null);
            if (retried) applyServerRecord(retried);
          } else if (!latest && plane.createWorkspaceProject) {
            const created = await plane
              .createWorkspaceProject(accountId, {
                ...(isValidWorkspaceProjectId(updated.id) ? { id: updated.id } : {}),
                name: updated.name,
                icon: updated.icon,
                color: updated.color,
                iconImage: updated.iconImage,
                folderIds: updated.folderIds,
              })
              .catch(() => null);
            if (created) applyServerRecord(created);
          }
        })();
      }
      const entry = list.find((w) => w.id === workspaceId);
      const preferredTarget = updated.machineId
        ? hosts.find((h) => h.id === updated.machineId && entry?.members.has(h.id))
        : undefined;
      const targets = preferredTarget ? [preferredTarget] : hosts;
      for (const host of targets) {
        const localWs = entry?.members.get(host.id);
        if (localWs && host.power() === "on") {
          void syncWorkspaceProjectUpdateOnHost(host, localWs, updated);
        }
      }
      return updated;
    },
    [hosts, list, plane, projects, registry, saveLocalProjects],
  );

  const archiveProject = useCallback(
    async (projectId: string): Promise<boolean> => {
      const workspaceId = currentNow.current;
      if (!workspaceId || !projectId) return false;
      setRemoteProjects((old) => {
        const list = old[workspaceId];
        if (!list) return old;
        return { ...old, [workspaceId]: list.filter((p) => p.id !== projectId) };
      });
      saveLocalProjects(workspaceId, (prev) => prev.filter((p) => p.id !== projectId));
      const accountId =
        (registry?.find((row) => row.id === workspaceId) as EdgeWorkspace | undefined)?.account_id ?? null;
      if (plane.archiveWorkspaceProject && accountId) {
        await plane.archiveWorkspaceProject(accountId, projectId).catch(() => false);
      }
      const entry = list.find((w) => w.id === workspaceId);
      for (const host of hosts) {
        const localWs = entry?.members.get(host.id);
        if (localWs && host.power() === "on") {
          void syncWorkspaceProjectDeleteOnHost(host, localWs, projectId);
        }
      }
      return true;
    },
    [hosts, list, plane, registry, saveLocalProjects],
  );

  const recordProjectTask = useCallback(
    (projectId: string, taskId: string, meta?: { hostId?: string; folderId?: string }) => {
      const workspaceId = currentNow.current;
      if (!workspaceId || !projectId || !taskId) return;
      const bare = bareTaskRef(taskId);
      const currentProject = projects.find((p) => p.id === projectId);
      saveLocalProjects(workspaceId, (prev) => {
        const existing = prev.find((p) => p.id === projectId);
        if (existing) {
          const nextIds = existing.taskIds.includes(taskId) ? existing.taskIds : [...existing.taskIds, taskId];
          return prev.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  sessionId: taskId,
                  ...(meta?.folderId !== undefined ? { sessionFolder: meta.folderId } : {}),
                  ...(meta?.hostId ? { sessionHost: meta.hostId } : {}),
                  taskIds: nextIds,
                  updatedAt: Date.now(),
                }
              : p,
          );
        }
        const remote = (remoteProjects[workspaceId] ?? []).find((p) => p.id === projectId);
        if (!remote) return prev;
        return [
          ...prev,
          {
            ...remote,
            sessionId: taskId,
            ...(meta?.folderId !== undefined ? { sessionFolder: meta.folderId } : {}),
            ...(meta?.hostId ? { sessionHost: meta.hostId } : {}),
            taskIds: [...new Set([...remote.taskIds, taskId])],
            updatedAt: Date.now(),
          },
        ];
      });
      const accountId =
        (registry?.find((row) => row.id === workspaceId) as EdgeWorkspace | undefined)?.account_id ?? null;
      if (accountId && plane.assignWorkspaceProjectTask) {
        void plane.assignWorkspaceProjectTask(accountId, bare, projectId).catch(() => false);
      }
      if (accountId && plane.updateWorkspaceProject && currentProject?.version !== undefined) {
        void plane
          .updateWorkspaceProject(accountId, projectId, {
            sessionId: bare,
            ifVersion: currentProject.version,
          })
          .then((server) => {
            if (!server) return;
            const merged = mergeServerProjectWithLocal(server, currentProject);
            setRemoteProjects((old) => ({
              ...old,
              [workspaceId]: mergeWorkspaceProjects(
                [...(old[workspaceId] ?? []).filter((p) => p.id !== projectId), merged],
                null,
              ),
            }));
          })
          .catch(() => {});
      }
    },
    [plane, projects, registry, remoteProjects, saveLocalProjects],
  );

  const current = list.find((w) => w.id === currentId) ?? null;
  const accountId = (registry?.find((row) => row.id === current?.id) as EdgeWorkspace | undefined)?.account_id ?? null;
  const hostsOfCurrent = useMemo(() => hosts.filter((h) => current?.members.has(h.id)), [hosts, current]);
  useFreeRouter(current);

  // Abrir un workspace cuya VM administrada está detenida la despierta en segundo plano con reintento programado acotado.
  useEffect(() => {
    const scope = plane.scope;
    const skip = new Set<string>(autoWaking.current);
    for (const host of hosts) {
      if (host.power() === "on") {
        const timer = autoWakeTimers.current.get(host.id);
        if (timer !== undefined) {
          clearTimeout(timer);
          autoWakeTimers.current.delete(host.id);
        }
        autoWakeFailures.current.delete(host.id);
        autoWakeUnstartable.current.delete(host.id);
      } else if (
        autoWakeUnstartable.current.has(host.id) ||
        autoWakeTimers.current.has(host.id) ||
        (autoWakeFailures.current.get(host.id) ?? 0) > AUTO_WAKE_BACKOFF_MS.length
      ) {
        skip.add(host.id);
      }
    }
    const targets = hostsOfCurrent.length ? hostsOfCurrent : hosts;
    for (const host of wakeableStoppedHosts(targets, skip)) {
      autoWaking.current.add(host.id);
      void host
        .wake()
        .then(() => {
          const timer = autoWakeTimers.current.get(host.id);
          if (timer !== undefined) {
            clearTimeout(timer);
            autoWakeTimers.current.delete(host.id);
          }
          autoWakeFailures.current.delete(host.id);
          autoWakeUnstartable.current.delete(host.id);
          return refresh();
        })
        .catch((error) => {
          if (scopeRef.current !== scope) return;
          if (error instanceof HostError && (error.code === "machine_asleep" || error.code === "machine_outdated")) {
            autoWakeUnstartable.current.add(host.id);
            return;
          }
          const count = autoWakeFailures.current.get(host.id) ?? 0;
          autoWakeFailures.current.set(host.id, count + 1);
          if (count >= AUTO_WAKE_BACKOFF_MS.length) return;
          const delay = AUTO_WAKE_BACKOFF_MS[count];
          const prev = autoWakeTimers.current.get(host.id);
          if (prev !== undefined) clearTimeout(prev);
          autoWakeTimers.current.set(
            host.id,
            setTimeout(() => {
              autoWakeTimers.current.delete(host.id);
              if (scopeRef.current === scope) setWakeRetryTick((n) => n + 1);
            }, delay),
          );
        })
        .finally(() => {
          autoWaking.current.delete(host.id);
        });
    }
  }, [hosts, hostsOfCurrent, tick, wakeRetryTick, refresh, plane.scope]);

  // `snapshot.agents` es el contexto sin carpeta (solo el workspace, con los del repo `.agents/` de la
  // cuenta que las máquinas aún no listan); `agentsIn(carpeta)`, el de una carpeta. Nunca globales.
  const accountAgents = useAccountAgents(current?.id ?? null);
  const shownSnapshot = useMemo(
    () => (snapshot ? { ...snapshot, agents: agentsInContext(snapshot.agents, accountAgents, null) } : snapshot),
    [snapshot, accountAgents],
  );
  const agentsIn = useMemo(() => {
    const byProject = new Map<string, Agent[]>();
    return (project: string | null): Agent[] => {
      if (!snapshot) return [];
      const key = project ?? "";
      let found = byProject.get(key);
      if (!found) byProject.set(key, (found = agentsInContext(snapshot.agents, accountAgents, project || null)));
      return found;
    };
  }, [snapshot, accountAgents]);
  const selectionReady =
    workspacePrefReady &&
    enumeratedScope === JSON.stringify(hosts.map((host) => host.id).sort()) &&
    (!current || snapshotScope === JSON.stringify([current.id, [...current.hosts].sort()]));
  const value = useMemo<Workspaces>(
    () => ({
      list,
      current,
      accountId,
      snapshot: shownSnapshot,
      agentsIn,
      loading,
      selectionReady,
      select,
      view,
      setView,
      projects,
      createProject,
      updateProject,
      archiveProject,
      recordProjectTask,
      hostsOfCurrent,
      reload,
    }),
    [
      list,
      current,
      accountId,
      shownSnapshot,
      agentsIn,
      loading,
      selectionReady,
      select,
      view,
      setView,
      projects,
      createProject,
      updateProject,
      archiveProject,
      recordProjectTask,
      hostsOfCurrent,
      reload,
    ],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
