import { batch, type Accessor } from "solid-js";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { claveDe } from "../../../../ui/src/Failure";
import { isSameSendContext } from "./send-scope.ts";
import { type Agent } from "../../../../ui/src/lib/model.ts";
import type { ActiveViewStore } from "../../../../ui/src/lib/activeView.ts";
import { type Encolado } from "../components/MessageQueue";
import { reportarRechazo } from "../model/failures";
import { isChunkLoadError } from "../../../../ui/src/lib/new-version.ts";
import { statusOf } from "../../../../ui/src/lib/status/index.ts";
import { queueUnsent, type SendAttempt, withdrawNotice } from "./send-outbox.ts";
import { comandoEscrito } from "../model/slashOutput";
import { type Msg } from "../screens/Chat";
import type { createThreadStream } from "./thread-stream.ts";
import type { SessionRow, WorkspaceContextPort, createThreadsStore } from "./types.ts";
import { isSavedInSubtask } from "./subtask-send.ts";

export type Pendientes = {
  records?: { permissions: { id: string; request_id: string; state: string; [key: string]: unknown }[] };
  // `id` y `revision` faltan en un motor anterior a los pendientes durables.
  questions: { id?: string; request_id: string; revision?: number; turn: string }[];
  permissions: { id?: string; request_id: string; revision?: number; tool: string; target: string | null }[];
};

/** Lo que esa tarea tiene esperando. No lanza: sin respuesta, no hay nada. */
export function readPendingRequests(
  session: string,
  workspace: string | null,
  opcionesDeLaTarea: (id: string | null | undefined, workspace: string | null | undefined) => { headers: { [k: string]: string } },
) {
  return callEngine<Pendientes>("pending_requests", { session }, opcionesDeLaTarea(session, workspace)).catch(() => null);
}

