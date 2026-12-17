/**
 * Núcleo puro y reactivo de resolución de extensiones de la organización activa.
 * Alimenta el riel izquierdo (`ui.rail[]`) y la compuerta de plugins sin lógica fija.
 */
import { createEffect, createMemo, createSignal, onCleanup, onMount, type Accessor } from "solid-js";
import {
  EXTENSIONS_CHANGED_EVENT,
  readCachedResolvedExtensions,
  resolveOrgExtensions,
  setActiveExtensionUiSnapshot,
  type ExtensionsTransportDeps,
  type PluginChatItem,
  type PluginMenuItem,
  type PluginRailItem,
  type PluginViewerItem,
} from "../../../platform-client/src/extensions.ts";

export type ExtensionScope = {
  contextId: string | null;
  orgId: string | null;
  workspaceId: string | null;
};

export type SessionContextGroupLike = {
  context_id: string;
  org?: string | null;
};

export type ResolvedExtensionsState = {
  ready: boolean;
  orgId: string | null;
  installedIds: readonly string[];
  railItems: readonly PluginRailItem[];
  viewers: readonly PluginViewerItem[];
  chatItems: readonly PluginChatItem[];
  menuItems: readonly PluginMenuItem[];
  source: "live" | "cache" | "degraded" | null;
};

const EMPTY_SCOPE: ExtensionScope = { contextId: null, orgId: null, workspaceId: null };
const EMPTY_STATE: ResolvedExtensionsState = {
  ready: false,
  orgId: null,
  installedIds: [],
  railItems: [],
  viewers: [],
  chatItems: [],
  menuItems: [],
  source: null,
};

/**
 * Resuelve el alcance de extensiones solo cuando el contexto activo está confirmado
 * y coincide con un grupo conocido; nunca cae a `groups[0]` durante el arranque.
 */
export function resolveExtensionScope(input: {
  context: string | null | undefined;
  groups: readonly SessionContextGroupLike[] | null | undefined;
}): ExtensionScope {
  const context = typeof input.context === "string" && input.context.trim() ? input.context.trim() : null;
  if (!context) return EMPTY_SCOPE;
  const matched = input.groups?.find((group) => group.context_id === context);
  const orgId = typeof matched?.org === "string" && matched.org.trim() ? matched.org.trim() : null;
  if (!orgId) return EMPTY_SCOPE;
  return { contextId: context, orgId, workspaceId: null };
}

/**
 * Observa el documento resuelto de extensiones (`installedIds` y `ui.rail[]`) de la org activa.
 * Se actualiza en vivo ante `danil:extensions-changed` (al instalar o quitar un plugin sin recargar).
 */
export function watchResolvedExtensions(
  scope: () => ExtensionScope,
  deps: ExtensionsTransportDeps = {},
): Accessor<ResolvedExtensionsState> {
  const [state, setState] = createSignal<ResolvedExtensionsState>(EMPTY_STATE);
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

  let lastTick = 0;
  let lastOrgId: string | null = null;

  createEffect(() => {
    const { contextId, orgId, workspaceId } = stableScope();
    const tick = refreshTick();
    const force = tick !== lastTick;
    lastTick = tick;

    if (!contextId || !orgId) {
      lastOrgId = null;
      setState(EMPTY_STATE);
      return;
    }

    const orgChanged = orgId !== lastOrgId;
    lastOrgId = orgId;

    if (!force || orgChanged) {
      const cached = readCachedResolvedExtensions(orgId, deps);
      if (cached) {
        setState({
          ready: true,
          orgId: cached.organization_id,
          installedIds: cached.installed_ids,
          railItems: cached.rail_items ?? [],
          viewers: cached.viewers ?? [],
          chatItems: cached.chat_items ?? [],
          menuItems: cached.menu_items ?? [],
          source: "cache",
        });
      } else {
        setState({
          ready: false,
          orgId,
          installedIds: [],
          railItems: [],
          viewers: [],
          chatItems: [],
          menuItems: [],
          source: null,
        });
      }
    }

    const controller = new AbortController();
    onCleanup(() => controller.abort());
    void resolveOrgExtensions(
      {
        orgId,
        context: contextId,
        workspaceId,
        signal: controller.signal,
        force,
      },
      deps,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        setState({
          ready: true,
          orgId: result.organization_id ?? orgId,
          installedIds: result.installedIds,
          railItems: result.railItems,
          viewers: result.viewers ?? [],
          chatItems: result.chatItems ?? [],
          menuItems: result.menuItems ?? [],
          source: result.source,
        });
      })
      .catch(() => {
        // Un aborto por cambio de organización conserva el estado vigente.
      });
  });

  createEffect(() => {
    const s = state();
    const sc = stableScope();
    setActiveExtensionUiSnapshot({
      orgId: s.orgId,
      contextId: sc.contextId,
      workspaceId: sc.workspaceId,
      viewers: s.viewers,
      chatItems: s.chatItems,
      menuItems: s.menuItems,
    });
  });

  return state;
}
