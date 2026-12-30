import { type AskPass, passLate, waitForPass } from "../../../../session/src/free-router-wait.ts";
import { isMachineReachable } from "../../../../ui/src/lib/status/index.ts";
import { isFreeRouterModel } from "../../../../ui/src/lib/tasks/index.ts";
import { keptIn } from "../model/delivered.ts";
import { sendWithFreeRouterRetry } from "./free-router-send.ts";

/**
 * Un mensaje a una subtarea lo entrega el motor a la tarea que la abrió, y puede guardarlo en la subtarea antes de que
 * esa entrega se rechace. Repetirlo entonces lo escribe dos veces. Qué pasó no se deduce del motor ni de su versión: se
 * lee en la conversación.
 */
export type SubtaskSend = {
  text: string;
  /** El último turno que se conocía al mandar: lo guardado aparece después de él. */
  afterTurn: string | null;
  /** La conversación como la tiene ahora el motor. Falla si no se pudo leer. */
  read: () => Promise<{ turns?: Parameters<typeof keptIn>[1]; offline?: unknown } | null | undefined>;
  /** Solo con la máquina apagada: la enciende antes de mandar. `true` si quedó encendida. */
  wake?: () => Promise<boolean>;
};

/** Cómo encender la máquina de la subtarea, y solo esa. Sin nada que encender, `undefined`. */
export function wakeFor(
  machine: { id: string; local?: boolean; on?: boolean } | undefined,
  asleep: string | null,
  wake: ((machine: string) => Promise<boolean>) | undefined,
): SubtaskSend["wake"] {
  const id = asleep ?? (machine && !machine.local && !machine.on ? machine.id : null);
  return id && wake ? () => wake(id) : undefined;
}

const SAVED = "chat.subtask.saved";
const UNKNOWN = "chat.subtask.unknown";
const UNCERTAIN = "chat.error.client_message_uncertain";
/** La misma clave sigue en camino, o ya entró: ninguna de las dos es un rechazo. */
const NOT_REJECTED = new Set(["chat.error.client_message_in_progress", "chat.error.client_message_id_reused"]);

/** La clave del rechazo: en `what` o `message_key`, o tal cual en `detail` cuando la manda el motor al teléfono. */
function rejectionKey(error: unknown, depth = 0): string | null {
  if (typeof error === "string") return error;
  if (!error || typeof error !== "object" || depth > 2) return null;
  const { what, clave, message_key, detail } = error as Record<string, unknown>;
  return rejectionKey(what ?? clave ?? message_key ?? detail, depth + 1);
}

async function saved(send: SubtaskSend): Promise<"no" | "yes" | "unknown"> {
  const session = await send.read().catch(() => null);
  if (!session || session.offline || !Array.isArray(session.turns)) return "unknown";
  return keptIn(send, session.turns);
}

/** Lo que se le dice a la persona cuando repetir el envío puede duplicarlo. */
export const subtaskNotice = (kind: "saved" | "unknown") => ({ what: { clave: kind === "saved" ? SAVED : UNKNOWN } });
export const isSubtaskNotice = (error: unknown) => [SAVED, UNKNOWN].includes(rejectionKey(error) ?? "");
export const isSavedInSubtask = (error: unknown) => rejectionKey(error) === SAVED;

/**
 * El rechazo de un envío a una subtarea, ya comprobado: el mismo si el mensaje no quedó en la conversación (repetirlo es
 * seguro), o un aviso sin reintento si quedó o no se pudo saber. Sin respuesta de la máquina no hay rechazo que mirar.
 */
export async function subtaskRejection(error: unknown, send: SubtaskSend): Promise<unknown> {
  const key = rejectionKey(error);
  if (!isMachineReachable(error) || (key && NOT_REJECTED.has(key))) return error;
  const kept = await saved(send);
  if (kept === "no") return error;
  return subtaskNotice(kept === "yes" && key !== UNCERTAIN ? "saved" : "unknown");
}

/**
 * Manda un turno, con la espera del pase del Router IA gratis. En una subtarea, cada rechazo se comprueba antes de
 * repetir; y con la máquina apagada se enciende y se espera el pase primero, para no mandar algo que se va a rechazar.
 */
export async function sendTurn<T>(
  model: string | null | undefined,
  requestPass: AskPass | undefined,
  run: () => Promise<T>,
  preparing?: (waiting: boolean) => void,
  subtask?: SubtaskSend,
): Promise<T> {
  if (!subtask) return sendWithFreeRouterRetry(model, requestPass, run, preparing);
  if (subtask.wake && model && isFreeRouterModel(model) && requestPass) {
    // Si no se pudo encender no hay pase que esperar: el envío sigue su camino y dice qué pasó.
    const on = await subtask.wake().catch(() => false);
    try {
      if (on && (await waitForPass(requestPass, () => preparing?.(true), true)) === "late") throw passLate();
    } finally {
      if (on) preparing?.(false);
    }
  }
  const checked = () => run().catch(async (error: unknown) => { throw await subtaskRejection(error, subtask); });
  return sendWithFreeRouterRetry(model, requestPass, checked, preparing);
}