/** Revierte o registra un fallo de envío conservando la consistencia entre vista provisional, cola y actividad. */
export function handleSendFailure(
  deps: {
    activeView: ActiveViewStore;
    agents: Accessor<Agent[]>;
    conversationScope: ReturnType<typeof createThreadStream>["conversationScope"];
    handoff: ReturnType<typeof createThreadStream>["handoff"];
    marcarQuieta: ReturnType<typeof createThreadStream>["marcarQuieta"];
    retirarNaciendo: (id: string) => { project: string; row: SessionRow }[];
    sessionId: Accessor<string | null>;
    setArrancando: ReturnType<typeof createThreadStream>["setArrancando"];
    taskQueues: ReturnType<typeof createThreadStream>["taskQueues"];
    threads: ReturnType<typeof createThreadsStore>;
    vivas: Accessor<string[]>;
    workspaceActivo: Accessor<string | null>;
    workspaceContext: WorkspaceContextPort;
  },
  state: {
    /** Cierra la actividad de este envío donde se abrió. */
    closeActivity: () => void;
    error: unknown;
    carryStopped: symbol;
    outboxAhead?: symbol;
    /** Lo que llegó a mandarse: sin esto no hay nada que guardar en la salida. */
    intento?: SendAttempt | null;
    abierta: string | null;
    provisional: string | null;
    dormida: string | null;
    naceDormida: string | null;
    enviado: boolean;
    generation: number;
    initialWorkspace?: string | null;
    initialContext?: string | null;
    proyecto: string;
    clave: string;
    turnoPropio: Msg;
    entrando: Msg[];
    m: Omit<Encolado, "id">;
    movedAttachments?: string[] | null;
    clientMessageId: string;
    respuestas: boolean;
    deLaCola: string | undefined;
    /** Un aviso que puede esperar: si otro turno ocupa la tarea, sale después por la salida. */
    waitsTurn?: boolean;
    destination: { session: string; project: string } | undefined;
  },
): boolean {
  const { activeView, agents, conversationScope, handoff, marcarQuieta, retirarNaciendo, sessionId, setArrancando, taskQueues, threads, workspaceContext } = deps;
  const { error: e, carryStopped, outboxAhead, intento, abierta, provisional, dormida, naceDormida, enviado, generation, proyecto, clave, turnoPropio, entrando, m, movedAttachments, clientMessageId, respuestas, deLaCola, waitsTurn, destination } = state;

  if (abierta && dormida) threads.markMachineWait(abierta, null);
  if (provisional && naceDormida) threads.markMachineWait(provisional, null);
  // Sin esto queda una tarea que nadie creó: la fila y la pestaña se
  // pintaron contando con que Rust aceptara el turno.
  const retirarProvisional = () => {
    if (!provisional || enviado) return;
    retirarNaciendo(provisional);
    // La vista vuelve al borrador en el mismo lote: el fallo se pinta en el
    // blanco y el texto vuelve a la caja (`mandar` lo repone con `false`).
    activeView.clearProvisional(provisional);
  };
  if (!isSameSendContext(generation, workspaceContext.generation(), state.initialWorkspace, state.initialContext)) {
    // La mudanza ya soltó la tarea (`vivas`), pero su reloj seguía corriendo al volver. Si allá corre otro turno, es suyo.
    const otroTurno = !!abierta && deps.workspaceActivo() === state.initialWorkspace && deps.vivas().includes(abierta);
    batch(() => {
      if (!otroTurno) state.closeActivity();
      retirarProvisional();
      threads.rejectOptimistic(clave, [turnoPropio, ...entrando]);
    });
    return false;
  }
  if (abierta && !enviado) handoff.observe({ kind: "rejected", scope: conversationScope(abierta, proyecto), error: e });
  if (e === carryStopped) {
    // El texto vuelve a la caja: el globo se iría duplicado y el blanco recupera su selector.
    batch(() => {
      retirarProvisional();
      threads.rejectOptimistic(clave, [turnoPropio, ...entrando]);
      if (!abierta) { threads.finishActivity("", undefined, "failed"); setArrancando(false); }
    });
    return false;
  }
  if (destination && !waitsTurn && claveDe(e) === "history.error.busy") {
    batch(() => {
      retirarProvisional();
      threads.rejectOptimistic(clave, [turnoPropio, ...entrando]);
      marcarQuieta(destination.session, "failed");
    });
    throw e;
  }
  // La máquina de la tarea no contesta: el mensaje espera en la salida, con su clave, y sale al volver.
  if (queueUnsent({ threads, marcarQuieta }, { error: e, outboxAhead, intento, abierta, respuestas, enviado, waitsTurn, clientMessageId, proyecto, clave, text: m.text, turnoPropio, entrando })) return true;
  // Lo escrito para una tarea que otro turno ocupa espera en su cola, con la misma identidad.
  if (!respuestas && !deLaCola && claveDe(e) === "history.error.busy" && abierta === sessionId()) {
    batch(() => {
      retirarProvisional();
      threads.rejectOptimistic(clave, [turnoPropio, ...entrando]);
      taskQueues.enqueue({ ...m, attachments: movedAttachments ?? m.attachments, id: clientMessageId }, true);
      if (!abierta) { threads.finishActivity("", undefined, "failed"); setArrancando(false); }
      if (abierta) marcarQuieta(abierta);
    });
    return true;
  }
  // Ya salió: un fallo posterior no es un envío fallido ni devuelve el texto a la caja.
  if (enviado) { threads.acknowledgeOptimistic(clave, [...entrando, turnoPropio]); return true; }
  if (withdrawNotice({ threads, marcarQuieta }, { waitsTurn, abierta, clave, turnoPropio, entrando })) throw e;
  // Error real de envío: el globo se queda con «Reintentar» y la caja no lo repone.
  // Un trozo que ya no existe (otro despliegue) no salió: el texto vuelve a la caja, que se guarda
  // antes de recargar, y la fila ofrece «Recargar» en vez de reintentar contra el mismo trozo.
  const versionNueva = isChunkLoadError(e);
  const estado = statusOf(e);
  const esError = estado.clase === "error";
  batch(() => {
    retirarProvisional();
    if (versionNueva || estado.clase === "transient") threads.rejectOptimistic(clave, [turnoPropio, ...entrando]);
    else threads.acknowledgeOptimistic(clave, [...entrando, turnoPropio]);
    if (!abierta) { threads.finishActivity("", undefined, esError ? "failed" : undefined); setArrancando(false); }
    if (abierta) marcarQuieta(abierta, esError ? "failed" : undefined);
    // Una negativa de comando llega como clave: la frase nombra lo escrito.
    // Si un transitorio no pudo entrar a la cola de salida (p. ej. tarea nueva), conserva «Reintentar»
    // para nunca dejar un spinner fijo sin salida.
    reportarRechazo(
      threads,
      clave,
      e,
      {
        command: comandoEscrito(m.text),
        agent: agents().find((a) => a.id === m.provider)?.label ?? m.provider,
      },
      { fallbackRetry: estado.clase === "transient" },
    );
  });
  if (respuestas) throw e;
  // Ya está escrito en la subtarea: ni vuelve a la caja ni sigue en la cola.
  return isSavedInSubtask(e);
}
