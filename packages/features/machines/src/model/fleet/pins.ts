/**
 * Las máquinas que fijan las tareas abiertas (diseño «la máquina de una tarea se resuelve por la tarea»,
 * danil-workspace `docs/plans/2026-12-05-front-estado-y-arranque/diseno-maquina-de-la-tarea.md`).
 *
 * Una tarea abierta nombra su máquina y el contexto de su organización. Mientras alguien la fije, la flota la
 * conserva aunque la lista que se relee sea de otra organización: solo la quita la lista de **su propio** contexto
 * que contesta sin ella, o una lectura de esa máquina que contesta 404 (`Fleet.closeMember`). Cada `pin` lleva su
 * `unpin`: es un contador por (máquina, contexto).
 */
import { memberKey } from "./member-key.ts";

/** La máquina de una tarea con el contexto de la organización de la tarea. `org`: la organización de ese contexto. */
export type PinTarget = { machine: string; context?: string; org?: string | null };

type Entry = { machine: string; context?: string; org: string | null; count: number };

export class PinBook {
  private readonly entries = new Map<string, Entry>();

  /** Suma una fijación; `true` si es la primera de esa máquina en ese contexto. */
  pin(target: PinTarget): boolean {
    const key = memberKey(target.machine, target.context);
    const entry = this.entries.get(key);
    if (entry) {
      entry.count++;
      if (target.org) entry.org = target.org;
      return false;
    }
    this.entries.set(key, { machine: target.machine, ...(target.context ? { context: target.context } : {}), org: target.org ?? null, count: 1 });
    return true;
  }

  /** Quita una fijación; `true` si era la última. Un `unpin` sin `pin` no hace nada. */
  unpin(target: PinTarget): boolean {
    const key = memberKey(target.machine, target.context);
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (--entry.count > 0) return false;
    this.entries.delete(key);
    return true;
  }

  has(machine: string, context?: string): boolean {
    return this.entries.has(memberKey(machine, context));
  }

  /** Si algo fija una máquina de `context` (el pool y los tickets lo dejan abrir aunque no sea la activa). */
  hasContext(context?: string): boolean {
    for (const entry of this.entries.values()) if ((entry.context ?? "") === (context ?? "")) return true;
    return false;
  }

  /** La fijación se olvida entera: la máquina dejó de existir (404) o su contexto salió del conjunto. */
  forget(machine: string, context?: string) {
    this.entries.delete(memberKey(machine, context));
  }

  list(): PinTarget[] {
    return [...this.entries.values()].map(({ machine, context, org }) => ({ machine, ...(context ? { context } : {}), org }));
  }
}
