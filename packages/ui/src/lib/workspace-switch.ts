import { untrack } from "solid-js";
import { activeWorkspaceContext, confirmedWorkspaceSelection } from "../../../session/src/workspace-context.ts";

/** El workspace confirmado en la ventana y su contexto, como texto; `null` mientras no se sabe cuál es. */
export function activeWorkspaceKey(): string | null {
  const { workspace } = confirmedWorkspaceSelection();
  return workspace ? `${workspace}\u0000${activeWorkspaceContext() ?? ""}` : null;
}

/**
 * Distingue una mudanza de un rebote de `harness:workspace`. El evento no dice a dónde se fue: lo emite quien
 * cambia de workspace, pero también quien termina un alta, renombra o ve encenderse la máquina del activo.
 * Cada llamada contesta si la clave cambió desde la anterior. Sin selección confirmada cuenta como mudanza:
 * ante la duda se relee, como antes.
 */
export function createWorkspaceSwitch(key: () => string | null = activeWorkspaceKey) {
  let seen = untrack(key);
  return (): boolean => {
    const next = untrack(key);
    const moved = next === null || next !== seen;
    seen = next;
    return moved;
  };
}
