import { createSignal } from "solid-js";

/** `machine`: la que corre la tarea; `null`, la de esta computadora. */
type DiskRequest = { machine: string | null; at: number };

/** Pasado este plazo ya nadie espera que el panel se abra solo. */
const EXPIRES_MS = 10_000;

const [pending, setPending] = createSignal<DiskRequest | null>(null);

/** Lo pedido y aún sin atender: espera a que «Máquinas» se monte. */
export const pendingMachineDisk = pending;
/** Lo retira y lo devuelve, salvo que ya haya caducado. */
export const takeMachineDisk = (): DiskRequest | null => {
  const asked = pending();
  setPending(null);
  return asked && Date.now() - asked.at < EXPIRES_MS ? asked : null;
};

/**
 * Abre «Máquinas» en el Disco de esa máquina, donde se libera espacio. Va después del toque que lo
 * pide: en táctil el panel ya abierto se cierra con ese mismo toque.
 */
export const openMachineDisk = (machine: string | null) => { setTimeout(() => setPending({ machine, at: Date.now() })); };
