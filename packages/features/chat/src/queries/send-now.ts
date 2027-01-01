
import { t } from "../../../../ui/src/lib/i18n";
import { type OpcionDeModelo } from "../../../../ui/src/lib/models";
import { modelOfTurn } from "../../../../ui/src/lib/tasks/credits-access.ts";
import { type Recipient } from "../../../../ui/src/lib/recipients";
import { type TaskMention } from "../../../../ui/src/lib/taskMentions";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { claveDe, detalleDe, prosaDe } from "../../../../ui/src/Failure";
import { capabilities } from "../../../../host/src/platform";
import { createTurnRetry } from "../model/balance-recovery.ts";
import { reportarRechazo } from "../model/failures";
import { unreachable } from "../model/offline-copy";
import { type Msg } from "../model/messageTypes.ts";
import { ENTREGA_SIN_CONFIRMAR, interrumpible, inyectable } from "../../../../ui/src/lib/queue.ts";
import { type Surface } from "../../../../ui/src/lib/tasks/surfaces.ts";
import { type Turn } from "../model/transcript";
import { type Accessor, type Setter } from "solid-js";
import type { DraftsPort, Hilo, SessionRow, createThreadsStore } from "./types.ts";
import type { createAttachments } from "./attachments.ts";
import type { createHandover } from "./handover.ts";
import type { createSendGates } from "./send-gates.ts";
import type { createSend } from "./send.ts";
import type { createThreadStream } from "./thread-stream.ts";


/** Lo que el bloque usaba del cuerpo de App. */
export type SendNowDeps = { agent: Accessor<string>; attachmentsFor: ReturnType<typeof createAttachments>["attachmentsFor"]; claveAbierta?: () => string; cola: ReturnType<typeof createThreadStream>["cola"];
  conversationScope: ReturnType<typeof createThreadStream>["conversationScope"]; deLaTarea: (id: string | null | undefined) => { headers: { "x-danil-machine": string; }; } | undefined;
  drafts: DraftsPort; effortDelTurno: ReturnType<typeof createHandover>["effortDelTurno"]; elegirModelo?: ReturnType<typeof createHandover>["elegirModelo"]; enFondo: ReturnType<typeof createThreadStream>["enFondo"];
  engineCanDispatch: ReturnType<typeof createThreadStream>["engineCanDispatch"]; enviar: ReturnType<typeof createSend>["enviar"];
  filaDe: (id: string) => SessionRow | undefined; handoff: ReturnType<typeof createThreadStream>["handoff"]; handoffAt: ReturnType<typeof createThreadStream>["handoffAt"];
  hilos: Accessor<Record<string, Hilo>>; injecting: ReturnType<typeof createThreadStream>["injecting"]; mandar?: ReturnType<typeof createSendGates>["mandar"]; model: Accessor<string>;
  modo: Accessor<string>; msgs: Accessor<Msg[]>; project: Accessor<string>; queueBusy: ReturnType<typeof createThreadStream>["queueBusy"];
  resumeQueue: ReturnType<typeof createThreadStream>["resumeQueue"]; sessionId: Accessor<string | null>; setAviso?: Setter<{ texto: string; boton?: string; ir?: () => void; } | null>; setDesdeDeTurno: ReturnType<typeof createThreadStream>["setDesdeDeTurno"];
  setError: Setter<string | null>; setInjecting: ReturnType<typeof createThreadStream>["setInjecting"]; setSinSteer: ReturnType<typeof createThreadStream>["setSinSteer"]; setSteerUnconfirmed?: ReturnType<typeof createThreadStream>["setSteerUnconfirmed"];
  sinSteer: ReturnType<typeof createThreadStream>["sinSteer"]; superficies?: Accessor<readonly Pick<Surface, "provider" | "capabilities">[] | null>; taskQueues: ReturnType<typeof createThreadStream>["taskQueues"]; threads: ReturnType<typeof createThreadsStore>;
  workspaceActivo: Accessor<string | null>; };

