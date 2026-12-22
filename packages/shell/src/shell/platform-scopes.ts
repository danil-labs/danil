import { resolveActivePlatformContext, sessionRailState } from "./session-groups";

/** Los contextos con que preguntar por algo cuya organización no se conoce: el activo primero, con su workspace. */
export function platformScopes(engineWorkspaceId: string | null | undefined, contextId?: string | null): { context: string | null; workspaceId?: string | null }[] {
  const active = resolveActivePlatformContext(engineWorkspaceId, contextId);
  const others = (sessionRailState()?.groups() ?? []).filter((g) => g.context_id !== active.contextId);
  return [{ context: active.contextId, workspaceId: active.workspaceId }, ...others.map((g) => ({ context: g.context_id }))];
}
