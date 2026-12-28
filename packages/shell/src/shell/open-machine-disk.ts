import { createSignal } from "solid-js";

/** `machine`: la que corre la tarea; `null`, la de esta computadora. */
type DiskRequest = { machine: string | null };

const [pending, setPending] = createSignal<DiskRequest | null>(null);

/** Lo pedido y aún sin atender: espera a que «Máquinas» se monte. */
export const pendingMachineDisk = pending;
export const takeMachineDisk = () => { setPending(null); };

/**
 * Abre «Máquinas» en el Disco de esa máquina, donde se libera espacio. Va después del toque que lo
 * pide: en táctil el panel ya abierto se cierra con ese mismo toque.
 */
export const openMachineDisk = (machine: string | null) => { setTimeout(() => setPending({ machine })); };
