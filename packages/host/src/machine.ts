import { capabilities } from "./platform.ts";

/** La máquina de la fila de una tarea del riel; la registra `App.tsx`, que es quien tiene las filas. */
let taskRowMachine: (id: string) => string | null | undefined = () => null;

export function setTaskRowMachine(lookup: (id: string) => string | null | undefined) {
  taskRowMachine = lookup;
}

/** La máquina que guarda un id de panel (tarea, space, cuenta): su fila, su prefijo o, en la web, la VM de la ventana. */
export function machineIdOf(id: string | null | undefined): string | null {
  // En la web no hay motor local: sin fila ni prefijo, lo que pide la pantalla (una cuenta de IA, por ejemplo)
  // va a la máquina de la ventana (la VM de la nube), no a un «local» que no existe.
  const web = !capabilities().nativeWindow;
  return id ? (taskRowMachine(id) ?? capabilities().taskMachine?.(id) ?? (web ? capabilities().windowMachine?.()?.id : null) ?? null) : null;
}

/**
 * Las opciones de una orden sobre algo con id de panel (una tarea, un space, una
 * cuenta de IA): en la máquina que lo guarda. De una tarea manda su fila; si aún
 * no la hay, su prefijo.
 */
export function machineOf(id: string | null | undefined) {
  const machine = machineIdOf(id);
  return machine ? { headers: { "x-danil-machine": machine } } : undefined;
}

/**
 * Las opciones de lo que lee el disco de esta computadora. Sin nombrarla, en un workspace que solo vive en la nube
 * la orden iba a la VM con una ruta de aquí. En la web no hay.
 */
export function windowMachineOptions() {
  const here = capabilities().windowMachine?.();
  return here?.local ? { headers: { "x-danil-machine": here.id } } : undefined;
}

export type MachineListEntry = { id: string; local?: boolean; features?: string[] };
export type LocalMachineEntry = { local?: boolean; features?: unknown };

/** Devuelve la entrada local dentro de una lista de máquinas (`machine_list`). */
export function findLocalMachine<T extends { local?: boolean }>(machines: readonly T[]): T | undefined {
  return machines.find((m) => m.local);
}

/** Indica si la máquina corresponde a la computadora local de esta ventana. */
export const isOwnMachine = (machine: { local?: boolean } | null | undefined): boolean => Boolean(machine?.local);

/**
 * Si el motor al que van esas opciones anuncia `feature`; `null` si todavía no se sabe. `/v1/machines` no trae lo que
 * anuncia cada motor: llega con el saludo de su relay, y hasta entonces la fila de una VM (de una organización que no es
 * la abierta, o apagada) no dice nada. No saberlo no es que no lo tenga. El motor de esta ventana sale con ella: sin
 * fila, o con una fila que no lo dice, lo tiene. En la web, sin nombrar máquina, la orden va a la VM de la ventana.
 */
export function announcesFeature(machines: readonly { id: string; local?: boolean; features?: readonly string[] }[], options: { headers: Record<string, string> } | undefined, feature: string): boolean | null {
  const here = capabilities().windowMachine?.();
  const machine = options?.headers["x-danil-machine"] ?? (here && !here.local ? here.id : undefined);
  const row = machines.find((m) => (machine ? m.id === machine : m.local));
  if (row?.features) return row.features.includes(feature);
  return row?.local || (here?.local && (!machine || machine === here.id)) ? true : null;
}

/**
 * Si se puede pedir `feature` al motor de esas opciones: sí, salvo que conste que no la tiene. Sin saberlo aún se
 * intenta: encender la máquina es parte del envío, y su motor contesta de verdad.
 */
export function mayUseFeature(...args: Parameters<typeof announcesFeature>): boolean {
  return announcesFeature(...args) !== false;
}
