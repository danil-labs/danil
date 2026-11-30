/**
 * El último nivel de disco de cada máquina (`storage_status`, plan «disco lleno»
 * E4), por id. Es estado de máquinas, así que vive con ellas: lo escribe el panel
 * «Máquinas» con cada resumen que lee (`shell/storage-state.ts`, cada minuto) y lo
 * leen el aviso de la pila, el riel y la tarea, siempre por el shell (R3).
 */
import { createSignal } from "solid-js";
import { type StorageAlert, withStorageAlert } from "../../../../ui/src/lib/disk-space.ts";

const [alerts, setAlerts] = createSignal<Readonly<Record<string, StorageAlert>>>({});

/** Lo que dijo la máquina en su última lectura; sin `storage_status` (apagada, motor anterior), se olvida. */
export function noteStorage(machine: string, answer: unknown) {
  setAlerts((prev) => withStorageAlert(prev, machine, answer));
}

export const storageAlerts = alerts;

export const storageAlertOn = (machine: string | null | undefined): StorageAlert | null =>
  (machine ? alerts()[machine] : undefined) ?? null;

/** Para las pruebas. */
export function forgetStorage() {
  setAlerts({});
}
