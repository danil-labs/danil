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

/**
 * Una fila de `/v1/machines` es de la organización `org` solo si lo dice: una sin `organization_id` (personal) o de
 * otra nunca se fija ni pide ticket con el contexto de una tarea (SEC-3 (c)). Web y Móvil usan este mismo predicado.
 */
export function ofOrganization(row: { organization_id?: string | null }, org: string): boolean {
  return !!org && row.organization_id === org;
}

/**
 * Un rechazo definitivo de membresía con el contexto de la tarea: 401 o 403. La persona ya no está en esa
 * organización (o el contexto dejó de valer): la fijación se suelta al momento y su enlace se cierra (falla cerrado).
 */
export function membershipLost(answer: { kind: string; status?: number | null } | null | undefined): boolean {
  return answer?.kind === "unauthorized" || (answer?.kind === "error" && answer.status === 403);
}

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
  /**
   * Si la tarea ya puede usar esa máquina sin fijarla (su contexto es el activo). Sin esto, una máquina que ya es de
   * la flota pero de una organización que dejó de ser la activa quedaría sin enlace (`machine_off`).
   */
  usable?: (target: TaskMachineTarget) => boolean;
  /** Cuánto se recuerda que la máquina no es de esa organización (404, ajena, 401/403) antes de volver a leer. */
  missFor?: number;
  now?: () => number;
};

/** Una tarea cuya máquina no existe o es ajena no relee `/v1/machines` en cada llamada. */
const MISS_MS = 60_000;

export function createTaskMachineResolver(options: TaskMachineOptions) {
  const held = new Map<string, PinTarget>();
  const running = new Map<string, Promise<boolean>>();
  const misses = new Map<string, number>();
  const now = options.now ?? Date.now;
  /** Sube con cada `release`: una lectura que empezó antes no fija nada al volver. */
  let generation = 0;
  /** Suelta la fijación y cierra el enlace al momento: membresía perdida (401/403) o la máquina ya no está (404). */
  function revoke(target: TaskMachineTarget) {
    held.delete(memberKey(target.machine, target.context));
    options.fleet().closeMember(target.machine, target.context);
  }
  /** La flota olvidó la fijación por su cuenta (su contexto salió del conjunto, `closeMember`): se olvida aquí también. */
  function prune() {
    const fleet = options.fleet();
    for (const [key, pin] of [...held]) if (!fleet.pinned(pin.machine, pin.context)) held.delete(key);
  }
  function hold(target: TaskMachineTarget, org: string, info?: MachineInfo) {
    const key = memberKey(target.machine, target.context);
    if (held.has(key) && options.fleet().pinned(target.machine, target.context)) return;
    const pin = { machine: target.machine, context: target.context, org };
    held.set(key, pin);
    options.fleet().pin(pin, info);
  }
  async function read(target: TaskMachineTarget, org: string): Promise<boolean> {
    const started = generation;
    const answer = await options.list(target.context).catch(() => null);
    // Mientras se leía, se soltó todo (cambio de organización, logout) o el contexto dejó de ser de esa organización.
    if (started !== generation || options.orgOf(target.context) !== org) return false;
    const key = memberKey(target.machine, target.context);
    if (membershipLost(answer)) {
      misses.set(key, now());
      revoke(target);
      return false;
    }
    if (answer?.kind !== "ok") return false;
    const row = answer.value.find((m) => m.machine_id === target.machine && ofOrganization(m, org));
    if (!row) {
      // Su propio contexto contestó sin ella: no es una máquina de esta tarea (404).
      misses.set(key, now());
      revoke(target);
      return false;
    }
    options.onRow?.(row, target.context);
    hold(target, org, options.infoOf(row, target.context));
    return options.fleet().has(target.machine, target.context);
  }
  return {
    /**
     * `true` si la tarea puede usar la máquina: ya es de la flota y su contexto es el activo o está fijada, o quedó
     * fijada con una sola lectura. Una que ya es de la flota con otro contexto se fija sin leer.
     */
    resolve(target: TaskMachineTarget): Promise<boolean> {
      prune();
      const fleet = options.fleet();
      const org = options.orgOf(target.context);
      if (fleet.has(target.machine, target.context)) {
        if (options.usable?.(target) ?? true) return Promise.resolve(true);
        if (!org) return Promise.resolve(false);
        hold(target, org);
        return Promise.resolve(true);
      }
      if (!org) return Promise.resolve(false);
      const key = memberKey(target.machine, target.context);
      const missed = misses.get(key);
      if (missed !== undefined && now() - missed < (options.missFor ?? MISS_MS)) return Promise.resolve(false);
      const inflight = running.get(key);
      if (inflight) return inflight;
      const run = read(target, org).finally(() => running.delete(key));
      running.set(key, run);
      return run;
    },
    /** Suelta las fijaciones cuyo contexto ya no deja `keep` (la tarea se cerró: se cambió de organización o de ventana). */
    release(keep: (target: PinTarget) => boolean = () => false) {
      generation++;
      misses.clear();
      for (const [key, pin] of [...held]) {
        if (keep(pin)) continue;
        held.delete(key);
        options.fleet().unpin(pin);
      }
    },
    /**
     * Un rechazo definitivo de membresía (401/403) de la máquina fijada en un contexto no activo (su ticket, su
     * lectura, el cierre de su relay): se desfija y se cierra su enlace al momento. `true` si era una fijación de una tarea.
     */
    revoke(target: TaskMachineTarget): boolean {
      if (!held.has(memberKey(target.machine, target.context))) return false;
      misses.set(memberKey(target.machine, target.context), now());
      revoke(target);
      return true;
    },
    /** Las rutas fijadas por tareas abiertas, para conservar su fila cuando el inventario se relee. */
    held: (): PinTarget[] => {
      prune();
      return [...held.values()];
    },
  };
}
