import { untrack } from "solid-js";
import { currentEdgeSession } from "../../../../platform-client/src/client.ts";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../../session/src/workspace-context.ts";

/** Organización/contexto activo en el instante del envío (Web); `null` en Desk sin contexto web. */
export function currentSendOrgContext(): string | null {
  return untrack(() => activeWorkspaceContext() ?? displayWorkspaceContext()) || currentEdgeSession() || null;
}

/**
 * Comprueba si el envío sigue perteneciendo al mismo alcance. Solo permite atravesar el salto
 * inicial de `generation` (`null -> ws` al despertar una VM en arranque frío) cuando la
 * organización activa no cambió; si la persona cambió de organización, siempre aborta.
 */
export function isSameSendContext(
  generation: number,
  currentGeneration: number,
  initialWorkspace: string | null | undefined,
  initialContext: string | null | undefined,
): boolean {
  if (generation === currentGeneration) return true;
  if (initialWorkspace !== null) return false;
  return currentSendOrgContext() === (initialContext ?? null);
}
