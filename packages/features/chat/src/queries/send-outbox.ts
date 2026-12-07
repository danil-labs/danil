import { batch } from "solid-js";
import { ambiguous, unreachable } from "../model/offline-copy.ts";
import type { Msg } from "../model/messageTypes.ts";
import type { NewOutboxEntry } from "./outbox.ts";

/** Lo que llegó a mandarse: los argumentos de `send_message` y la máquina de la tarea. */
export type SendAttempt = { args: Record<string, unknown>; machine: string };

/**
 * Un envío a una tarea cuya máquina no contesta no falla: espera en la salida
 * con su clave y sale al volver. `true` si quedó guardado; el globo optimista
 * cede su sitio a la fila pendiente.
 */
export function queueUnsent(
  deps: {
    threads: { outboxEnqueue(entry: Omit<NewOutboxEntry, "context" | "workspace">): unknown; rejectOptimistic(session: string, rows: Msg[]): void };
    marcarQuieta: (session: string) => void;
  },
  state: {
    error: unknown; outboxAhead?: symbol; intento?: SendAttempt | null; abierta: string | null; respuestas: boolean; enviado: boolean;
    clientMessageId: string; proyecto: string; clave: string; text: string; turnoPropio: Msg; entrando: Msg[];
  },
): boolean {
  const { error, intento, abierta } = state;
  const ahead = state.outboxAhead !== undefined && error === state.outboxAhead;
  if (!intento || !abierta || state.respuestas || state.enviado || (!ahead && !unreachable(error))) return false;
  const entry = deps.threads.outboxEnqueue({ id: state.clientMessageId, machine: intento.machine, project: state.proyecto, task: abierta, text: state.text,
    args: intento.args, afterTurn: state.turnoPropio.inyectado?.tras ?? null, uncertain: ambiguous(error) });
  if (!entry) return false;
  batch(() => {
    deps.threads.rejectOptimistic(state.clave, [state.turnoPropio, ...state.entrando]);
    deps.marcarQuieta(abierta);
  });
  return true;
}
