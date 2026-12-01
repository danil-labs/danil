/**
 * La lista plana de tareas y su único filtro: carpetas, agente, agrupar y ordenar. Es la vista del sidebar del escritorio (#151) y la de la lista del
 * teléfono; las palabras de cada opción viven en `SIDEBAR_LABELS` de
 * `packages/ui` (el escritorio las lee de `shell.sidebar.view.*`).
 */
import { type TaskActivity, type TaskState, taskPriority } from "../../index.ts";
import { type WorkState, WORK_STATES } from "./workState.ts";

/** Qué enseña la lista de tareas. `folders` vacío son todas las carpetas. */
export type SidebarView = {
  folders: string[];
  agent: string | null;
  group: SidebarGrouping;
  sort: SidebarSort;
};

export type SidebarGrouping = "none" | "folder" | "status" | "agent" | "provider" | "machine";
export type SidebarSection = "active";
/**
 * El orden dentro de cada grupo: `created` la más nueva primero, `recent` la
 * que se movió hace menos y `status` lo que te necesita arriba (`statusRank`).
 */
export type SidebarSort = "created" | "recent" | "status";

export const DEFAULT_SIDEBAR_VIEW: SidebarView = {
  folders: [],
  agent: null,
  group: "folder",
  sort: "created",
};

export const GROUPINGS: readonly SidebarGrouping[] = ["none", "folder", "status", "agent", "provider", "machine"];
export const SORTS: readonly SidebarSort[] = ["created", "recent", "status"];

/** Lo que la lista sabe de una fila (`SessionRow`) y basta para colocarla. */
export type SidebarTask = {
  id: string;
  folder?: string | null;
  agent?: string | null;
  provider?: string | null;
  /** La máquina que la corre si no es la de la ventana; sin ella, es de esta. */
  machine?: string | null;
  pinned?: boolean | null;
  chat_de_agente?: boolean;
  inbox?: boolean;
  archived?: boolean | null;
  esperando: boolean;
  outcome?: "delivered" | "failed" | "interrupted" | null;
  sin_ver?: boolean;
  stage?: "in_progress" | "review" | "done" | null;
  delegated_activity?: TaskActivity;
  created_at?: number;
  updated_at?: number;
  /** Cuándo cerró su último turno; un motor anterior no lo manda. */
  last_turn_at?: number | null;
};

export type SidebarContext<T extends SidebarTask = SidebarTask> = {
  /** Tareas con un turno en marcha (`vivas`). */
  live: Iterable<string>;
  /** Estado de Git/kn ya resuelto al árbol compartido de la tarea. */
  workStateOf?: (task: T) => WorkState;
  /** Tareas paradas esperando que se apruebe una acción (`aprobando`). */
  approving: Iterable<string>;
  /** De qué carpeta es la tarea; por omisión `task.folder`. */
  folderOf?: (task: T) => string | null | undefined;
  /** En qué máquina corre; por omisión `task.machine`, y `""` es esta. */
  machineOf?: (task: T) => string | null | undefined;
};

export type SidebarGroup<T> = {
  kind: "section" | "folder" | "status" | "agent" | "provider" | "machine";
  /** Sección, id de carpeta, estado, Danil Bot, proveedor IA o máquina; `""` es sin carpeta, sin Danil Bot, sin proveedor o esta máquina. */
  key: string;
  /**
   * Solo en una carpeta con tareas en más de una máquina: cada máquina es su
   * propio grupo, porque en disco son clones distintos. `""` es esta máquina.
   */
  machine?: string;
  tasks: T[];
};

export type SidebarStatusKey = WorkState;

/**
 * Un agente con otra mayúscula es el mismo agente: en Windows y macOS su
 * carpeta es una sola, y una tarea guarda el nombre como se escribió.
 */
