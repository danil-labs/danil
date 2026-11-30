import type { SessionRailGroup } from "./session-groups.ts";
import { isPaidPlanKey } from "../../../host/src/platform.ts";
import { type PickerDestination, pickerDestination } from "../../../session/src/workspace-picker.ts";

/** Los workspaces de un grupo que tienen cuadro en el riel: los agregados y el abierto. */
export function railTileWorkspaces<W extends { id: string }>(group: { available: readonly W[] | null; added: ReadonlySet<string> | null }, open: string | null): readonly W[] {
  return (group.available ?? []).filter((w) => group.added?.has(w.id) || w.id === open);
}

/**
 * Los cuadros del riel: solo el catálogo de cada contexto (los agregados y el abierto).
 * La máquina no agrega ni quita cuadros, así que aquí no entra su inventario.
 */
export function sessionVisible(open: string | null, groups: readonly SessionRailGroup[]): { id: string; name: string; logo: string | null }[] {
  const rows = groups.flatMap((g) => railTileWorkspaces(g, open).map((w) => ({ id: w.id, name: w.name, logo: w.logo ?? null })));
  return rows.filter((w, i) => rows.findIndex((row) => row.id === w.id) === i);
}

/** `free` solo lo puede aportar la unión de E1 y W1a; el nombre o la máquina no lo clasifican. */
export function freeSessionRow(group: Pick<SessionRailGroup, "plan" | "free" | "empty_reason">) {
  return !group.empty_reason && group.plan === "free" ? group.free ?? null : null;
}

export function sessionStartTarget(list: readonly { id: string }[], open: string | null, hidden: ReadonlySet<string>, groups: readonly SessionRailGroup[]): string | null {
  if (!open || groups.some((g) => !g.available || !g.added)) return null;
  const group = groups.find((g) => g.available?.some((w) => w.id === open));
  if (!group || group.added?.has(open)) return null;
  const first = groups.flatMap((g) => (g.available ?? []).filter((w) => g.added?.has(w.id)))[0];
  const ids = new Set(groups.flatMap((g) => (g.available ?? []).map((w) => w.id)));
  return first?.id ?? list.find((w) => !ids.has(w.id) && !hidden.has(w.id))?.id ?? null;
}

/**
 * La web de una cuenta solo Free y sin ningún workspace (ni el personal en una computadora): no hay dónde crear
 * uno aquí (Free corre en Danil Desk, sin VM). Solo con todas las familias ya leídas; un error o una sesión
 * vencida no cuenta como vacío.
 */
export function freeWithoutWorkspaces(groups: readonly Pick<SessionRailGroup, "plan" | "free" | "available" | "settled" | "empty_reason">[] | null | undefined): boolean {
  if (!groups?.length) return false;
  return groups.every((g) => g.settled === true && g.plan === "free" && !g.free && (g.available?.length ?? 0) === 0 && (!g.empty_reason || g.empty_reason === "no_workspace_access"));
}

type DestinationGroup = Pick<SessionRailGroup, "plan" | "role" | "status" | "available" | "added" | "empty_reason" | "free">;

/**
 * El destino de un grupo de sesión en el «+» (Desk y el primer paso de la web), con la misma regla que el selector web
 * (`pickerDestination`, regla 11): las filas que se pueden agregar, «Crear tu primer workspace» o nada.
 * `unavailable` (el catálogo aún no responde) conserva su estado con reintento.
 */
export function sessionDestination(group: DestinationGroup): PickerDestination | "unavailable" {
  const addable = (group.available ?? []).filter((w) => !group.added?.has(w.id)).length + (group.free && !group.added?.has(group.free.id) ? 1 : 0);
  if (!group.empty_reason && !group.available) return "unavailable";
  const catalog_state = group.empty_reason || !(group.available?.length) ? "empty" : "listed";
  const destination = pickerDestination({ admission_required: false, catalog_state, plan: group.plan, role: group.role ?? null, status: group.status ?? null }, addable);
  // Con workspaces, pero todos ya en el riel: no hay nada que agregar ahí.
  return destination === "hidden" && catalog_state === "listed" ? "hidden" : destination;
}

/** Regla 11: todas las organizaciones conocidas son Free (sin el plan no se asume Free). */
export function freeOnlyGroups(groups: readonly Pick<SessionRailGroup, "plan">[] | null | undefined): boolean {
  return !!groups?.length && groups.every((g) => !!g.plan && !isPaidPlanKey(g.plan));
}
