import type { Recipient, ReplyTo, SenderTask } from "./recipients.ts";
import type { TaskMention } from "./taskMentions.ts";
import { fnv1a } from "./folderColor.ts";
import { canonicalAgentId, supportsSteer } from "./tasks/agents.ts";
import type { Surface } from "./tasks/surfaces.ts";

// Conserva la configuración al encolar; el lote adopta la del último mensaje.
export type Encolado = {
  id: string;
  text: string;
  task_mentions?: TaskMention[];
  provider: string;
  model: string | null;
  effort: string | null;
  /**
   * Con cuánta vigilancia se escribió, capturado al encolar como el modelo.
   *
   * Es del mensaje y no de la caja porque un turno encolado puede salir minutos
   * después: si leyera el modo del momento de despacharse, alguien que cambiara
   * a automático mientras espera se encontraría con que lo que escribió para
   * aprobar a mano ya se hizo solo.
   */
  permission_mode: string | null;
  attachments: string[];
  /**
   * A quién va dirigido. Sin él, lo que se escribió para un encargado sale
   * como un turno más de esta conversación.
   */
  recipients?: Recipient[];
  /**
   * El sobre de una entrega que la cola guardó mientras el chat contestaba
   * (`runtime/chat/queue.rs`). La cola la vacía la ventana: lo que no se
   * devuelva aquí aterriza firmado como de la persona y sin dónde contestar.
   */
  agent?: string | null;
  /** Por qué canal lo escribió la persona (`Turn::channel`). */
  channel?: string | null;
  reply_to?: ReplyTo | null;
  /** Cuántos saltos entre encargados lleva. Se cuenta y se pinta, no se limita. */
  hops?: number | null;
  /** La tarea que lo mandó por el CLI (`Turn::from_task`). */
  from_task?: SenderTask | null;
  /**
   * El escritorio activo al encolarlo, no al salir: lo que lance un chat de
   * agente en ese turno cae ahí (`spaces::TurnDesk`).
   */
  space?: string | null;
  /** El motor retiene su cola (`load_queue`, `chat_queue_v1`): no sale sola. Lo escrito aquí lo ignora. */
  held?: boolean;
  /** El motor no sabe si salió (se reinició a mitad del despacho): no lo reenvía solo. Lo escrito aquí lo ignora. */
  uncertain?: boolean;
};

/**
 * De quién es la cola que se tiene en la mano.
 *
 * **Lo encolado es de una SESIÓN, pero se sostiene en una sola señal**: la de la
 * tarea que se está mirando. Cambiar de tarea es entonces una secuencia de
 * asignaciones —la sesión primero, soltar la cola después— y en Solid cada una
 * corre los efectos antes de la siguiente. En ese hueco de un paso la cola de
 * una tarea se encuentra con la sesión de otra: guardarla ahí la escribiría en
 * la carpeta equivocada y la dejaría vacía en la suya.
 *
 * La ventana no manda nada de la cola por su cuenta: la despacha el motor que
 * anuncia `chat_queue_dispatch_v1`, y si no, la persona con «Enviar».
 */

/**
 * Por qué la cola no sale sola: una pregunta sin contestar, el motor la retiene,
 * no se sabe si su motor la despacha (`manual`) o la encabeza un `!`, que el motor no corre.
 */
export type RazonDeRetencion = "pregunta" | "motor" | "manual" | "terminal";

/**
 * ¿La cola en la mano es la de la tarea que se está mirando?
 *
 * Los dos `null` a la vez **sí son la misma**: es la conversación en blanco con
 * lo que se escribió durante su primer turno, que aún no tiene id porque lo
 * reparte Rust al crear la sesión. `enviar` le pone dueño en cuanto vuelve.
 */
function esDeLaTareaAbierta(de: string | null, mirando: string | null): boolean {
  return de === mirando;
}

/**
 * ¿Se escribe el `.cola.json`, y de qué sesión?
 *
 * Sin dueño no hay carpeta donde escribir —el primer turno la crea y entonces se
 * guarda de golpe—, y con un dueño que no es la tarea abierta lo que se
 * guardaría es la cola de otra: eso es lo que dejaba `.cola.json` vacíos en la
 * tarea que se acababa de dejar.
 */
export function guardable(de: string | null, mirando: string | null): de is string {
  return de !== null && esDeLaTareaAbierta(de, mirando);
}

// Un `!` o un `/` es un comando: no entra en un turno vivo ni se interrumpe con él.
function esComando(item: Encolado): boolean {
  return /^[!/]/.test(item.text.trimStart());
}

/**
 * La inyección no lleva sobre ni admite menciones: conserva la autoría del mensaje,
 * y requiere que el agente del turno admita steering (descarta `Steer::Cola` y
 * los agentes de `Steer::Extension` ya negados en `refused`).
 */
export function inyectable(
  item: Encolado,
  options?: {
    provider?: string | null;
    surfaces?: readonly Pick<Surface, "provider" | "capabilities">[];
    refused?: readonly string[];
  },
): boolean {
  if (item.task_mentions?.length || !interrumpible(item)) return false;
  const provider = options?.provider ?? item.provider;
  if (!supportsSteer(provider, options?.surfaces)) return false;
  const canonical = canonicalAgentId(provider);
  if (options?.refused?.some((entry) => canonicalAgentId(entry) === canonical)) return false;
  return true;
}

/** Un mensaje propio para el siguiente turno admite menciones y adjuntos. */
export function interrumpible(item: Encolado): boolean {
  return !esComando(item) && !conSobre(item);
}