/** Movido tal cual de packages/shell/src/app/App.tsx (líneas 5514–5723, tarea 2.5). Lo que usaba del cuerpo de App llega por `deps`. */
export function createSendNow(deps: SendNowDeps) {
  const { agent, attachmentsFor, claveAbierta, cola, conversationScope, deLaTarea, drafts, effortDelTurno, elegirModelo, enFondo, engineCanDispatch, enviar, filaDe, handoff, handoffAt, hilos, injecting, model, modo, msgs, project, queueBusy, resumeQueue, sessionId, setAviso, setDesdeDeTurno, setError, setInjecting, setSinSteer, setSteerUnconfirmed, sinSteer, superficies, taskQueues, threads, workspaceActivo } = deps;
  const clearSteerUnconfirmed = (session: string | null, id: string) => {
    if (!session) return;
    setSteerUnconfirmed?.((items) =>
      items.some((item) => item.session === session && item.id === id)
        ? items.filter((item) => !(item.session === session && item.id === id))
        : items,
    );
  };
  /**
   * Una respuesta rápida del agente, mandada como si la persona la hubiera
   * escrito. No toca el borrador, y nunca es un comando `!`: el texto lo
   * escribió el agente y un clic no puede correrlo en la máquina de la persona.
   */
  async function mandarTexto(texto: string, id?: string): Promise<boolean> {
    // Un aviso con su clave: el mismo no entra dos veces, y si la tarea está ocupada espera en la salida.
    if (id && cola().some((item) => item.text === texto)) return true;
    if (id && threads.outboxRepeat(sessionId(), texto)) return true;
    if (queueBusy() || cola().length > 0) {
      // En la cola, un `!` de la persona y uno del agente no se distinguen.
      if (texto.trimStart().startsWith("!")) return false;
      encolarYSoltar(texto, [], undefined, undefined, id);
      return true;
    }
    return enviar({
      text: texto,
      provider: agent(),
      model: model() || null,
      effort: effortDelTurno(),
      permission_mode: modo() || null,
      attachments: [],
    }, undefined, undefined, undefined, id, Boolean(id));
  }

  function encolarYSoltar(text: string, attachments: string[], task_mentions?: TaskMention[], recipients?: Recipient[], id?: string) {
    const libre = cola().length === 0 && enFondo().includes(sessionId() ?? "") &&
      !injecting().some((item) => item.session === sessionId());
    const encolado = encolar(text, attachments, task_mentions, recipients, id);
    if (libre) void mandarAhora(encolado);
  }

  /**
   * Camino único de reintento compartido por «Reintentar» y «Cambiar a <nivel>»:
   * - «Reintentar» manual: reenvía sin tocar la caja aunque haya texto/archivo, y
   *   si la tarea está ocupada o tiene cola encola el reintento con sus adjuntos.
   * - «Cambiar a <nivel>»: solo reenvía si está libre y la caja está vacía (sin
   *   correr `retryDeliveries`); si no, deja el modelo cambiado y no envía.
   */
  const turnRetry = createTurnRetry({
    msgs,
    sessionKey: () => sessionId() ?? claveAbierta?.() ?? "",
    peekDraft: () => {
      const key = claveAbierta ? claveAbierta() : (sessionId() ?? "");
      return key ? drafts.peek(key) : undefined;
    },
    isBusy: queueBusy,
    hasQueued: () => {
      const id = sessionId();
      return Boolean(
        cola().length > 0 ||
        (id && (taskQueues.saved(id)?.items.length ?? 0) > 0) ||
        (id && threads.outboxHas(id)),
      );
    },
    currentSendConfig: () => ({
      provider: agent(),
      model: model() || null,
      effort: effortDelTurno(),
      permission_mode: modo() || null,
    }),
    sendDirect: (m) => enviar(m),
    enqueueRetry: (m) => {
      encolarYSoltar(m.text, m.attachments, m.task_mentions, m.recipients);
      return true;
    },
    onModelChangedOnly: (_opcion, texto) => setAviso?.({ texto }),
    retryDeliveries: async () => {
      const abierta = sessionId();
      if (!abierta) return false;
      try {
        await callEngine("reintentar_reanudacion_por_entregas", { project: project(), session: abierta }, deLaTarea(abierta));
        return true;
      } catch (e) {
        setError(prosaDe(e));
        return false;
      }
    },
  });

  async function reintentar() {
    await turnRetry.retry();
  }

  // Con qué se escribió, capturado aquí: el mensaje se lleva agente, modelo y
  // esfuerzo del momento. Los adjuntos viajan como ruta de origen, copiados
  // al enviar: quitarlo de la cola no deja archivos sueltos.
  function encolar(text: string, attachments: string[], task_mentions?: TaskMention[], recipients?: Recipient[], id: string = crypto.randomUUID()) {
    taskQueues.enqueue({
        id,
        text,
        task_mentions,
        recipients,
        provider: agent(),
        model: model() || null,
        effort: effortDelTurno(),
        permission_mode: modo() || null,
        attachments,
      });
    const session = sessionId(), intent = handoffAt(session);
    if (session && intent?.stopping && !intent.pending && !text.trimStart().startsWith("!")) void handoff.replaceWithQueued(conversationScope(session), id);
    return id;
  }

  function editarEncolado(id: string, text: string, mentions?: TaskMention[]) {
    if (injecting().some((item) => item.id === id)) return;
    clearSteerUnconfirmed(sessionId(), id);
    taskQueues.edit(id, text, mentions);
  }

  function quitarEncolado(id: string) {
    if (injecting().some((item) => item.id === id)) return;
    clearSteerUnconfirmed(sessionId(), id);
    taskQueues.remove(id);
    if (sessionId()) handoff.observe({ kind: "queue-removed", scope: conversationScope(sessionId()!), queueItemId: id });
  }

  /**
   * Deja de ofrecer «Mandar ahora» para ese agente y lo explica una vez. El
   * mensaje no se toca: sigue en la cola y sale cuando cierre el turno — es el
   * camino que el motor ya eligió al negarse.
   */
  function noRecibeAMedias(session: string, provider: string | null, aviso: string, workspace = workspaceActivo()) {
    if (!provider) return;
    const primera = !sinSteer().includes(provider);
    if (primera) setSinSteer((lista) => [...lista, provider]);
    if (!primera) return;
    threads.appendLive(session, [{ role: "system", text: t(aviso), meta: "steer_refused" }], workspace);
  }

  /**
   * Lo que la persona ya hace a mano cuando el agente no recibe mensajes a
   * medias: parar el turno y mandar lo encolado. No es un steer y no se
   * disfraza: el paso que corría se pierde, y el título del botón lo dice.
   */
  async function detenerYEnviar(id: string) {
    const abierta = sessionId(), message = cola().find(item => item.id === id);
    if (!abierta || !message || !interrumpible(message) || injecting().some(item => item.session === abierta && item.id === id)) return;
    if (!engineCanDispatch(abierta)) return handoff.replaceWithQueued(conversationScope(abierta), id);
    // Lo manda el motor: con el recibo de Detener, la cola sale al cerrar el turno.
    taskQueues.prioritize(id);
    await handoff.requestStop(conversationScope(abierta));
    if (!handoffAt(abierta)?.error) await reanudarCola(abierta);
  }

  /**
   * Suelta la cola que retiene el motor, con el orden que se ve ya guardado. Lanza lo que conteste. Los dos pasos
   * van a la tarea y al workspace de cuando se pidió, aunque la persona mire otra cosa mientras se guarda.
   */
  async function pedirDespacho(id: string) {
    const scope = conversationScope(id);
    const soltar = async () => { if (taskQueues.owner() === id) await taskQueues.persist(id, scope.project, cola(), scope); await resumeQueue(scope); };
    const encender = capabilities().wakeMachines;
    // Apagada: se enciende y se repite una vez. Soltarla dos veces no manda nada dos veces.
    await soltar().catch(async (e) => { if (!encender || !unreachable(e)) throw e; await encender(); await soltar(); });
  }

  async function reanudarCola(id: string) {
    try { await pedirDespacho(id); } catch (e) { reportarRechazo(threads, id, e); }
  }

  /**
   * Mete un encolado en el turno que ya corre. Solo sale de la cola si el
   * backend lo aceptó: un mensaje que se borra de la lista sin haber entrado
   * en ningún sitio desaparece sin que nadie sepa que se perdió.
   */
  async function mandarAhora(id: string) {
    const abierta = sessionId();
    const m = cola().find((q) => q.id === id);
    if (!abierta || !m) return;
    // Quién contesta el turno vivo: la fila de la tarea, no el agente con que se
    // escribió lo encolado — el mensaje entra en el turno que corre, no en otro.
    const proveedor = filaDe(abierta)?.provider ?? m.provider;
    if (
      !inyectable(m, { provider: proveedor, surfaces: superficies?.() ?? undefined, refused: sinSteer() }) ||
      injecting().some((item) => item.id === id)
    ) return;
    const sourceProject = project();
    const sourceWorkspace = workspaceActivo();
    // Se mira antes de mandar: el primer evento de la respuesta lo apaga.
    const soloEsperabaFondo = enFondo().includes(abierta);
    setInjecting((items) => [...items, { session: abierta, id }]);
    // Lo último del disco antes de meterlo: con un motor que no devuelve el turno,
    // lo guardado después con su texto es él (`mensajesDelHilo`).
    const tras = [...(hilos()[abierta]?.base ?? [])].reverse().find((msg) => msg.turno)?.turno ?? null;
    try {
      const attachments = await attachmentsFor(m.attachments, deLaTarea(abierta), sourceProject);
      // El turno tal como queda en la transcripción; `null` en un motor que todavía no lo devuelve.
      const guardado = await callEngine<Turn | null>("inject_message", {
        project: sourceProject,
        session: abierta,
        prompt: m.text,
        taskMentions: m.task_mentions ?? [],
        queueId: id,
        attachments,
      }, deLaTarea(abierta));
      if (workspaceActivo() !== sourceWorkspace) return;
      // El turno sigue siendo el mismo, pero lo que contesta cambió: sin esto
      // el rótulo sigue contando desde el arranque hasta el próximo sondeo, y
      // bajo el mensaje recién escrito afirma una espera que no es suya.
      // Solo si ya había reloj: apuntarlo aquí encendería una fila quieta.
      setDesdeDeTurno((d) => (abierta in d ? { ...d, [abierta]: Date.now() } : d));
      clearSteerUnconfirmed(abierta, id);
      taskQueues.remove(id, abierta);
      if (soloEsperabaFondo) threads.continueActivity(abierta, Date.now(), guardado?.id ?? null);
      // Con su `turno`: la relectura de la tarea a mitad del turno ya lo trae de disco, y sin id salía dos veces.
      threads.appendLive(abierta, [{
                role: "user",
                text: m.text,
                task_mentions: m.task_mentions,
                attachments: attachments.length ? attachments : undefined,
                turno: guardado?.id ?? undefined,
                author: guardado?.author ?? undefined,
                // Entra en el turno vivo: corre con su modelo, no con el elegido ahora.
                model: modelOfTurn(msgs(), msgs().length) ?? undefined,
                inyectado: guardado?.id ? undefined : { tras },
              }]);
    } catch (e) {
      const clave = claveDe(e);
      // El turno acaba de cerrar: el mensaje sigue en la cola y sale como el siguiente.
      if (clave === "chat.steer.not_running" || clave === "chat.steer.stopping") return;
      if (clave === "chat.steer.delivered") {
        clearSteerUnconfirmed(abierta, id);
        taskQueues.remove(id, abierta);
        return;
      }
      // Este agente no recibe mensajes a medias: sigue en la cola y sale al cerrar
      // el turno. Cortarlo mataba turnos de Claude que solo esperaban su canal.
      if (clave === "chat.steer.unsupported") {
        noRecibeAMedias(abierta, proveedor, "chat.steer.unsupported", sourceWorkspace);
        return;
      }
      // El ejecutor no pudo saber si entró. Se queda en la cola —borrarlo
      // perdería lo escrito— y se marca dentro de su tarjeta en la cola en lugar
      // de insertar una fila suelta en el hilo.
      if (detalleDe(e) === ENTREGA_SIN_CONFIRMAR) {
        if (proveedor && !sinSteer().includes(proveedor)) setSinSteer((lista) => [...lista, proveedor]);
        setSteerUnconfirmed?.((items) =>
          items.some((item) => item.session === abierta && item.id === id)
            ? items
            : [...items, { session: abierta, id }],
        );
        return;
      }
      reportarRechazo(threads, abierta, e);
    } finally {
      setInjecting((items) => items.filter((item) => item.id !== id));
    }
  }
  /**
   * «Cambiar a <nivel>» en una fila de saldo insuficiente: aplica el modelo y
   * delega el reenvío en el mismo camino `turnRetry.retry` (si la tarea está
   * ocupada, tiene cola o la caja tiene contenido, el modelo queda cambiado,
   * la caja no se toca y no envía).
   */
  const cambiarModeloYReenviar = (opcion: OpcionDeModelo, sourceRow?: Msg) =>
    turnRetry.switchModelAndRetry((opt) => (elegirModelo ? elegirModelo(opt) : false), opcion, sourceRow);

  return { cambiarModeloYReenviar, detenerYEnviar, editarEncolado, encolar, encolarYSoltar, mandarAhora, mandarTexto, quitarEncolado, reanudarCola, reintentar, pedirDespacho };
}