export function sameAgent(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

/** Una opción de «Agente» del filtro; `installed` falso es un agente que ya no está pero tiene tareas. */
export type AgentOption = { name: string; installed: boolean };

/**
 * Las opciones de «Agente»: los instalados y, de los desinstalados, solo los
 * que aún tienen tareas sin archivar. Sin repetir un agente por mayúsculas;
 * manda como se escribe el instalado. Primero los instalados, por nombre.
 */
export function agentOptions(installed: Iterable<string>, tasks: Iterable<SidebarTask>): AgentOption[] {
  const options = new Map<string, AgentOption>();
  for (const name of installed) {
    if (name && !options.has(name.toLowerCase())) options.set(name.toLowerCase(), { name, installed: true });
  }
  for (const task of tasks) {
    const name = task.agent;
    if (name && !task.archived && !options.has(name.toLowerCase())) options.set(name.toLowerCase(), { name, installed: false });
  }
  const byName = (a: AgentOption, b: AgentOption) => {
    const x = a.name.toLowerCase(), y = b.name.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  };
  return [...options.values()].sort((a, b) => Number(b.installed) - Number(a.installed) || byName(a, b));
}

/** Una vista guardada, tal cual o reparada: lo que no se entiende vuelve al valor por defecto. */
export function sanitizeSidebarView(raw: unknown): SidebarView {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_SIDEBAR_VIEW };
  const v = raw as Record<string, unknown>;
  const folders = Array.isArray(v.folders)
    ? [...new Set(v.folders.filter((f): f is string => typeof f === "string" && f !== ""))]
    : [];
  return {
    folders,
    agent: typeof v.agent === "string" && v.agent !== "" ? v.agent : null,
    group: GROUPINGS.includes(v.group as SidebarGrouping) ? (v.group as SidebarGrouping) : DEFAULT_SIDEBAR_VIEW.group,
    sort: SORTS.includes(v.sort as SidebarSort) ? (v.sort as SidebarSort) : DEFAULT_SIDEBAR_VIEW.sort,
  };
}

/** Igual que la fila del historial: sin valor del backend, el chat del agente y la bandeja van fijados. */
export function isPinned(task: SidebarTask): boolean {
  return task.pinned ?? (!!task.chat_de_agente || task.inbox === true);
}

function has(ids: Iterable<string>, id: string): boolean {
  if (ids instanceof Set) return ids.has(id);
  if (Array.isArray(ids)) return ids.includes(id);
  for (const x of ids) if (x === id) return true;
  return false;
}

/** La actividad que pinta la marca de estado de esta fila. */
export function activityOf(task: SidebarTask, ctx: Pick<SidebarContext, "live" | "approving">): TaskActivity {
  return task.delegated_activity ?? {
    aprobando: has(ctx.approving, task.id),
    viva: has(ctx.live, task.id),
    esperando: task.esperando,
    outcome: task.outcome,
    sinVer: task.sin_ver,
  };
}

/** Si el estado pide a la persona: aprobar, contestar o mirar un fallo. */
export function needsYou(state: TaskState | null): boolean {
  return state === "approving" || state === "asked" || state === "failed";
}

export function statusKeyOf<T extends SidebarTask>(task: T, ctx: Pick<SidebarContext<T>, "workStateOf">): SidebarStatusKey {
  return ctx.workStateOf?.(task) ?? "unknown";
}

/** La última vez que la tarea se movió, como la hora de su tarjeta. */
export function lastActivity(task: SidebarTask): number {
  return task.last_turn_at ?? task.updated_at ?? task.created_at ?? 0;
}

/**
 * El lugar de una tarea al ordenar por estado: primero lo que te necesita
 * (aprobar, contestar, un fallo), luego lo terminado sin ver, lo que trabaja,
 * lo que detuviste y al final lo ya visto.
 */
export function statusRank(task: SidebarTask, ctx: Pick<SidebarContext, "live" | "approving">): number {
  const state = taskPriority(activityOf(task, ctx));
  if (needsYou(state)) return 0;
  switch (state) {
    case "unseen": return 1;
    case "working": return 2;
    case "interrupted": return 3;
    default: return 4;
  }
}

/** Las fijadas arriba y, debajo, el orden de la vista; a igualdad, el de entrada. */
function arrange<T extends SidebarTask>(tasks: T[], sort: SidebarSort, ctx: Pick<SidebarContext, "live" | "approving">): T[] {
  return tasks.map((task, i) => ({
    task, i,
    rank: sort === "status" ? statusRank(task, ctx) : 0,
    when: sort === "created" ? 0 : lastActivity(task),
  }))
    .sort((a, b) => Number(isPinned(b.task)) - Number(isPinned(a.task)) || a.rank - b.rank || b.when - a.when || a.i - b.i)
    .map(({ task }) => task);
}

function groupBy<T extends SidebarTask>(tasks: T[], keyOf: (task: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const task of tasks) {
    const key = keyOf(task);
    const list = groups.get(key);
    if (list) list.push(task);
    else groups.set(key, [task]);
  }
  return groups;
}

