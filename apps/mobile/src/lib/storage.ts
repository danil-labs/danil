import { type StorageAlert, storageAlertOf } from "@terminus/design";
import type { MachineResources, Startup, WorkspaceStorage } from "@terminus/protocol";
import type { Host } from "./hosts.ts";

/** Una lectura de disco nunca elige otra máquina ni despierta ésta. */
export async function storageSummary(host: Host) {
  if (host.power() !== "on") throw new Error("machine_off");
  const answer = await host.call<Startup>("list_workspaces", null, {});
  return { resources: answer.value?.machine_resources, workspaces: answer.value?.workspaces ?? [], stale: answer.cachedAt !== null };
}

export async function storageDetail(host: Host, workspace: string) {
  if (host.power() !== "on" || (host.linked !== null && !host.linked.has(workspace))) throw new Error("workspace_missing");
  return host.call<WorkspaceStorage>("list_storage", workspace, { refrescar: true });
}

export function diskUsage(disk: MachineResources["storage"][number]) {
  const { total_bytes: total, free_bytes: free, available_bytes: available } = disk;
  if (![total, free, available].every((n) => Number.isFinite(n) && n >= 0) || total <= 0 || free > total || available > free) return null;
  return { used: total - free, percent: (total - free) / total * 100 };
}

/** «42 GB»: el tamaño con una cifra decimal como mucho, en la lengua del teléfono. */
export function byteSize(bytes: number, locale: string) {
  const unit = bytes >= 1e9 ? 1e9 : bytes >= 1e6 ? 1e6 : bytes >= 1e3 ? 1e3 : 1;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / unit)} ${unit === 1e9 ? "GB" : unit === 1e6 ? "MB" : unit === 1e3 ? "KB" : "B"}`;
}

/**
 * El último nivel de disco de cada máquina (`storage.level`, plan «disco lleno»
 * E4): lo escribe el aviso con cada lectura y lo lee la tarea (`full`). Sin el
 * campo, o apagada, la máquina no tiene entrada.
 */
let alerts: Readonly<Record<string, StorageAlert>> = {};
const listeners = new Set<() => void>();

export function noteStorage(machine: string, resources: unknown) {
  const alert = storageAlertOf(resources);
  const old = alerts[machine];
  const same = alert && old
    ? old.level === alert.level && old.usedBytes === alert.usedBytes && old.quotaBytes === alert.quotaBytes
    : !alert && !old;
  if (same) return;
  const { [machine]: _gone, ...rest } = alerts;
  alerts = alert ? { ...rest, [machine]: alert } : rest;
  for (const listener of listeners) listener();
}

export const storageAlerts = () => alerts;

export function watchStorage(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Una lectura del nivel de cada máquina encendida; una que no contesta conserva el último. */
export async function readStorageLevels(hosts: readonly Host[]) {
  await Promise.all(hosts.map(async (host) => {
    if (host.power() !== "on") return noteStorage(host.id, null);
    const summary = await storageSummary(host).catch(() => undefined);
    if (summary) noteStorage(host.id, summary.stale ? null : summary.resources);
  }));
}
