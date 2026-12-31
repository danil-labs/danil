import { type Encolado, type RazonDeRetencion, esDeLaTerminal, razonDeRetencion, resend, sobreDeEnvio } from "../../../../packages/ui/src/lib/queue.ts";
import { QUEUE_DISPATCH_FEATURE, QUEUE_FEATURE } from "../../../../packages/features/task-queues/src/model.ts";
import { isSavedInSubtask } from "../../../../packages/features/chat/src/queries/subtask-send.ts";
import { type TaskView, recentTurns, runShell, sendToTask, taskDefaults } from "./engine.ts";
import { failureKey } from "./failureNotice.ts";
import { type Host, HostError } from "./hosts.ts";

/**
 * La cola que guarda el motor de la tarea (`chat_queue_v1`), con la misma regla que la ventana. La de
 * `steer.ts` es otra: lo escrito aquí que aún no salió del teléfono. Sin React Native: se prueba en Node.
 */

/** La tarea a la que pertenece la cola. */
export type QueueTarget = { host: Host; workspace: string; folder: string; session: string };
export type EngineQueue = { items: readonly Encolado[]; reason: RazonDeRetencion | null; /** Hay algo que «mandar» suelta. */ sendable: boolean };

const NOTHING: EngineQueue = { items: [], reason: null, sendable: false };

/** Leerla no enciende la máquina. `null`: no se pudo saber, y lo que ya se veía se queda. */
export async function readEngineQueue(at: QueueTarget): Promise<readonly Encolado[] | null> {
  // Los mismos argumentos que la web: la copia del relay se busca por ellos.
  const answer = await at.host.call<Encolado[] | null>("load_queue", at.workspace, { project: at.folder, session: at.session }).catch(() => null);
  return answer && (answer.value ?? []);
}

/**
 * Lo que se enseña y por qué no sale. Con la máquina apagada nada sale solo: se ofrece mandar, y eso la
 * enciende. Encendida y sin anunciar que despacha su cola, esa cola es de la ventana y aquí no se toca.
 */
export function engineQueueView(items: readonly Encolado[], task: { on: boolean; features: readonly string[]; asking: boolean; running: boolean }): EngineQueue {
  const held = items.some((item) => item.held);
  const dispatches = held || (task.on && [QUEUE_FEATURE, QUEUE_DISPATCH_FEATURE].every((feature) => task.features.includes(feature)));
  if (!items.length || (task.on && !dispatches && !items.some((item) => item.uncertain))) return NOTHING;
  const reason = razonDeRetencion(items, { pregunta: task.asking, despacha: dispatches, ocupada: task.running });
  return { items, reason, sendable: reason !== null && reason !== "pregunta" && items.some((item) => !item.uncertain) };
}

/** Un `!` de la cola que ya no está en ella, o que no es de la persona, no se vuelve a ofrecer. */
const NOT_RUNNABLE = new Set(["chat.shell.not_queued", "chat.shell.not_from_person"]);

/** «mandar»: suelta la cola. Sale ya, o al cerrar el turno. Un `!` a la cabeza no lo corre el motor: se corre desde aquí. */
export async function releaseQueue(at: QueueTarget, items: readonly Encolado[], view: TaskView | null, running: boolean): Promise<void> {
  const head = items.find((item) => !item.uncertain);
  if (!head || running || !esDeLaTerminal(head)) {
    await at.host.call("queue_resume", at.workspace, { project: at.folder, session: at.session });
    return;
  }
  const now = view ? taskDefaults(view) : { provider: head.provider, model: head.model };
  try {
    await runShell(at.host, at.workspace, { folder: at.folder, session: at.session, command: head.text.trimStart().slice(1), queueId: head.id, ...now, effort: head.effort, permissionMode: head.permission_mode });
  } catch (error) {
    if (!NOT_RUNNABLE.has(failureKey(error) ?? "")) throw error;
  }
  await dropQueued(at, head.id);
}

/**
 * «Enviar de nuevo»: como mensaje nuevo, porque quizá ya salió. Deja la cola solo si el motor lo aceptó. Si
 * ya no está en ella (salió o se quitó en otra ventana) no se manda.
 */
export async function resendQueued(at: QueueTarget, id: string, subtask = false): Promise<void> {
  // Encendida antes de mirar: la copia de una máquina apagada no dice si otra ventana ya lo resolvió.
  await at.host.wake();
  const item = (await freshQueue(at)).find((row) => row.id === id && row.uncertain);
  if (!item) return;
  const anchor = subtask ? { afterTurn: (await recentTurns(at.host, at.workspace, at.folder, at.session)).at(-1)?.id ?? null } : undefined;
  const sent = resend(item, failureKey, (clientMessageId) => sendToTask(at.host, at.workspace, at.folder, at.session, {
    prompt: item.text, provider: item.provider, model: item.model, effort: item.effort,
    permissionMode: item.permission_mode, attachments: item.attachments, envelope: sobreDeEnvio(item), clientMessageId, subtask: anchor,
  }));
  await sent.catch(async (error: unknown) => {
    if (isSavedInSubtask(error)) await dropQueued(at, id).catch(() => {});
    throw error;
  });
  // Ya salió: si quitarlo falla no es un error del envío. Sigue a la vista, y repetir no lo duplica.
  await dropQueued(at, id).catch(() => {});
}

/** La cola de ahora. Dos lecturas iguales a la vez comparten respuesta: la segunda empieza después de esta petición. */
async function freshQueue(at: QueueTarget): Promise<readonly Encolado[]> {
  const read = () => at.host.call<Encolado[] | null>("load_queue", at.workspace, { project: at.folder, session: at.session });
  await read();
  const { value, cachedAt } = await read();
  // Una copia puede no traer lo último: guardarla lo borraría.
  if (cachedAt !== null) throw new HostError("machine_off", at.host.label);
  return value ?? [];
}

/**
 * Quita uno. La cola se relee antes de guardarla: otra ventana pudo cambiarla. Lo que entre después de leerla lo
 * conserva el motor, que recibe en `known` lo que se leyó (`chat_queue_known_v1`). Uno anterior lo ignora y, si se
 * cortó a medio despacho, el primer guardado le devuelve ese lote a la cola y el segundo ya lo quita.
 */
export async function dropQueued(at: QueueTarget, id: string): Promise<void> {
  for (let save = 0; save < 2; save++) {
    const items = await freshQueue(at);
    const queued = items.filter((item) => item.id !== id);
    if (queued.length === items.length) return;
    await at.host.call("save_queue", at.workspace, { project: at.folder, session: at.session, queued, engineDispatch: true, known: items.map((item) => item.id) });
  }
}
