import { createSignal, createEffect, on, type Accessor } from "solid-js";
import { hasBusinessChannels, readPlanAccess } from "../../../platform-client/src/organization-access.ts";
import { CORE_RAIL_SECTION_IDS } from "./rail-layout";

/**
 * Las entradas del riel que abren módulos de canales de Danil Agents (Inventario y Campañas) y, en el menú de
 * Conexiones, Canales y Conectores: solo Business (Team con edición Business) y Enterprise (decisión de
 * Mauricio, 2026-12-01). El Inbox único se queda para todos.
 */
export const BUSINESS_RAIL_SECTIONS: readonly string[] = [CORE_RAIL_SECTION_IDS.INVENTORY, CORE_RAIL_SECTION_IDS.CAMPAIGNS];

/**
 * Si el workspace activo enseña esas entradas. Fail-closed: mientras no se sabe, o si treasury no responde,
 * no salen. Solo decide qué se pinta; la autorización la hace el servicio.
 */
export function createBusinessChannels(workspace: Accessor<string | null | undefined>): Accessor<boolean> {
  const [allowed, setAllowed] = createSignal(false);
  createEffect(on(workspace, (scope) => {
    setAllowed(false);
    if (!scope) return;
    void readPlanAccess(scope).then((access) => {
      if (workspace() === scope) setAllowed(hasBusinessChannels(access));
    });
  }));
  return allowed;
}
