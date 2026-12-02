/**
 * Las funciones de la UI nueva que dependen de comandos que no todas las
 * máquinas conocen: Mantener despierta y las archivadas (`APP_FEATURES` en
 * `@terminus/protocol`). Una función se enseña si el teléfono puede mandar sus
 * comandos (`APP_COMMANDS`) y la máquina no dijo que no los conoce
 * (`host.available`, `unknown` hasta la primera respuesta). Nada aquí pasa por
 * alto la lista: `Host.call` sigue rechazando lo que no está en ella.
 */
import {
  type AppFeature,
  type ArchivedTasks,
  isAppCommand,
  type KeepAwakeMode,
  type KeepAwakeStatus,
} from "@terminus/protocol";
import type { Host } from "./hosts.ts";

export type { KeepAwakeMode, KeepAwakeStatus };

/** Si el teléfono puede mandar el comando (está en `APP_COMMANDS`). */
export const can = (command: string) => isAppCommand(command);

/** Las funciones con sus comandos en `APP_FEATURES`. */
export const FEATURES = {
  keep_awake: ["keep_awake_status", "set_keep_awake"],
  port_tunnels: ["port_tunnel_list", "port_tunnel_open", "port_tunnel_close"],
  archived: ["archived_tasks"],
} as const;

/**
 * Si la función se puede enseñar: sus comandos están en la lista cerrada y,
 * con una máquina, esa máquina no dijo que no los conoce.
 */
export function ready(feature: keyof typeof FEATURES, host?: Host | null): boolean {
  if (!FEATURES[feature].every(can)) return false;
  if (!host) return true;
  return host.available?.(feature as AppFeature) !== "no";
}

const call = <T>(host: Host, command: string, workspace: string | null, args: object = {}) => {
  if (!isAppCommand(command)) return Promise.reject(new Error("command_not_allowed"));
  return host.call<T>(command, workspace, args).then((answer) => answer.value);
};

export const keepAwakeOf = (host: Host, workspace: string) => call<KeepAwakeStatus>(host, "keep_awake_status", workspace);
export const setKeepAwake = (host: Host, workspace: string, mode: KeepAwakeMode) => call<KeepAwakeStatus>(host, "set_keep_awake", workspace, { mode });
export const archivedOf = (host: Host, workspace: string) => call<ArchivedTasks>(host, "archived_tasks", workspace);
