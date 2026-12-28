import type { SessionRailGroup } from "./session-groups.ts";
import { classifyPlanState } from "../../../host/src/platform.ts";
import { type PickerDestination, pickerDestination } from "../../../session/src/workspace-picker.ts";
import type { WebRailCatalogSnapshot } from "../../../session/src/web-rail-catalog.ts";

/**
 * Los workspaces de un grupo que tienen cuadro en el riel: los agregados y el abierto. Mientras el catálogo o los
 * agregados no contestan, los últimos conocidos (`kept`); un catálogo que sí contestó y ya no lista uno lo quita.
 */
export function railTileWorkspaces<W extends { id: string }>(group: { available: readonly W[] | null; added: ReadonlySet<string> | null; kept?: readonly W[] }, open: string | null): readonly W[] {
  if (group.available && group.added) return group.available.filter((w) => group.added?.has(w.id) || w.id === open);
  const kept = (group.kept ?? []).filter((w) => !group.available || group.available.some((row) => row.id === w.id));
  const opened = (group.available ?? []).filter((w) => w.id === open && !kept.some((row) => row.id === w.id));
  return [...kept, ...opened];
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

const isConfirmedFreePlan = (plan: string | null | undefined): boolean => classifyPlanState(plan) === "free";

/**
 * La web de una cuenta solo Free sin workspaces: exige catálogo 200 completo y todas las familias leídas.
 * Cualquier organización pendiente de admitir, de pago, con plan desconocido, unavailable o con workspaces devuelve false.
 */
export function freeWithoutWorkspaces(
  groups: readonly Pick<SessionRailGroup, "plan" | "free" | "available" | "settled" | "empty_reason">[] | null | undefined,
  catalog: WebRailCatalogSnapshot | null | undefined,
): boolean {
  if (!groups?.length) return false;
  if (!catalog || catalog.status !== "ok" || !catalog.organizations.length) return false;
  const groupsAllFreeEmpty = groups.every(
    (g) =>
      g.settled === true &&
      isConfirmedFreePlan(g.plan) &&
      !g.free &&
      Array.isArray(g.available) &&
      g.available.length === 0 &&
      (!g.empty_reason || g.empty_reason === "no_workspace_access"),
  );
  if (!groupsAllFreeEmpty) return false;
  return catalog.organizations.every(
    (org) =>
      !org.admission_required &&
      Boolean(org.context_id) &&
      isConfirmedFreePlan(org.plan) &&
      org.catalog_state === "empty" &&
      org.workspace_count === 0,
  );
}

/** El paso del alta pagada que quedó pendiente (F7): nombrar la organización Team o crear su primer workspace. */
export type PendingPlanWelcome = { org: string; name: string | null; step: "name" | "workspace" };

/**
 * F7: la organización de pago cuya alta quedó a medias, según lo que publica el servidor (no la pestaña que volvió de
 * Stripe): su nombre sigue provisional (`name_state`, opcional) o el catálogo confirma que no tiene ningún workspace.
 * Solo cuenta quien puede terminarla (owner o admin de una organización activa y de pago, la misma regla que el
 * «Crear tu primer workspace» del «+»). Un catálogo sin leer, en error o un grupo sin asentar no cuenta.
 */
export function pendingPlanWelcome(
  groups: readonly Pick<SessionRailGroup, "org" | "org_name" | "context_id" | "plan" | "role" | "status" | "available" | "settled" | "free">[] | null | undefined,
  catalog: WebRailCatalogSnapshot | null | undefined,
): PendingPlanWelcome | null {
  if (!groups?.length || !catalog || catalog.status !== "ok") return null;
  for (const group of groups) {
    if (!group.org || group.settled !== true || group.free || !Array.isArray(group.available)) continue;
    const entry = catalog.organizations.find((org) => org.org === group.org && org.context_id === group.context_id);
    if (!entry || entry.admission_required) continue;
    const manages = pickerDestination({ admission_required: false, catalog_state: "empty", plan: group.plan, role: group.role ?? null, status: group.status ?? null }, 0) === "create_first";
    if (!manages) continue;
    const step = entry.name_state === "provisional" ? "name"
      : entry.catalog_state === "empty" && entry.workspace_count === 0 && group.available.length === 0 ? "workspace"
      : null;
    if (step) return { org: group.org, name: group.org_name ?? null, step };
  }
  return null;
}

type DestinationGroup = Pick<SessionRailGroup, "plan" | "role" | "status" | "suspension_reason" | "available" | "added" | "empty_reason" | "free">;

/**
 * El destino de un grupo de sesión en el «+» (Desk y el primer paso de la web), con la misma regla que el selector web
 * (`pickerDestination`, regla 11): las filas que se pueden agregar, «Crear tu primer workspace» o nada.
 * `unavailable` (el catálogo aún no responde) conserva su estado con reintento.
 */
export function sessionDestination(group: DestinationGroup): PickerDestination | "unavailable" {
  const addable = (group.available ?? []).filter((w) => !group.added?.has(w.id)).length + (group.free && !group.added?.has(group.free.id) ? 1 : 0);
  if (!group.empty_reason && !group.available) return "unavailable";
  const catalog_state = group.empty_reason || !(group.available?.length) ? "empty" : "listed";
  const destination = pickerDestination({ admission_required: false, catalog_state, plan: group.plan, role: group.role ?? null, status: group.status ?? null, suspension_reason: group.suspension_reason ?? null }, addable);
  // Con workspaces, pero todos ya en el riel: no hay nada que agregar ahí.
  return destination === "hidden" && catalog_state === "listed" ? "hidden" : destination;
}

/** Regla 11: todas las organizaciones conocidas son Free (sin el plan no se asume Free). */
export function freeOnlyGroups(groups: readonly Pick<SessionRailGroup, "plan">[] | null | undefined): boolean {
  return !!groups?.length && groups.every((g) => isConfirmedFreePlan(g.plan));
}
