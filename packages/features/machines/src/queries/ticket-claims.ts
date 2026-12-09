/**
 * Las reclamaciones de ticket de una ventana (`POST /v1/machines/{id}/tickets`): una sola en vuelo por máquina
 * física, entre contextos y entre la admisión de la sesión y `wake`.
 *
 * - El relay contesta `409 machine_stopped` o `409 machine_unreachable` a un ticket sin `wake` cuando la máquina no
 *   tiene motor conectado para la organización (`MachineSession.ticket()`), lo mismo que `/v1/machines` ya dice con
 *   `connection: "disconnected"`. Con esa fila, la admisión contesta ese 409 sin pedirlo: la VM apagada la enciende
 *   `wake`, la desconectada se reabre cuando la lista la vuelve a ver `online` (`Fleet.observe`).
 * - Solo pide el contexto que `allowed` deja (la organización activa, o la máquina fijada por una tarea abierta); los demás
 *   no salen a la red.
 * - Cada contexto pide su propio ticket (el relay limita la sesión a la organización y al workspace del ticket),
 *   pero de uno en uno: el siguiente espera a que el anterior conteste.
 * - Lo que contestó la reclamación de adelante vale para las que esperaban detrás: un 409 de máquina apagada (de
 *   cualquier contexto) o desconectada (del mismo contexto) no se vuelve a pedir; tras el ticket de `wake`, la admisión del mismo contexto no pide otro (la
 *   flota abre con el de `wake`); tras una admisión buena, `wake` del mismo contexto no la enciende otra vez.
 */
import type { Machine } from "../../../../platform-client/src/machines.ts";
import type { Admission, MachinesAnswer } from "../../../../platform-client/src/machines-config.ts";

type Reply = MachinesAnswer<Admission>;
/** `wake` no hizo falta: una admisión del mismo contexto acaba de abrir la sesión. */
export type Admitted = { kind: "admitted" };
type Settled = { at: number; context: string | undefined; wake: boolean; allowOffline: boolean; reply: Reply };

/** Lo que el relay contestaría a un ticket sin `wake` según la fila de `/v1/machines`, o `null` si hay que pedirlo. */
export function knownTicketRefusal(machine: Machine | undefined): Reply | null {
  if (machine?.connection !== "disconnected") return null;
  return { kind: "error", status: 409, code: machine.state === "stopped" ? "machine_stopped" : "machine_unreachable" };
}

const refused = (reply: Reply) => reply.kind === "error" && reply.status === 409 && (reply.code === "machine_stopped" || reply.code === "machine_unreachable");

/**
 * `allowed`: si el contexto puede pedir tickets ahora para esa máquina (la web: la organización activa, o la máquina que
 * fija una tarea abierta con el contexto de su organización; ADR 2026-12-06).
 */
export function createTicketClaims(allowed: (context?: string, machine?: string) => boolean = () => true) {
  const tails = new Map<string, Promise<void>>();
  /** Lo que contestaron las reclamaciones de cada máquina mientras otras esperaban; se olvida al vaciarse la fila. */
  const settled = new Map<string, Settled[]>();
  let clock = 0;
  function exclusive<T>(machine: string, run: (queued: number) => Promise<T>): Promise<T> {
    const queued = ++clock;
    const result = (tails.get(machine) ?? Promise.resolve()).then(() => run(queued));
    const tail = result.then(() => undefined, () => undefined);
    tails.set(machine, tail);
    void tail.then(() => {
      if (tails.get(machine) !== tail) return;
      tails.delete(machine);
      settled.delete(machine);
    });
    return result;
  }
  const after = (machine: string, queued: number) => (settled.get(machine) ?? []).filter((s) => s.at > queued);
  async function claim(machine: string, context: string | undefined, wake: boolean, request: () => Promise<Reply>, allowOffline = false) {
    const reply = await request();
    const list = settled.get(machine) ?? [];
    list.push({ at: ++clock, context, wake, allowOffline, reply });
    settled.set(machine, list);
    return reply;
  }
  return {
    /** El ticket de la sesión de `machine` en `context`. `known`: su fila de `/v1/machines`, si la sesión aún no supo nada más nuevo. */
    admission(
      machine: string,
      context: string | undefined,
      request: () => Promise<Reply>,
      known?: Machine,
      options?: { allowOffline?: boolean },
    ): Promise<Reply> {
      if (!allowed(context, machine)) return Promise.resolve<Reply>({ kind: "unavailable", status: 0 });
      const refusal = knownTicketRefusal(known);
      if (refusal) return Promise.resolve(refusal);
      const allowOffline = options?.allowOffline === true;
      return exclusive(machine, (queued) => {
        const ahead = after(machine, queued);
        // `wake` ya trajo el ticket de este contexto: la flota abre con él; esta sesión espera sin pedir otro.
        if (ahead.some((s) => s.wake && s.context === context && s.reply.kind === "ok")) return Promise.resolve<Reply>({ kind: "unavailable", status: 0 });
        // `machine_stopped` es de la máquina física; `machine_unreachable` es «sin motor para esa organización»: solo vale
        // para el mismo contexto (SEC-3: nada de una organización decide por otra).
        const verdict = ahead.find((s) => refused(s.reply) && (s.context === context || (s.reply.kind === "error" && s.reply.code === "machine_stopped")));
        return verdict ? Promise.resolve(verdict.reply) : claim(machine, context, false, request, allowOffline);
      });
    },
    /** Enciende `machine` desde `context` (`{"wake":true}`, sus `503` reintentan dentro con la misma llave). */
    wake(machine: string, context: string | undefined, request: () => Promise<Reply>): Promise<Reply | Admitted> {
      // Una organización inactiva no se enciende desde aquí: no es «no se puede encender», es «no ahora».
      if (!allowed(context, machine)) return Promise.resolve<Reply>({ kind: "error", status: null, code: "inactive_organization" });
      return exclusive<Reply | Admitted>(machine, (queued) => {
        // Solo una admisión sin `allowOffline` demuestra que la máquina ya estaba en línea; un ticket de espejo
        // apagado (`allowOffline: true`) devuelve 201 con la VM detenida y NUNCA debe cancelar `wake`.
        if (after(machine, queued).some((s) => !s.wake && !s.allowOffline && s.context === context && s.reply.kind === "ok")) return Promise.resolve<Admitted>({ kind: "admitted" });
        return claim(machine, context, true, request);
      });
    },
  };
}
