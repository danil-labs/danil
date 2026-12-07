import type { RemoteScope } from "../../../../ui/src/lib/tasks/remote.ts";
import { SEP } from "./fleet/ids.ts";

/**
 * Cómo lee el panel las hijas remotas (`packages/ui/src/lib/tasks/remote.ts`):
 * el coordinador va con el id de panel, suelto si es de la máquina de la
 * ventana. No mira lo que anuncia cada máquina: la fila con `remote_parent` ya
 * basta, y la lista de funciones puede llegar vacía (la web).
 */
export function remoteScopeOf(machines: () => readonly { id: string; local?: boolean }[]): RemoteScope {
  return {
    idOf: (machine, task) => (machine === (machines().find((m) => m.local)?.id ?? null) ? task : `${machine}${SEP}${task}`),
  };
}
