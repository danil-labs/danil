/**
 * Compuerta reactiva de Inventario en el riel conectada al workspace activo (I6).
 */
import type { Accessor } from "solid-js";
import type { ExtensionsTransportDeps } from "../../../platform-client/src/extensions.ts";
import { activeWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { watchInventoryExtension } from "./extensions-gate-core.ts";
import { resolveActivePlatformContext } from "./session-groups";

export { resolveHiddenRailSections, watchInventoryExtension, type InventoryExtensionScope } from "./extensions-gate-core.ts";

export function createInventoryExtensionGate(
  workspace: Accessor<string | null | undefined>,
  deps: ExtensionsTransportDeps = {},
): Accessor<boolean> {
  return watchInventoryExtension(() => {
    const context = activeWorkspaceContext();
    const resolved = resolveActivePlatformContext(workspace(), context);
    return {
      contextId: resolved.contextId ?? context ?? null,
      orgId: resolved.orgId ?? null,
      workspaceId: resolved.workspaceId ?? null,
    };
  }, deps);
}
