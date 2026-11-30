import { type StorageAlert, type StorageNotice, storageNotice, worstStorage } from "../../../ui/src/lib/disk-space";
import { peso } from "../../../ui/src/lib/format";
import { t } from "../../../ui/src/lib/i18n";
import { storageAlertOn, storageAlerts } from "../../../features/machines/src/queries/storage-alerts";
import { machineName, machineWakes, machines } from "../../../features/machines/src/queries/store";

/**
 * Dónde se dice el nivel de disco (`storage_status`, plan «disco lleno» E4) en
 * Desk y la web, sin tapar controles:
 * - `warn`: el `Toast` de la pila, que se cierra (`StorageNotice.tsx`);
 * - `critical`, y `full` sin turno vivo: una nota en el compositor de la
 *   conversación de esa máquina, donde van los otros avisos de la máquina;
 * - `full` con turno vivo: la tarea lo dice en lugar del indicador (`no_space`);
 * - `critical` y `full`, además: el punto del botón «Máquinas» del riel.
 * El chat solo pinta lo que le llega por props (R3).
 */

/** El texto de un aviso, con sus cifras si las hay. */
export function storageNoticeText(n: StorageNotice): string {
  return t(n.key, n.usage ? { used: peso(n.usage.used), quota: peso(n.usage.quota) } : undefined);
}

/** El peor nivel entre las máquinas encendidas, con la máquina que lo tiene. */
export function worstStorageOn(): { machine: string; name: string; alert: StorageAlert; notice: StorageNotice } | null {
  const alerts = storageAlerts();
  const peor = worstStorage(machines().filter((m) => m.on).map((m) => ({ m, alert: alerts[m.id] })));
  const notice = peor && storageNotice(peor.alert);
  return peor && notice ? { machine: peor.m.id, name: machineName(peor.m.id, peor.m.local), alert: peor.alert!, notice } : null;
}

export type DiskNote = { level: "critical" | "full"; tone: "notice" | "error"; text: string };

export type DiskForChatDeps = {
  machineOf: (id: string | null | undefined) => { headers: { "x-terminus-machine": string } } | undefined;
  /** La máquina del borrador, si se eligió. */
  draftMachine: () => string | null;
  /** Las tareas con un turno vivo. */
  vivas: () => string[];
};

export function createDiskForChat(deps: DiskForChatDeps) {
  /** La máquina de la conversación: la de la tarea; sin tarea, la del borrador; si no se sabe, la de esta ventana. */
  const machineOf = (sesion: string | null | undefined) =>
    (sesion ? deps.machineOf(sesion)?.headers["x-terminus-machine"] : deps.draftMachine()) ?? machines().find((m) => m.local)?.id ?? null;
  const noticeOf = (sesion: string | null | undefined) => storageNotice(storageAlertOn(machineOf(sesion)));
  const live = (sesion: string | null | undefined) => !!sesion && deps.vivas().includes(sesion);

  /** `full` con turno vivo: la fase `no_space` de `TurnStatus`, en lugar del indicador. */
  function machineWaitOf(sesion: string | null | undefined) {
    const machine = machineOf(sesion);
    if (!machine || !live(sesion) || !noticeOf(sesion)?.replacesSpinner) return null;
    return { phase: "no_space" as const, name: machineName(machine), wakes: machineWakes(machine) };
  }

  /** `critical`, o `full` sin turno vivo (con turno lo dice la tarea): la nota del compositor. */
  function composerNoteOf(sesion: string | null | undefined): DiskNote | null {
    const n = noticeOf(sesion);
    if (!n || n.level === "warn" || (n.replacesSpinner && live(sesion))) return null;
    return { level: n.level, tone: n.level === "full" ? "error" : "notice", text: storageNoticeText(n) };
  }

  return { machineWaitOf, composerNoteOf };
}