function conSobre(item: Encolado): boolean {
  return Boolean(item.agent || item.channel || item.reply_to || item.hops != null || item.from_task);
}

/** Las entregas de otra tarea conservan su remitente y no se editan desde esta cola. */
export function deOtraTarea(item: Encolado): boolean {
  return !item.channel && Boolean(item.from_task || item.agent);
}

/** El `!` que escribió la persona. Espejo de `queue::comando_de` en Rust. */
export function esDeLaTerminal(item: Encolado): boolean {
  return (
    item.text.trimStart().startsWith("!") &&
    !item.agent && !item.channel && !item.reply_to && item.hops == null && !item.from_task
  );
}

/**
 * Por qué la cola no sale sola, igual en la web y en el teléfono. Lo que quizá ya salió no cuenta:
 * se reenvía aparte. `despacha`: consta que su motor la manda al cerrar el turno.
 */
export function razonDeRetencion(cola: readonly Encolado[], tarea: { pregunta: boolean; despacha: boolean; ocupada: boolean }): RazonDeRetencion | null {
  const head = cola.find((item) => !item.uncertain);
  if (tarea.pregunta) return "pregunta";
  if (!tarea.despacha) return "manual";
  if (cola.some((item) => item.held)) return "motor";
  return head && esDeLaTerminal(head) && !tarea.ocupada ? "terminal" : null;
}

/** Lo que un mensaje lleva a `send_message` además del texto y el modelo: sin esto sale sin menciones o firmado como de la persona. */
export function sobreDeEnvio(item: Pick<Encolado, "task_mentions" | "recipients" | "agent" | "channel" | "reply_to" | "hops" | "from_task">) {
  return {
    taskMentions: item.task_mentions ?? [], recipients: item.recipients ?? [],
    fromAgent: item.agent ?? null, fromChannel: item.channel ?? null,
    replyTo: item.reply_to ?? null, hops: item.hops ?? null, fromTask: item.from_task ?? null,
  };
}

/** Reenvíos distintos de un mismo mensaje: cada uno cuenta solo si el motor tampoco sabe si salió el anterior. */
const MAX_RESENDS = 5;

/**
 * La clave de «Enviar de nuevo». Sale del mensaje y no del azar: si la respuesta se pierde y la persona repite,
 * aquí o en otra ventana, el motor reconoce el mismo envío y no lo duplica. Otro texto es otro envío.
 */
export const resendKey = (item: Pick<Encolado, "id" | "text">, attempt: number) => `again-${attempt}-${item.id.slice(0, 80)}-${fnv1a(`${item.id}\n${item.text}`).toString(36)}`;

/** «Enviar de nuevo», igual en la web y en el teléfono. `null`: el motor ya lo tenía, quizá junto a otros en un lote. */
export async function resend<T>(item: Pick<Encolado, "id" | "text">, errorKey: (error: unknown) => string | null, send: (clientMessageId: string) => Promise<T>): Promise<T | null> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send(resendKey(item, attempt));
    } catch (error) {
      const key = errorKey(error);
      if (key === "chat.error.client_message_id_reused") return null;
      if (key !== "chat.error.client_message_uncertain" || attempt === MAX_RESENDS) throw error;
    }
  }
}

/**
 * ¿Pide la ventana que el agente conteste a la salida de un `!` que acaba de
 * cerrar? Con algo detrás en la cola no: lo siguiente la lleva o la vuelve a
 * esperar. Sin superficie utilizable tampoco: la salida viaja con el primer mensaje.
 */
export function contestaALaTerminal(restantes: readonly Encolado[], detenido: boolean, hayQuienConteste: boolean): boolean {
  return restantes.length === 0 && !detenido && hayQuienConteste;
}

/** Un `!` no llama a ningún modelo: la caja lo manda aunque no haya superficie utilizable. */
export function seMandaSinSuperficie(texto: string): boolean {
  return texto.startsWith("!");
}

/**
 * Lo que contesta el ejecutor cuando despachó el mensaje pero no pudo saber si
 * entró (`runtime/chat/delivery.rs`, `ACCEPTANCE_UNKNOWN`). Es una clave
 * interna, no una frase: pintarla deja ese identificador en el hilo con un
 * reintento que repite el mismo camino. La ventana la cuenta con
 * `chat.steer.unconfirmed`; OpenCode 2.x cae aquí (rechaza el segundo prompt).
 */
export const ENTREGA_SIN_CONFIRMAR = "executor_acceptance_unknown";

export type QueueScope = { workspace: string | null; generation: number; session: string | null; project: string };
export type Saved = { project: string; items: Encolado[] };
export type QueueRoute = { headers: Record<string, string> };
export type TaskQueuesDeps = {
  scope: () => QueueScope;
  /** Where that task's calls go right now (its machine and context). */
  route?: (scope: QueueScope & { session: string }) => QueueRoute;
  /** `live`: from the engine itself, never a stored copy or a read already on its way. `awake`: and without starting its machine. */
  readQueue: (scope: QueueScope & { session: string }, live?: true | "awake", route?: QueueRoute) => Promise<Encolado[]>;
  /** `known`: the ids this window has seen in the engine's queue. It keeps what it holds and is not among them. */
  writeQueue: (scope: QueueScope & { session: string }, items: Encolado[], route: QueueRoute | undefined, known: string[]) => Promise<unknown>;
  onSaveFailure: (error: unknown, scope: QueueScope & { session: string }) => void;
  /** The task's machine is known to be off. */
  asleep?: (scope: QueueScope & { session: string }) => boolean;
  /** The provisional id of the task whose first turn is starting in view. */
  unborn?: () => string | null;
};
