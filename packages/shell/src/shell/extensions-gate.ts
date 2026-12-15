/**
 * Compuerta reactiva de Inventario en el riel conectada al contexto activo confirmado (I6).
 */
import type { Accessor } from "solid-js";
import type { ExtensionsTransportDeps } from "../../../platform-client/src/extensions.ts";
import { activeWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { resolveInventoryExtensionScope, watchInventoryExtension } from "./extensions-gate-core.ts";
import { sessionRailState } from "./session-groups";

export {
  resolveHiddenRailSections,
  resolveInventoryExtensionScope,
  watchInventoryExtension,
  type InventoryExtensionScope,
  type SessionContextGroupLike,
} from "./extensions-gate-core.ts";

export function createInventoryExtensionGate(
  _workspace: Accessor<string | null | undefined>,
  deps: ExtensionsTransportDeps = {},
): Accessor<boolean> {
  return watchInventoryExtension(
    () =>
      resolveInventoryExtensionScope({
        context: activeWorkspaceContext(),
        groups: sessionRailState()?.groups(),
      }),
    deps,
  );
}
