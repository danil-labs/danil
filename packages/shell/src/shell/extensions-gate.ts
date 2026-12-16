/**
 * Estado reactivo de extensiones resueltas de la organización activa en el shell.
 */
import type { Accessor } from "solid-js";
import type { ExtensionsTransportDeps } from "../../../platform-client/src/extensions.ts";
import { activeWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { sessionRailState } from "./session-groups";
import {
  resolveExtensionScope,
  watchResolvedExtensions,
  type ResolvedExtensionsState,
} from "./extensions-gate-core.ts";

export {
  resolveExtensionScope,
  watchResolvedExtensions,
  type ExtensionScope,
  type ResolvedExtensionsState,
  type SessionContextGroupLike,
} from "./extensions-gate-core.ts";

export function createResolvedExtensions(
  _workspace: Accessor<string | null | undefined>,
  deps: ExtensionsTransportDeps = {},
): Accessor<ResolvedExtensionsState> {
  return watchResolvedExtensions(
    () =>
      resolveExtensionScope({
        context: activeWorkspaceContext(),
        groups: sessionRailState()?.groups(),
      }),
    deps,
  );
}
