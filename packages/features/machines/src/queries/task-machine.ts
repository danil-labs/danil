/**
 * La máquina de una tarea se resuelve por la tarea, no por la organización activa (danil-workspace
 * `docs/plans/2026-12-05-front-estado-y-arranque/diseno-maquina-de-la-tarea.md`).
 *
 * Una tarea abierta nombra su máquina y el contexto de su organización. Si esa máquina aún no es de la flota (la
 * ventana solo lee al arrancar la organización activa, ADR 2026-12-06), se hace **una** lectura de las máquinas de
 * ese contexto, solo en ese fallo, y la máquina queda fijada (`Fleet.pin`) mientras la tarea siga abierta. Dos
 * resoluciones a la vez de la misma máquina comparten la lectura. Una lista que contesta sin ella es su 404: no se
 * fija nada y la tarea dice que su máquina ya no está.
 */
import type { Machine } from "../../../../platform-client/src/machines.ts";
import type { MachinesAnswer } from "../../../../platform-client/src/machines-config.ts";
import type { Fleet, MachineInfo, PinTarget } from "../model/fleet/index.ts";
import { memberKey } from "../model/fleet/member-key.ts";

export type TaskMachineTarget = { machine: string; context: string };

export type TaskMachineOptions = {
  fleet: () => Fleet;
  /** La organización de un contexto del conjunto de sesiones ya leído; `null` si no es de la persona. */
  orgOf: (context: string) => string | null;
  /** `GET /v1/machines` con ese contexto (`X-Danil-Session`). */
  list: (context: string) => Promise<MachinesAnswer<Machine[]>>;
  /** La fila de la flota de esa máquina, como la arma el inventario. */
  infoOf: (machine: Machine, context: string) => MachineInfo;
  /** La fila que contestó el borde, para quien la guarda (estado inicial, admisión). */
  onRow?: (machine: Machine, context: string) => void;
};

export function createTaskMachineResolver(options: TaskMachineOptions) {
  const held = new Map<string, PinTarget>();
  const running = new Map<string, Promise<boolean>>();
  async function read(target: TaskMachineTarget, org: string): Promise<boolean> {
    const answer = await options.list(target.context).catch(() => null);
    if (answer?.kind !== "ok") return false;
    const row = answer.value.find((m) => m.machine_id === target.machine && (m.organization_id ?? org) === org);
    const fleet = options.fleet();
    if (!row) {
      // Su propio contexto contestó sin ella: no es una máquina de esta tarea (404).
      fleet.closeMember(target.machine, target.context);
      return false;
    }
    options.onRow?.(row, target.context);
    const pin = { machine: target.machine, context: target.context, org };
    if (!held.has(memberKey(target.machine, target.context))) {
      held.set(memberKey(target.machine, target.context), pin);
      fleet.pin(pin, options.infoOf(row, target.context));
    }
    return fleet.has(target.machine, target.context);
  }
  return {
    /** `true` si la máquina ya es de la flota o quedó fijada; una sola lectura por fallo. */
    resolve(target: TaskMachineTarget): Promise<boolean> {
      if (options.fleet().has(target.machine, target.context)) return Promise.resolve(true);
      const org = options.orgOf(target.context);
      if (!org) return Promise.resolve(false);
      const key = memberKey(target.machine, target.context);
      const inflight = running.get(key);
      if (inflight) return inflight;
      const run = read(target, org).finally(() => running.delete(key));
      running.set(key, run);
      return run;
    },
    /** Suelta las fijaciones cuyo contexto ya no deja `keep` (la tarea se cerró: se cambió de organización o de ventana). */
    release(keep: (target: PinTarget) => boolean = () => false) {
      for (const [key, pin] of [...held]) {
        if (keep(pin)) continue;
        held.delete(key);
        options.fleet().unpin(pin);
      }
    },
    /** Las rutas fijadas por tareas abiertas, para conservar su fila cuando el inventario se relee. */
    held: (): PinTarget[] => [...held.values()],
  };
}
