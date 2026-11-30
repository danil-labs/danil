/**
 * El último nivel de disco de cada máquina, por id. Lo escribe el panel
 * «Máquinas» con cada resumen que lee (`storage-state.ts`, cada minuto) y lo
 * leen el aviso de la pila y la tarea (`full` en lugar del indicador). Vive en
 * `ui` porque lo leen el shell y el chat, que no se importan entre sí (R3).
 */
import { createSignal } from "solid-js";
import { type StorageAlert, storageAlertOf } from "./disk-space.ts";

const [alerts, setAlerts] = createSignal<Readonly<Record<string, StorageAlert>>>({});

/** Lo que dijo la máquina en su última lectura; `null` lo olvida (apagada, o sin el campo). */
export function noteStorage(machine: string, answer: unknown) {
  const alert = storageAlertOf(answer);
  setAlerts((prev) => {
    if (!alert) {
      if (!(machine in prev)) return prev;
      const { [machine]: _gone, ...rest } = prev;
      return rest;
    }
    const old = prev[machine];
    if (old && old.level === alert.level && old.usedBytes === alert.usedBytes && old.quotaBytes === alert.quotaBytes) return prev;
    return { ...prev, [machine]: alert };
  });
}

export const storageAlerts = alerts;

export const storageAlertOn = (machine: string | null | undefined): StorageAlert | null =>
  (machine ? alerts()[machine] : undefined) ?? null;

/** Para las pruebas. */
export function forgetStorage() {
  setAlerts({});
}
