import { taskPriority } from "../../../../ui/src/index.ts";
import { delegatedAttention, taskDescendants } from "../../../../ui/src/lib/tasks/index.ts";
import type { SessionRow } from "../screens/Sessions";

export { delegatedAttention };

export type LaunchKind = "session" | "subtask";

/** Una sesión par raíz es una sesión independiente, no una subtarea del creador. */
export function launchKindOfRow(row: Pick<SessionRow, "root_peer"> | null | undefined): LaunchKind {
  return row?.root_peer ? "session" : "subtask";
}

/** Subtareas propias del panel: excluye sesiones par raíz y todo lo que cuelga de ellas. */
export function subtaskRowsOf(rows: readonly SessionRow[]): SessionRow[] {
  const peers = rows.filter((row) => row.root_peer);
  if (!peers.length) return [...rows];
  const outside = new Set([...peers, ...taskDescendants(rows, peers)].map((row) => row.id));
  return rows.filter((row) => !outside.has(row.id));
}

/** Filas de la tarjeta de lanzamiento en el chat: una sesión par no anida sus subtareas bajo el creador. */
export function launchCardRows(rows: readonly SessionRow[], resolved: SessionRow): SessionRow[] {
  return resolved.root_peer ? [resolved] : [resolved, ...taskDescendants(rows, [resolved])];
}

/** El riel enseña lo pendiente: `list_delegated_sessions` trae también las archivadas, que solo pinta la tarjeta del lanzamiento. */
export function delegatedRailRows(rows: SessionRow[], all: boolean, live: readonly string[], approvals: readonly string[]): SessionRow[] {
  const pending = rows.filter(row => !row.archived);
  return all ? pending : pending.filter(row => taskPriority(delegatedAttention([row], live, approvals)));
}
