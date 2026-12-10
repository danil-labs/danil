import type { SystemId } from "../../../../platform-client/src/machine.ts";
import { Fleet } from "../model/fleet/index.ts";
import { isMac, isWindows } from "../../../../host/src/window";
import { type Router } from "../queries/router";

export const RELIST = 10 * 60_000;

/** Esta computadora es `"local"` (`machine_list`), como en el resto de la ventana. */
export const LOCAL = "local";

export const LOCAL_KEY = JSON.stringify([LOCAL, null, null]);

export type Installed = { key: string; fleet: Fleet; router: Router; wakeActive: () => void; pruneContexts: (contexts: readonly string[]) => void; restore: () => void };

/** Sistema de la ventana de escritorio. La web no carga este módulo. */
export function windowSystem(): SystemId {
  if (isMac()) return "macos";
  if (isWindows()) return "windows";
  return "linux";
}
