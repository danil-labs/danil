import { createEffect, createSignal, on, onCleanup, type Accessor } from "solid-js";
import { capabilities } from "../../../host/src/platform";
import { peekPlanAccess, readPlanAccess } from "../../../platform-client/src/organization-access.ts";
import { activeWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { CHANNELS_PLAN_GATE_ENABLED, showsBusinessChannels } from "./business-channels-rule.ts";
import { CORE_RAIL_SECTION_IDS } from "./rail-layout";
import { resolveActivePlatformContext } from "./session-groups";

/**
 * Las entradas del riel que abren módulos de canales de Danil Agents (Inventario y Campañas) y, en el menú de
 * Conexiones, Canales y Conectores: en la web solo Business (Team con edición Business) y Enterprise (decisión
 * de Mauricio, 2026-12-01). El Inbox único se queda para todos.
 */
export const BUSINESS_RAIL_SECTIONS: readonly string[] = [CORE_RAIL_SECTION_IDS.INVENTORY, CORE_RAIL_SECTION_IDS.CAMPAIGNS];

/**
 * Si el workspace activo enseña esas entradas. Con el filtro apagado (`CHANNELS_PLAN_GATE_ENABLED`, decisión de
 * Alejandro 2026-12-02), siempre y sin leer el plan. Desk: siempre (ver `business-channels-rule.ts`). Web: lee el plan
 * del contexto real y descarta una respuesta de otra organización. Con una lectura vigente de ese contexto se usa
 * al momento (sin parpadeo); mientras resuelve se conserva lo que se veía, y sin dato queda oculto (fail-closed).
 * Solo decide qué se pinta; la autorización la hace el servicio.
 */
export function createBusinessChannels(workspace: Accessor<string | null | undefined>): Accessor<boolean> {
  if (!CHANNELS_PLAN_GATE_ENABLED || capabilities().nativeWindow) return () => true;
  const [allowed, setAllowed] = createSignal(false);
  const scope = () => {
    const context = activeWorkspaceContext();
    const org = resolveActivePlatformContext(workspace(), context).orgId;
    return context ? { context, org, key: `${context}|${org ?? ""}` } : null;
  };
  createEffect(on(() => scope()?.key, () => {
    const current = scope();
    if (!current) return setAllowed(false);
    const cached = peekPlanAccess(current.context, current.org);
    if (cached) return setAllowed(showsBusinessChannels(false, cached));
    const stop = new AbortController();
    onCleanup(() => stop.abort());
    void readPlanAccess(current.context, current.org, { signal: stop.signal }).then((access) => {
      if (!stop.signal.aborted) setAllowed(showsBusinessChannels(false, access));
    });
  }));
  return allowed;
}
