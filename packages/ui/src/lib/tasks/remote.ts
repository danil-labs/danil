/**
 * Hijas remotas: una tarea que otra máquina mandó crear aquí trae `remote_parent`,
 * su coordinador allá. Decide la fila, no lo que anuncia su máquina: un motor sin
 * `remote_child_v1` no lo escribe. Escritorio, web y teléfono agrupan igual.
 * Si el coordinador no está en la lista, la hija sale suelta con `remote_orphan`.
 * No se compara con `/v1/machines`: `remote_parent.machine` puede ser un `cmp_…`
 * viejo o el `mch_…` de hoy, y que la tarea se vea gana a que cuelgue.
 * Profundidad, terminación y cascada son del motor.
 */

export const REMOTE_CHILD_FEATURE = "remote_child_v1";

/** El coordinador de una hija remota, como lo dice el motor de la hija. */
export type RemoteParent = { machine: string; workspace?: string | null; task: string; request_id?: string | null };

export type RemoteRow = {
  id: string;
  machine?: string | null;
  remote_parent?: unknown;
  remote_launcher?: string | null;
  /** Hija remota cuyo coordinador no está en la lista (`withRemoteLaunchers`). */
  remote_orphan?: boolean;
};

/**
 * Cómo lee las hijas remotas un cliente: `idOf` da el id con que la lista
 * conoce la tarea `task` de `machine` (en el panel, `máquina~id`; la de la
 * ventana, sin prefijo; en el teléfono, `máquina/id`).
 */
export type RemoteScope = {
  idOf(machine: string, task: string): string;
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** `remote_parent` si la fila trae uno que se entiende; si no, `null`. */
export function remoteParentOf(row: Pick<RemoteRow, "remote_parent">): RemoteParent | null {
  const p = row.remote_parent;
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  const { machine, workspace, task, request_id } = p as Record<string, unknown>;
  if (!text(machine) || !text(task)) return null;
  return { machine: text(machine), workspace: text(workspace) || null, task: text(task), request_id: text(request_id) || null };
}

/** El id de lista del coordinador de una hija remota, o `null` si la fila no lo es. */
export function remoteLauncherOf(row: Pick<RemoteRow, "remote_parent">, scope: RemoteScope): string | null {
  const parent = remoteParentOf(row);
  return parent ? scope.idOf(parent.machine, parent.task) || null : null;
}

/**
 * Pone `remote_launcher` si el coordinador está entre `known` (por omisión, los
 * ids de `rows`; quien parte por carpeta pasa los de todas) y `remote_orphan` si
 * no. Una fila que ya estaba bien sale igual (la misma referencia).
 */
export function withRemoteLaunchers<R extends RemoteRow>(rows: readonly R[], scope: RemoteScope, known?: ReadonlySet<string>): R[] {
  const ids = known ?? new Set(rows.map((row) => row.id));
  return rows.map((row) => {
    const wanted = remoteLauncherOf(row, scope);
    const launcher = wanted !== null && wanted !== row.id && ids.has(wanted) ? wanted : null;
    const orphan = wanted !== null && launcher === null;
    if ((row.remote_launcher ?? null) === launcher && !!row.remote_orphan === orphan) return row;
    const { remote_launcher: _launcher, remote_orphan: _orphan, ...rest } = row;
    return { ...rest, ...(launcher !== null ? { remote_launcher: launcher } : {}), ...(orphan ? { remote_orphan: true } : {}) } as R;
  });
}
