import type { OpenTaskLinkDetail } from "../../../ui/src/lib/chat/links.ts";

export type TaskLinkRow = {
  readonly id: string;
  readonly folder?: string;
  readonly machine?: string;
};

export type ResolveTaskLinkDeps = {
  /** Filas cargadas en la ventana, agrupadas por carpeta. */
  sessionsByFolder: Readonly<Record<string, readonly TaskLinkRow[]>>;
  /** Convierte `(machine, rawTaskId)` en el id de panel (`machine~raw` en remota, `raw` en local). */
  panelIdFor: (machine: string, task: string) => string;
  /** Máquina predeterminada de la ventana en Web (sin motor local); `null` en Desk. */
  windowMachineId?: string | null;
  /** Separador entre prefijo de máquina e id crudo (por omisión `"~"`). */
  sep?: string;
};

export type ResolvedTaskLinkTarget = {
  folder: string;
  id: string;
};

function findMatchInRows(
  rows: readonly TaskLinkRow[],
  raw: string,
  sep: string,
  preferredMachine?: string,
): TaskLinkRow | null {
  const exact = rows.find((row) => row.id === raw);
  if (exact) return exact;
  const suffix = `${sep}${raw}`;
  const suffixed = rows.filter((row) => row.id.endsWith(suffix));
  if (preferredMachine) {
    const onMachine = suffixed.find((row) => row.machine === preferredMachine || row.id === `${preferredMachine}${suffix}`);
    if (onMachine) return onMachine;
  }
  return suffixed.length === 1 ? suffixed[0] : null;
}

/**
 * Resuelve un enlace interno del chat (`danil://task` o esquema legado) al par
 * `{ folder, id }` que usa el panel. Los enlaces emitidos por el CLI llevan el
 * id crudo del motor sin prefijo de máquina; en Web y en tareas remotas de Desk
 * el panel identifica cada fila como `<máquina>~<id>`, y abrir el id sin prefijo
 * haría que el riel lo descarte y abra un borrador vacío.
 */
export function resolveTaskLinkTarget(
  target: OpenTaskLinkDetail,
  deps: ResolveTaskLinkDeps,
): ResolvedTaskLinkTarget {
  const sep = deps.sep ?? "~";
  const raw = target.task;
  const fromChat = target.machine ? deps.panelIdFor(target.machine, raw) : null;

  // 1. Si viene la máquina del chat y ya existe una fila con ese id de panel, úsala (y su carpeta actual).
  if (fromChat) {
    const inTargetFolder = (deps.sessionsByFolder[target.folder] ?? []).find((row) => row.id === fromChat);
    if (inTargetFolder) return { folder: target.folder, id: inTargetFolder.id };
    for (const [folder, rows] of Object.entries(deps.sessionsByFolder)) {
      const hit = rows.find((row) => row.id === fromChat);
      if (hit) return { folder, id: hit.id };
    }
  }

  // 2. Busca coincidencia por id crudo o sufijo `<máquina>~<id>` en la carpeta destino.
  const folderRows = deps.sessionsByFolder[target.folder];
  if (folderRows) {
    const hit = findMatchInRows(folderRows, raw, sep, target.machine);
    if (hit) return { folder: target.folder, id: hit.id };
  }

  // 3. Si la tarea se movió de carpeta, busca una coincidencia única en el resto del workspace.
  const crossFolderHits: ResolvedTaskLinkTarget[] = [];
  for (const [folder, rows] of Object.entries(deps.sessionsByFolder)) {
    if (folder === target.folder) continue;
    const hit = findMatchInRows(rows, raw, sep, target.machine);
    if (hit) crossFolderHits.push({ folder, id: hit.id });
  }
  if (crossFolderHits.length === 1) return crossFolderHits[0];

  // 4. Si aún no está en el riel (recién creada, archivada o subtarea), conserva el prefijo de máquina.
  if (fromChat) return { folder: target.folder, id: fromChat };
  if (deps.windowMachineId) return { folder: target.folder, id: deps.panelIdFor(deps.windowMachineId, raw) };
  return { folder: target.folder, id: raw };
}

export type OpenTaskLinkDeps = {
  activeWorkspace: () => string | null;
  resolveTarget: (target: OpenTaskLinkDetail) => ResolvedTaskLinkTarget;
  readTask: (folder: string, id: string) => Promise<{ id?: string | null } | null | undefined>;
  openSession: (folder: string, id: string) => Promise<void> | void;
  onOtherWorkspace: () => void;
  onError: (error: unknown) => void;
};

/** Valida, lee y abre la tarea destino de un enlace del chat en el workspace activo. */
export async function openTaskLink(
  target: OpenTaskLinkDetail | null | undefined,
  deps: OpenTaskLinkDeps,
): Promise<boolean> {
  if (!target || target.workspace !== deps.activeWorkspace()) {
    deps.onOtherWorkspace();
    return false;
  }
  const candidate = deps.resolveTarget(target);
  try {
    const loaded = await deps.readTask(candidate.folder, candidate.id);
    if (target.workspace !== deps.activeWorkspace()) return false;
    const panelId = typeof loaded?.id === "string" && loaded.id ? loaded.id : candidate.id;
    await deps.openSession(candidate.folder, panelId);
    return true;
  } catch (error) {
    deps.onError(error);
    return false;
  }
}