/**
 * Filtra por carpetas y agente y reparte en grupos, conservando el orden de
 * entrada (la más nueva primero). Sin agrupar devuelve siempre una sola
 * sección, con cada tarea en su sitio (la que te necesita lo dice su marca);
 * agrupando, solo los grupos con tareas.
 */
export function applySidebarView<T extends SidebarTask>(
  tasks: readonly T[],
  view: SidebarView,
  ctx: SidebarContext<T>,
): SidebarGroup<T>[] {
  const folderOf = (task: T) => (ctx.folderOf ? ctx.folderOf(task) : task.folder) ?? "";
  const visible = tasks.filter((task) => !task.archived
    && (view.folders.length === 0 || view.folders.includes(folderOf(task)))
    && (view.agent === null || sameAgent(task.agent, view.agent)));

  const sort = view.sort ?? DEFAULT_SIDEBAR_VIEW.sort;
  const pinnedFirst = (list: T[]) => arrange(list, sort, ctx);
  if (view.group === "none") return [{ kind: "section", key: "active", tasks: pinnedFirst(visible) }];

  let groups: Map<string, T[]>;
  let order: string[];
  if (view.group === "status") {
    groups = groupBy(visible, (task) => statusKeyOf(task, ctx));
    order = [...WORK_STATES];
  } else if (view.group === "machine") {
    // Esta máquina primero; las demás, en el orden en que aparece su tarea más nueva.
    groups = groupBy(visible, (task) => task.machine ?? "");
    order = ["", ...[...groups.keys()].filter((key) => key !== "")];
  } else if (view.group === "agent") {
    // Un Danil Bot con otra mayúscula cae en el mismo grupo, con el nombre de su tarea más nueva.
    const spelling = new Map<string, string>();
    for (const task of visible) {
      const name = task.agent?.trim();
      if (name && !spelling.has(name.toLowerCase())) spelling.set(name.toLowerCase(), name);
    }
    const agentOf = (task: T) => {
      const name = task.agent?.trim();
      return name ? (spelling.get(name.toLowerCase()) ?? name) : "";
    };
    groups = groupBy(visible, agentOf);
    order = [...[...groups.keys()].filter((key) => key !== ""), ""];
  } else if (view.group === "provider") {
    const providerOf = (task: T) => task.provider?.trim().toLowerCase() || "";
    groups = groupBy(visible, providerOf);
    order = [...[...groups.keys()].filter((key) => key !== ""), ""];
  } else {
    groups = groupBy(visible, folderOf);
    order = [...[...groups.keys()].filter((key) => key !== ""), ""];
  }
  const kind = view.group;
  const machineOf = (task: T) => (ctx.machineOf ? ctx.machineOf(task) : task.machine) ?? "";
  return order.filter((key) => groups.has(key)).flatMap((key): SidebarGroup<T>[] => {
    const tasks = groups.get(key)!;
    // Una carpeta en dos máquinas son dos clones: un grupo por máquina, esta primero
    // y las demás por su tarea más nueva. En una sola máquina, el grupo de siempre.
    const byMachine = kind === "folder" && key !== "" ? groupBy(tasks, machineOf) : null;
    if (!byMachine || byMachine.size < 2) return [{ kind, key, tasks: pinnedFirst(tasks) }];
    const machines = [...byMachine.keys()].sort((a, b) => Number(b === "") - Number(a === ""));
    return machines.map((machine) => ({ kind, key, machine, tasks: pinnedFirst(byMachine.get(machine)!) }));
  });
}

/** La clave de un grupo para listas y plegado: la de la carpeta, más la máquina si se partió. */
export function groupKey(group: Pick<SidebarGroup<unknown>, "kind" | "key" | "machine">): string {
  return group.machine === undefined ? `${group.kind}:${group.key}` : `${group.kind}:${group.key}@${group.machine}`;
}

/** Cuántas opciones del filtro no están en su valor por defecto: el número del botón. */
export function nonDefaultCount(view: SidebarView): number {
  return Number(view.folders.length > 0)
    + Number(view.agent !== null)
    + Number(view.group !== DEFAULT_SIDEBAR_VIEW.group)
    + Number((view.sort ?? DEFAULT_SIDEBAR_VIEW.sort) !== DEFAULT_SIDEBAR_VIEW.sort);
}
