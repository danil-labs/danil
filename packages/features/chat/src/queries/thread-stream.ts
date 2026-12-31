
import { t } from "../../../../ui/src/lib/i18n";
import { type HandlerStatusRow, type Project } from "../../../../ui/src/lib/model.ts";
import { type SenderTask } from "../../../../ui/src/lib/recipients.ts";
import { type TextEdit } from "../../../../ui/src/lib/taskMentions.ts";
import { type Ventana } from "../../../../ui/src/lib/usage";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { capabilities } from "../../../../host/src/platform";
import { type Encolado } from "../components/MessageQueue";
import { type AlmacenDePreguntas, type PreguntasAMedias } from "../components/Questions";
import { type ComandoEnVivo } from "../components/ShellCard";
import { type ComposerBanner, upsertComposerBanner } from "../model/composerBanners.ts";
import { type Session } from "../model/transcript.ts";
import { type PermissionRequest } from "../screens/Chat";
import { type ComandoQueNace, type TerminalLanzada } from "./sleepSession.ts";
import { batch, createEffect, createSignal, on, onCleanup, type Accessor, type Setter } from "solid-js";
import type { ConversationScope, CreateConversationHandoff, CreateEngineQueue, CreateTaskQueues, MachineWait, MachinesPort, SessionRow, WatchProfilesPort, WorkspaceContextPort, createThreadsStore } from "./types.ts";
import type { ActiveViewStore } from "../../../../ui/src/lib/activeView.ts";
import type { createResync } from "./resync.ts";
import type { createShellCommand } from "./shell-command.ts";
import { createThreadMentions } from "./thread-mentions.ts";
import { waitEnded } from "./threads-store-core.ts";


/** Lo que el bloque usaba del cuerpo de App. */
export type ThreadStreamDeps = {
  activeView: ActiveViewStore;
  apagadas: Accessor<Readonly<Record<string, string>>>;
  claveAbierta: () => string;
  createConversationHandoff: CreateConversationHandoff;
  createEngineQueue: CreateEngineQueue;
  createTaskQueues: CreateTaskQueues;
  deLaTarea: (id: string | null | undefined) => { headers: { "x-danil-machine": string; }; } | undefined;
  enviarFiltro: ReturnType<typeof createResync>["enviarFiltro"];
  filaDe: (id: string) => SessionRow | undefined;
  input: () => string;
  leerTarea: (project: string, id: string, before?: number | null | undefined) => Promise<Session>;
  lifecycleRevision: number;
  loadResult: (id: string, session: Session, clear: boolean, generation: number) => void;
  machineName: (id: string, local?: boolean) => string;
  machineOf: (id: string | null | undefined) => { headers: { "x-danil-machine": string; }; } | undefined;
  machineWaits: Accessor<Readonly<Record<string, MachineWait>>>;
  machineWakes: (id: string) => boolean;
  machines: MachinesPort;
  mandarElegido: ReturnType<typeof createShellCommand>["mandarElegido"];
  opcionesDeLaTarea: (id: string | null | undefined, workspace: string | null | undefined) => { headers: { [k: string]: string; }; };
  project: Accessor<string>;
  projectList: Accessor<Project[]>;
  reconcileActiveTurns: ReturnType<typeof createResync>["reconcileActiveTurns"];
  sesiones: Accessor<Record<string, SessionRow[]>>;
  sessionId: Accessor<string | null>;
  setError?: Setter<string | null>;
  setInput: (value: string, inputType?: string, change?: TextEdit) => void;
  tareaDelRiel: (id: string) => SenderTask | null;
  threads: ReturnType<typeof createThreadsStore>;
  watchHandlerStatuses: (project: string) => () => HandlerStatusRow[];
  watchProfiles: WatchProfilesPort;
  workspaceActivo: Accessor<string | null>;
  workspaceContext: WorkspaceContextPort;
};

