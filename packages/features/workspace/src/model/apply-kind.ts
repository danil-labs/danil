/**
 * Qué hace la ventana con un arranque (`list_workspaces` / `workspaces_startup`)
 * frente al que ya aplicó. Es la única regla: `aplicar` (chat), la reconciliación
 * de la lista con el arranque (`reconciliar`) y el store del workspace la leen de aquí.
 *
 * - `switch`: cambió la clave `${context}|${active}`, no hay activo o el activo ya no
 *   está en la lista. Es una mudanza: lo de antes es de otro cliente y se limpia.
 * - `refresh`: el mismo workspace, pero cambiaron los workspaces listados o corrió una
 *   migración. Se releen material, tareas y máquinas sin cerrar nada de lo abierto.
 *   En Desk (`contextArrives`) también cuando el contexto llega al workspace ya abierto
 *   (`null` → organización): es la misma carpeta leída ahora por su organización.
 * - `none`: lo mismo que ya está aplicado.
 */
export type ApplyShape = {
  /** El contexto de sesión del arranque (la organización en la web); `null`/ausente en Desk. */
  context?: string | null;
  active: string | null;
  workspaces: readonly { id: string }[];
  migrations?: readonly unknown[];
};
export type ApplyKind = "switch" | "refresh" | "none";
export type ApplyOptions = { contextArrives?: boolean };

const applyKey = (shape: ApplyShape) => `${shape.context ?? ""}|${shape.active ?? ""}`;
const listedIds = (shape: ApplyShape) => shape.workspaces.map((w) => w.id).sort().join("\n");

export function classifyApply(applied: ApplyShape | null, next: ApplyShape, options: ApplyOptions = {}): ApplyKind {
  if (!applied || next.active === null) return "switch";
  const arrives = options.contextArrives === true && !applied.context && !!next.context && applied.active === next.active;
  if (!arrives && applyKey(applied) !== applyKey(next)) return "switch";
  if (!next.workspaces.some((w) => w.id === next.active)) return "switch";
  if (arrives) return "refresh";
  if (listedIds(applied) !== listedIds(next)) return "refresh";
  if ((applied.migrations?.length ?? 0) !== (next.migrations?.length ?? 0)) return "refresh";
  return "none";
}

/**
 * Al llegar `workspaces_startup` con `previa` (la lista ligera) ya aplicada: se reaplica
 * si `classifyApply` ve algo que hacer; si no, nada, y la tarea que la persona ya abrió
 * sigue abierta. `aplicar` decide después si ese algo es mudanza o relectura.
 */
export function reconciliar(previa: ApplyShape | null, arranque: ApplyShape): "aplicar" | "nada" {
  return classifyApply(previa, arranque) === "none" ? "nada" : "aplicar";
}
