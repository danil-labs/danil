/**
 * Núcleo puro y reactivo de la compuerta de Inventario en el riel (I6).
 * Separado de `session-groups`/`business-channels` para pruebas directas en Node.
 */
import { createEffect, createMemo, createSignal, onCleanup, onMount, type Accessor } from "solid-js";
import {
  EXTENSIONS_CHANGED_EVENT,
  INVENTORY_EXTENSION_ID,
  peekExtensionInstallation,
  resolveExtensionInstallation,
  type ExtensionsTransportDeps,
} from "../../../platform-client/src/extensions.ts";
import { CORE_RAIL_SECTION_IDS } from "./rail-layout-model.ts";

export const DEFAULT_BUSINESS_RAIL_SECTIONS: readonly string[] = [
  CORE_RAIL_SECTION_IDS.INVENTORY,
  CORE_RAIL_SECTION_IDS.CAMPAIGNS,
];

export type InventoryExtensionScope = {
  contextId: string | null;
  orgId: string | null;
  workspaceId: string | null;
};

export type SessionContextGroupLike = {
  context_id: string;
  org?: string | null;
};

const EMPTY_SCOPE: InventoryExtensionScope = { contextId: null, orgId: null, workspaceId: null };

/**
 * Resuelve el alcance de extensiones solo cuando el contexto activo está confirmado
 * y coincide con un grupo conocido; nunca cae a `groups[0]` durante el arranque.
 */
export function resolveInventoryExtensionScope(input: {
  context: string | null | undefined;
  groups: readonly SessionContextGroupLike[] | null | undefined;
}): InventoryExtensionScope {
  const context = typeof input.context === "string" && input.context.trim() ? input.context.trim() : null;
  if (!context) return EMPTY_SCOPE;
  const matched = input.groups?.find((group) => group.context_id === context);
  const orgId = typeof matched?.org === "string" && matched.org.trim() ? matched.org.trim() : null;
  if (!orgId) return EMPTY_SCOPE;
  return { contextId: context, orgId, workspaceId: null };
}

/**
 * Calcula qué secciones del riel se ocultan combinando el filtro de canales
 * y la instalación efectiva de `ai.danil.inventory` (Mensajería queda intacta).
 */
export function resolveHiddenRailSections(options: {
  channelsAllowed: boolean;
  inventoryInstalled: boolean;
  businessSections?: readonly string[];
}): readonly string[] | undefined {
  const business = options.businessSections ?? DEFAULT_BUSINESS_RAIL_SECTIONS;
  if (!options.channelsAllowed) return business;
  if (!options.inventoryInstalled) return [CORE_RAIL_SECTION_IDS.INVENTORY];
  return undefined;
}

/**
 * Observa si `ai.danil.inventory` está instalado para el alcance activo.
 */
export function watchInventoryExtension(
  scope: () => InventoryExtensionScope,
  deps: ExtensionsTransportDeps = {},
): Accessor<boolean> {
  const [installed, setInstalled] = createSignal(true);
  const [refreshTick, setRefreshTick] = createSignal(0);

  const stableScope = createMemo(scope, undefined, {
    equals: (a, b) => a.contextId === b.contextId && a.orgId === b.orgId,
  });

  onMount(() => {
    if (typeof window === "undefined") return;
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ orgId?: string | null }>).detail;
      const currentOrg = stableScope().orgId;
      if (detail?.orgId && currentOrg && detail.orgId !== currentOrg) return;
      setRefreshTick((n) => n + 1);
    };
    window.addEventListener(EXTENSIONS_CHANGED_EVENT, onChanged);
    onCleanup(() => window.removeEventListener(EXTENSIONS_CHANGED_EVENT, onChanged));
  });

  createEffect(() => {
    const { contextId, orgId, workspaceId } = stableScope();
    const tick = refreshTick();
    if (!contextId || !orgId) return;

    const force = tick > 0;
    if (!force) {
      const cached = peekExtensionInstallation(orgId, INVENTORY_EXTENSION_ID, deps);
      if (cached !== null) setInstalled(cached);
    }

    const controller = new AbortController();
    onCleanup(() => controller.abort());
    void resolveExtensionInstallation(
      {
        extensionId: INVENTORY_EXTENSION_ID,
        orgId,
        context: contextId,
        workspaceId,
        signal: controller.signal,
        force,
      },
      deps,
    )
      .then((result) => {
        if (!controller.signal.aborted) setInstalled(result.installed);
      })
      .catch(() => {
        // Un aborto por cambio de organización conserva el estado vigente.
      });
  });

  return installed;
}