/** Movido tal cual de packages/shell/src/app/App.tsx (líneas 1131–1449, tarea 2.5). Lo que usaba del cuerpo de App llega por `deps`. */
export function createThreadStream(deps: ThreadStreamDeps) {
  const { activeView, apagadas, claveAbierta, createConversationHandoff, createEngineQueue, createTaskQueues, deLaTarea, filaDe, input, leerTarea, loadResult, machineName, machineOf, machineWaits, machineWakes, machines, opcionesDeLaTarea, project, projectList, sesiones, sessionId, setError, setInput, tareaDelRiel, threads, watchHandlerStatuses, watchProfiles, workspaceActivo, workspaceContext } = deps;
  const enviarFiltro: ThreadStreamDeps["enviarFiltro"] = (...a: Parameters<ThreadStreamDeps["enviarFiltro"]>) => deps.enviarFiltro(...a);
  const mandarElegido: ThreadStreamDeps["mandarElegido"] = (...a: Parameters<ThreadStreamDeps["mandarElegido"]>) => deps.mandarElegido(...a);
  const reconcileActiveTurns: ThreadStreamDeps["reconcileActiveTurns"] = (...a: Parameters<ThreadStreamDeps["reconcileActiveTurns"]>) => deps.reconcileActiveTurns(...a);
  /** Una máquina que ya anunció `online` por el relay deja atrás «Encendiendo…» sin esperar a que termine `send_message`. */
  createEffect(() => {
    const waits = machineWaits();
    if (!Object.keys(waits).length) return;
    threads.reconcileMachineWaits(machines());
  });
  /**
   * El destino que demora el envío. Si la tarea aún no tiene id,
   * la espera se muestra en su envío provisional o en el borrador.
   */
  const esperaMaquinaEn = (sesion: string | null | undefined) => {
    const id = sesion ?? (sessionId() ? null : activeView.provisionalId());
    const wait = (id ? machineWaits()[id] : undefined) ?? (sesion || sessionId() ? undefined : machineWaits()[claveAbierta()]);
    if (!wait || waitEnded(wait, machines())) return null;
    return { phase: wait.phase, name: machineName(wait.machine), wakes: machineWakes(wait.machine) };
  };
  // Encendida por otra vía (otra ventana, otra acción), la tarea se vuelve a leer de su motor.
  createEffect(on(() => {
    const id = sessionId();
    return id && apagadas()[id] && filaDe(id)?.machine_on === true ? id : null;
  }, (id) => {
    if (!id) return;
    const generation = workspaceContext.generation();
    void leerTarea(project(), id).then((s) => loadResult(id, s, false, generation)).catch(() => {});
  }));
  // Lo contestado a medias de cada pregunta, por sesión y turno: los ids
  // `q1..qN` se repiten entre turnos. Aquí y no en la tarjeta, que se desmonta
  // con su pestaña.
  const [preguntasAMedias, setPreguntasAMedias] = createSignal<ReadonlyMap<string, PreguntasAMedias>>(new Map());
  const claveDePregunta = (session: string, turno: string) => `${session}\u0000${turno}`;
  const almacenDePreguntas = (session: () => string | null): AlmacenDePreguntas => ({
    leer: (turno) => preguntasAMedias().get(claveDePregunta(session() ?? "", turno)),
    escribir: (turno, aMedias) =>
      setPreguntasAMedias((m) => new Map(m).set(claveDePregunta(session() ?? "", turno), aMedias)),
  });
  const soltarPreguntas = (session: string, turno?: string) =>
    setPreguntasAMedias((m) => {
      const suyas = [...m.keys()].filter((k) =>
        turno === undefined ? k.startsWith(`${session}\u0000`) : k === claveDePregunta(session, turno),
      );
      if (suyas.length === 0) return m;
      const resto = new Map(m);
      for (const k of suyas) resto.delete(k);
      return resto;
    });
  // Qué tareas están contestando ahora mismo, por id. Era un `busy` de la
  // aplicación entera: con un turno vivo, la caja de CUALQUIER otra tarea
  // enseñaba «Detener turno» en `type="button"`, y empezar algo mientras el
  // agente pensaba era imposible. El backend nunca tuvo ese límite
  // —`chat::vivos()` es un conjunto de sesiones, cada turno corre en su
  // propio hilo—: lo que faltaba estaba aquí.
  const [vivas, setVivas] = createSignal<string[]>([]);
  const finishedTurns = new Map<string, { ok: boolean | null | undefined; statusClass?: string | null }>();
  const [settlingTurns, setSettlingTurns] = createSignal<string[]>([]);
  const turnRevisions = new Map<string, number>();
  function advanceTurn(id: string) {
    deps.lifecycleRevision++;
    const revision = (turnRevisions.get(id) ?? 0) + 1;
    turnRevisions.set(id, revision);
    return revision;
  }
  const pendingStarts = new Map<string, symbol>();
  const [injecting, setInjecting] = createSignal<{ session: string; id: string }[]>([]);
  /**
   * Los agentes que ya contestaron que no reciben mensajes a mitad del turno
   * (`chat.steer.unsupported`) o que dejaron la entrega sin confirmar. Con uno
   * de ellos «Mandar ahora» no haría nada: el mensaje se queda en la cola. Es
   * del agente y no de la tarea, y abrir la ventana lo olvida.
   */
  const [sinSteer, setSinSteer] = createSignal<string[]>([]);
  const [steerUnconfirmed, setSteerUnconfirmed] = createSignal<{ session: string; id: string }[]>([]);
  const [composerBanners, setComposerBanners] = createSignal<Record<string, ComposerBanner[]>>({});
  const addComposerBanner = (session: string, banner: ComposerBanner) =>
    setComposerBanners((all) => ({ ...all, [session]: upsertComposerBanner(all[session] ?? [], banner) }));
  const dismissComposerBanner = (session: string, id: string) =>
    setComposerBanners((all) => {
      const list = all[session];
      if (!list?.some((b) => b.id === id)) return all;
      const next = list.filter((b) => b.id !== id);
      if (next.length > 0) return { ...all, [session]: next };
      const { [session]: _, ...rest } = all;
      return rest;
    });
  const queueBusy = () => handoffBlocked(sessionId()) || busy() || settlingTurns().includes(sessionId() ?? "") || injecting().some((item) => item.session === sessionId());
  const [desdeDeTurno, setDesdeDeTurno] = createSignal<Record<string, number>>({});
  const liveThreads = new Set<string>();
  const liveThreadKey = (workspace: string, session: string) => `${workspace}/${session}`;
  // El turno que ya arrancó y todavía no tiene sesión en disco. El primer
  // mensaje de una tarea crea la sesión en Rust: entre que sale y vuelve el
  // id no hay a qué apuntar. Sin esto, esa ventana deja la caja libre y un
  // segundo Enter manda dos primeros turnos.
  const [arrancando, setArrancando] = createSignal(false);
  /** Si la tarea que se está mirando está contestando. */
  const busy = () => {
    const id = sessionId();
    return id ? vivas().includes(id) : arrancando();
  };
  const marcarViva = (id: string, desde?: number, startConfirmed = false, inputTurnId: string | null = null) =>
    batch(() => {
      const workspace = workspaceActivo();
      if (workspace) liveThreads.add(liveThreadKey(workspace, id));
      enviarFiltro();
      setVivas((v) => (v.includes(id) ? v : [...v, id]));
      setDesdeDeTurno((d) => (id in d || desde === undefined ? d : { ...d, [id]: desde }));
      threads.beginActivity(id, desdeDeTurno()[id] ?? null, startConfirmed, inputTurnId);
    });
  const marcarQuieta = (id: string, outcome: "done" | "failed" | "interrupted" = "done") =>
    batch(() => {
      const workspace = workspaceActivo();
      if (workspace) liveThreads.delete(liveThreadKey(workspace, id));
      enviarFiltro();
      threads.finishActivity(id, undefined, outcome);
      setVivas((v) => v.filter((x) => x !== id));
      setDesdeDeTurno((d) => {
        if (!(id in d)) return d;
        const { [id]: _, ...resto } = d;
        return resto;
      });
      dismissComposerBanner(id, "mode_unconfirmed");
      if (outcome === "interrupted") {
        setPermissions((ps) => ps.filter((p) => p.session !== id));
        setReintento((r) => (r?.session === id ? null : r));
        setEnFondo((ids) => ids.filter((x) => x !== id));
      }
    });
  /**
   * ¿Este evento es de la tarea que se está mirando? Solo filtra el
   * consumo y la ventana de contexto; el chat cae directo en el hilo de
   * su sesión. Un `sessionId() &&` delante aceptaría TODO: «sin tarea» y
   * «tarea recién arrancada» son indistinguibles.
   */
  const esDeLaAbierta = (session: string) => session === sessionId();

  /**
   * ¿Este evento es del workspace que se está mirando? Segundo cinturón,
   * no reemplazo de `esDeLaAbierta`: workspace puede cambiar con una tarea
   * contestando, y solo evitaba pintarse aquí por suerte —ids de sesión
   * aleatorios sin colisión, no una comprobación real.
   */

  /**
   * Solo descarta cuando sabe contra qué comparar, y en esa dirección tiene
   * que fallar: equivocarse hacia «pasa» cuesta lo que el filtro por
   * sesión ya cubría; hacia «descarta» deja corriendo un turno mudo, sin
   * nada que lo explique.
   */

  /**
   * Rust deja el campo fuera cuando el evento no viene de un turno de
   * fondo, y ahí no hay nada que descartar (`chat::emitir_chat`). La
   * cadena vacía cuenta igual —consumo escrito antes de los workspaces—:
   * esconder un gasto real por no saber de quién es sería peor.
   */
  const esDelWorkspaceAbierto = (ws?: string) => {
    const abierto = workspaceActivo();
    return !ws || !abierto || ws === abierto;
  };
  // El `!` que ocupa cada tarea mientras corre, pintado con sus `shell_*`.
  const [terminales, setTerminales] = createSignal<Record<string, ComandoEnVivo>>({});
  const [carpetasDeTerminal, setCarpetasDeTerminal] = createSignal<Record<string, string>>({});
  // Con qué se escribió cada `!` que lanzó esta ventana: es con lo que el agente
  // contesta a su salida. Otra ventana no pide esa respuesta.
  const lanzados = new Map<string, TerminalLanzada>();
  // Por el id de ejecución que esta ventana propuso: es lo que trae el
  // `shell_started` de la tarea que su `!` acaba de abrir.
  const nacenConComando = new Map<string, ComandoQueNace>();
  const detenidos = new Set<string>();
  const comandosDeLaCola = new Map<string, string>();
  const [permissions, setPermissions] = createSignal<PermissionRequest[]>([]);
  const [respondiendoPermiso, setRespondiendoPermiso] = createSignal(false);
  const [permissionError, setPermissionError] = createSignal<string | null>(null);
  // De cuánta ventana de contexto va la conversación, aparte del total: no
  // es un acumulado. Cada turno reenvía la conversación entera, y el
  // último reporte ya es el total —sumarlos daría una ventana imposible.

  // Se llama `ventana` y no `contexto`: en este archivo «contexto» ya es
  // el material que la tarea lee.
  const [ventana, setVentana] = createSignal<Ventana>(null);

  const { engineCanDispatch, mayDispatch, resumeQueue, stopTurn, turnClosed, turnStarted } = createEngineQueue({ invoke: callEngine, machines, machineOf, nativeWindow: () => capabilities().nativeWindow, notStoppableYet: (id) => threads.appendLive(id, [{ role: "system", text: t("shell.turn.not_stoppable_yet"), meta: "aviso" }]) });
  const taskQueues = createTaskQueues({
    scope: () => ({ workspace: workspaceActivo(), generation: workspaceContext.generation(), session: sessionId(), project: project() }),
    route: (scope) => opcionesDeLaTarea(scope.session, scope.workspace),
    readQueue: (scope, live, route = opcionesDeLaTarea(scope.session, scope.workspace)) => { const { headers } = route; return callEngine<Encolado[]>("load_queue", { project: scope.project, session: scope.session }, { headers: live ? { ...headers, "x-danil-live": live === true ? "1" : live } : headers }); },
    // Siempre: un motor que no lo conoce ignora el argumento, y el que sí no toma esta ventana por una vieja.
    writeQueue: (scope, queued, route = opcionesDeLaTarea(scope.session, scope.workspace), known) => callEngine("save_queue", { project: scope.project, session: scope.session, queued, engineDispatch: true, known }, route),
    onSaveFailure: () => { setError?.(t("shell.queue.save_failed")); },
    asleep: (scope) => { const machine = machineOf(scope.session)?.headers["x-danil-machine"]; return !!machine && machines().find((row) => row.id === machine)?.on === false; },
    unborn: () => activeView.provisionalId(),
  });
  onCleanup(taskQueues.dispose);
  const conversationScope = (id: string, projectId = id === sessionId() ? project() : taskQueues.saved(id)?.project ?? activeView.taskProject(id) ?? tareaDelRiel(id)?.folder ?? project()): ConversationScope => ({
    workspace: workspaceActivo(), generation: workspaceContext.generation(), project: projectId, session: id,
    route: opcionesDeLaTarea(id, workspaceActivo()),
  });
  const shellStops = new WeakSet<ConversationScope>();
  const [reconcilingStops, setReconcilingStops] = createSignal<string[]>([]);
  let stopVerifySeq = 0;
  const stopVerifyMarks = new Map<string, number>();
  const clearStopVerify = (id: string) => {
    stopVerifyMarks.delete(id);
    setReconcilingStops((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : ids));
  };
  const handoffCore = createConversationHandoff({
    current: () => ({ workspace: workspaceActivo(), generation: workspaceContext.generation() }),
    runtime: { active: (scope) => vivas().includes(scope.session), dispatches: (scope) => engineCanDispatch(scope.session), stop: async (scope) => {
      const id = scope.session, shell = Boolean(terminales()[id] || lanzados.has(id));
      const current = () => scope.workspace === workspaceActivo() && scope.generation === workspaceContext.generation();
      if (shell) { detenidos.add(id); shellStops.add(scope); }
      try {
        const stopped = shell ? await callEngine<boolean>("stop_shell_command", { session: id }, scope.route) : await stopTurn(scope);
        if (current()) {
          if (shell && stopped === false) detenidos.delete(id);
          if (!shell && stopped !== false) setPermissions(ps => ps.filter(p => p.session !== id));
        }
        return stopped;
      } catch (error) {
        if (current()) {
          if (shell) detenidos.delete(id);
          setError?.(t("shell.turn.stop_failed"));
        }
        throw error;
      }
    }, onStopSettled: (scope, outcome) => {
      if (shellStops.has(scope)) return;
      if (scope.workspace !== workspaceActivo() || scope.generation !== workspaceContext.generation()) return;
      if (outcome === "failed" || outcome === "declined") {
        stopVerifyMarks.set(scope.session, ++stopVerifySeq);
        setReconcilingStops((ids) => (ids.includes(scope.session) ? ids : [...ids, scope.session]));
      }
      void reconcileActiveTurns();
    } },
    queue: { message: (scope, id: string) => (scope.session === sessionId() ? taskQueues.items() : taskQueues.saved(scope.session)?.items ?? []).find((item) => item.id === id),
      select: (scope, id: string) => { if (scope.session !== sessionId() || !taskQueues.items().some(item => item.id === id)) return false; taskQueues.prioritize(id); return true; },
      release: (scope) => mandarElegido(scope.session), failed: () => {} },
  });
  const handoff = {
    ...handoffCore,
    observe: (fact: Parameters<typeof handoffCore.observe>[0]) => {
      if (fact.kind === "terminal" && fact.scope.workspace === workspaceActivo() && fact.scope.generation === workspaceContext.generation()) {
        clearStopVerify(fact.scope.session);
      }
      handoffCore.observe(fact);
    },
    presenceSnapshot: () => stopVerifySeq,
    hasPendingStopVerification: () => reconcilingStops().length > 0,
    stopsToVerify: () => reconcilingStops(),
    /** `known`: las tareas cuya máquina contestó; el Detener de las demás sigue sin comprobarse. */
    presenceApplied: (snapshot: number, known: (id: string) => boolean = () => true) => {
      const remaining: string[] = [];
      for (const [id, mark] of [...stopVerifyMarks]) {
        if (mark <= snapshot && known(id)) stopVerifyMarks.delete(id);
        else remaining.push(id);
      }
      setReconcilingStops((ids) => (ids.length === remaining.length && ids.every((id, i) => id === remaining[i]) ? ids : remaining));
    },
    blocked: (scope: ConversationScope) =>
      handoffCore.blocked(scope) ||
      (scope.workspace === workspaceActivo() && scope.generation === workspaceContext.generation() && reconcilingStops().includes(scope.session)),
    reset: () => { stopVerifyMarks.clear(); setReconcilingStops([]); handoffCore.reset(); },
    dispose: () => { stopVerifyMarks.clear(); setReconcilingStops([]); handoffCore.dispose(); },
  };
  onCleanup(handoff.dispose);
  const handoffAt = (id: string | null, projectId?: string) => id ? handoff.view(conversationScope(id, projectId)) : null;
  const handoffBlocked = (id: string | null) => !!id && handoff.blocked(conversationScope(id));
  const stopping = () => handoffAt(sessionId())?.stopping ?? false;

  const cola = taskQueues.items;
  const colaDe = taskQueues.owner;
  const editando = taskQueues.editing;
  // `load_queue` marca `held` lo que el motor retiene: no sale hasta «Enviar».
  const retenidaPorElMotor = () => cola().some((item) => item.held);
  // Con su aviso `queue` y con `done`, tenga o no el rasgo: lo que el motor ya mandó no se queda en la mano.
  const releerCola = (id: string) => { if (id === sessionId()) void taskQueues.openSession(id, project(), undefined, true).catch(() => {}); };

  // El CLI está reintentando contra su proveedor, en esta sesión: los eventos
  // de otra tarea siguen llegando a esta ventana, y sin la sesión un turno de
  // fondo que reintenta encendería el rótulo del que se está mirando. `null`
  // es lo normal: solo Claude anuncia sus reintentos, y solo mientras duran.
  const [reintento, setReintento] = createSignal<{
    session: string;
    intento: number;
    total: number;
    clase: string;
  } | null>(null);
  // Tareas cuyo agente ya contestó y solo espera a una hija en segundo plano: el
  // turno sigue abierto, pero un mensaje entra ya en vez de esperar al cierre.
  const [enFondo, setEnFondo] = createSignal<string[]>([]);
  // Editar pausa la cola: si el turno cierra a mitad de la edición, no se manda
  // el texto a medias.

  const { alMargen, cerrarAlMargen, mentionSources, pasarAlHilo, placeCandidates, preguntarAlMargen, recipientCandidates, refreshTaskCandidates, rosterDelProyecto, setMentionSources, taskCandidates } = createThreadMentions({
    deLaTarea,
    input,
    project,
    projectList,
    sesiones,
    sessionId,
    setInput,
    watchHandlerStatuses,
    watchProfiles,
    workspaceActivo,
  });

  const [folder, setFolder] = createSignal<string | null>(null);
  return { addComposerBanner, advanceTurn, alMargen, almacenDePreguntas, arrancando, busy, carpetasDeTerminal, cerrarAlMargen, cola, colaDe, comandosDeLaCola, composerBanners, conversationScope, desdeDeTurno, detenidos, dismissComposerBanner, editando, enFondo, engineCanDispatch, esDeLaAbierta, esDelWorkspaceAbierto, esperaMaquinaEn, finishedTurns, folder, handoff, handoffAt, injecting, lanzados, liveThreadKey, liveThreads, marcarQuieta, marcarViva, mayDispatch, mentionSources, nacenConComando, pasarAlHilo, pendingStarts, permissionError, permissions, placeCandidates, preguntarAlMargen, queueBusy, recipientCandidates, refreshTaskCandidates, reintento, releerCola, respondiendoPermiso, resumeQueue, retenidaPorElMotor, rosterDelProyecto, setArrancando, setCarpetasDeTerminal, setDesdeDeTurno, setEnFondo, setFolder, setInjecting, setMentionSources, setPermissionError, setPermissions, setPreguntasAMedias, setReintento, setRespondiendoPermiso, setSettlingTurns, setSinSteer, setSteerUnconfirmed, setTerminales, setVentana, setVivas, settlingTurns, sinSteer, soltarPreguntas, steerUnconfirmed, stopping, taskCandidates, taskQueues, terminales, turnClosed, turnRevisions, turnStarted, ventana, vivas };
}
