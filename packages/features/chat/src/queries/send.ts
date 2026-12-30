import { t } from "../../../../ui/src/lib/i18n";
import { acceptedStart } from "./resync-policy.ts";
import { type Agent, type Source } from "../../../../ui/src/lib/model.ts";
import { type CatalogosDeModelos } from "../../../../ui/src/lib/models.ts";
import { esProvisional, tituloProvisional } from "../../../../ui/src/lib/taskDraft";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { capabilities } from "../../../../host/src/platform";
import { prosaDe } from "../../../../ui/src/Failure";
import { classifyMachineFailure } from "../../../../ui/src/lib/machine-status-core.ts";
import { type Encolado } from "../components/MessageQueue";
import { resend, resendKey, sobreDeEnvio } from "../../../../ui/src/lib/queue.ts";
import { errorKey } from "../model/offline-copy";
import { type Respuesta, type RespuestaEnviada } from "../components/Questions";
import { handoverInForce } from "../model/handover";
import { type HandoverState } from "../model/handover.ts";
import { type Author } from "../model/messageTypes.ts";
import { type Signatures } from "../model/transcript";
import { type Session } from "../model/transcript.ts";
import { type Msg } from "../screens/Chat";
import { OPENCODE, canonicalAgentId, isFreeRouterModel } from "../../../../ui/src/lib/tasks/index.ts";
import { batch, type Accessor, type Setter } from "solid-js";
import type { CarriedBase, DraftsPort, MachineWait, MachinesPort, SessionRow, WorkspaceContextPort, createThreadsStore } from "./types.ts";
import type { ActiveViewStore } from "../../../../ui/src/lib/activeView.ts";
import type { createAttachmentsMount } from "./attachments-mount.ts";
import type { createAttachments } from "./attachments.ts";
import type { createHandover } from "./handover.ts";
import type { createResync } from "./resync.ts";
import type { createSendGates } from "./send-gates.ts";
import type { createThreadStream } from "./thread-stream.ts";
import { handleSendFailure, readPendingRequests } from "./send-failure.ts";
import { currentSendOrgContext, isSameSendContext } from "./send-scope.ts";
import { sendWithFreeRouterRetry } from "./free-router-send.ts";
import { passLate, type PassStatus } from "../../../../session/src/free-router-wait.ts";
import { sendMessageWithWorkspaceProject, type EnsureWorkspaceProjectFn } from "./send-workspace-project.ts";
import { holdReload } from "../../../../ui/src/lib/new-version.ts";

/** Lo que corta un envío cuya copia se detuvo: el fallo y su arreglo quedan en el encabezado. */
const CARRY_STOPPED = Symbol("carry-stopped");
/** La máquina no se alcanza, o lo escrito antes sigue en la salida: este mensaje espera ahí, sin adelantarlo. */
const OUTBOX_AHEAD = Symbol("outbox-ahead");

/** Lo que el bloque usaba del cuerpo de App. */
export type SendDeps = {
  activeView: ActiveViewStore;
  adoptarNacida: ReturnType<typeof createHandover>["adoptarNacida"];
  advanceTurn: ReturnType<typeof createThreadStream>["advanceTurn"];
  agents: Accessor<Agent[]>;
  apagadas: Accessor<Readonly<Record<string, string>>>;
  attachmentsFor: ReturnType<typeof createAttachments>["attachmentsFor"];
  carryModule: ReturnType<typeof createSendGates>["carryModule"];
  catalogos: Accessor<CatalogosDeModelos>;
  claveAbierta: () => string;
  conversationScope: ReturnType<typeof createThreadStream>["conversationScope"];
  deLaTarea: (id: string | null | undefined) => { headers: { "x-danil-machine": string; }; } | undefined;
  draftBases: Accessor<Record<string, string>>;
  draftOptions: () => { headers: { "x-danil-machine": string; }; } | undefined;
  drafts: DraftsPort;
  requestFreeRouterPass?: (targetMachine?: string, owned?: () => void) => Promise<PassStatus>;
  ensureWorkspaceProjectOnMachine?: EnsureWorkspaceProjectFn;
  excludedSourceIds: Accessor<string[]>;
  filaDe: (id: string) => SessionRow | undefined;
  finishedTurns: ReturnType<typeof createThreadStream>["finishedTurns"];
  firmas: Record<string, Author | null>;
  grupos: Accessor<string[]>;
  hablandoCon: Accessor<{ project: string; name: string; } | null>;
  handoff: ReturnType<typeof createThreadStream>["handoff"];
  leerTarea: (project: string, id: string, before?: number | null | undefined) => Promise<Session>;
  lifecycleRevision: number;
  loadResult: (id: string, session: Session, clear: boolean, generation: number) => void;
  machines: MachinesPort;
  machineWaits: Accessor<Readonly<Record<string, MachineWait>>>;
  marcarQuieta: ReturnType<typeof createThreadStream>["marcarQuieta"];
  marcarViva: ReturnType<typeof createThreadStream>["marcarViva"];
  vivas: ReturnType<typeof createThreadStream>["vivas"];
  modelosEnVivo: Record<string, string | null>;
  onProjectSessionCreated?: (projectId: string, sessionId: string, folderId: string) => void;
  opcionesDeLaTarea: (id: string | null | undefined, workspace: string | null | undefined) => { headers: { [k: string]: string; }; };
  pendingStarts: ReturnType<typeof createThreadStream>["pendingStarts"];
  pintarNaciendo: ReturnType<typeof createHandover>["pintarNaciendo"];
  project: Accessor<string>;
  reconcileActiveTurns: ReturnType<typeof createResync>["reconcileActiveTurns"];
  refetchMachines: () => Promise<void | never[]>;
  refreshSessions: (proyectos: string[]) => Promise<void>;
  /** Con VM apagada y sin superficies cacheadas en tarea nueva: despierta primero, valida cuentas y devuelve el proveedor real. */
  resolveProviderOnWake?: (targetMachine: string | undefined, preparing?: () => void) => Promise<
    | { provider: string; model: string | null; effort: string | null }
    | { noAccount: true }
    | { passLate: true }
    | null
  >;
  retirarNaciendo: (id: string) => { project: string; row: SessionRow; }[];
  sessionId: Accessor<string | null>;
  setArrancando: ReturnType<typeof createThreadStream>["setArrancando"];
  setError: Setter<string | null>;
  settleTurn: ReturnType<typeof createAttachmentsMount>["settleTurn"];
  sourceIds: Accessor<string[]>;
  taskQueues: ReturnType<typeof createThreadStream>["taskQueues"];
  taskSources: Accessor<Source[] | null>;
  threads: ReturnType<typeof createThreadsStore>;
  traspasos: Accessor<Readonly<Record<string, HandoverState>>>;
  workspaceActivo: Accessor<string | null>;
  workspaceContext: WorkspaceContextPort;
};

/** Movido tal cual de packages/shell/src/app/App.tsx (líneas 4892–5203, tarea 2.5). Lo que usaba del cuerpo de App llega por `deps`. */
export function createSend(deps: SendDeps) {
  const { activeView, adoptarNacida, advanceTurn, agents, apagadas, attachmentsFor, catalogos, claveAbierta, conversationScope, deLaTarea, draftBases, draftOptions, drafts, ensureWorkspaceProjectOnMachine, excludedSourceIds, filaDe, finishedTurns, firmas, grupos, hablandoCon, handoff, leerTarea, loadResult, machineWaits, machines, marcarQuieta, marcarViva, modelosEnVivo, onProjectSessionCreated, opcionesDeLaTarea, pendingStarts, pintarNaciendo, project, reconcileActiveTurns, refetchMachines, refreshSessions, resolveProviderOnWake, retirarNaciendo, sessionId, setArrancando, setError, settleTurn, sourceIds, taskQueues, taskSources, threads, traspasos, workspaceActivo, workspaceContext, vivas } = deps;
  const carryModule: SendDeps["carryModule"] = (...a: Parameters<SendDeps["carryModule"]>) => deps.carryModule(...a);
  /**
   * Lanza un turno. Devuelve si llegó a arrancar: con `false`, quien
   * vació la caja le devuelve los adjuntos. Toma con qué correr del
   * mensaje, no de los selectores: mover el selector con la cola llena
   * no reescribe lo que esos mensajes van a hacer.
   */
  /** Mientras sale, lo escrito vive en el globo y no en la caja: la página no se recarga sola. */
  async function enviar(...args: Parameters<typeof enviarTurno>): Promise<boolean> {
    const soltar = holdReload();
    try {
      return await enviarTurno(...args);
    } finally {
      soltar();
    }
  }

  async function enviarTurno(
    m: Omit<Encolado, "id">,
    /**
     * Lo que se contesta, en sus dos formas: `manda` son referencias que Rust
     * resuelve contra la transcripción, y `pinta` es lo mismo ya legible para
     * no dejar la pantalla en blanco mientras vuelve.
     */
    respuestas?: { manda: RespuestaEnviada[]; pinta: Respuesta[] },
    destination?: { project: string; session: string },
    /** La copia del trabajo a la otra máquina, antes de crear la tarea allá. */
    llevar?: (claveBorrador: string) => Promise<CarriedBase | null>,
    /** El `clientMessageId` de lo que sale de la cola; uno nuevo en un envío directo. */
    deLaCola?: string,
    /** Un aviso a la tarea: si está ocupada espera en la salida en vez de fallar. */
    waitsTurn?: boolean,
    /** «Enviar de nuevo»: el elemento de la cola que quizá ya salió. */
    again?: Encolado,
  ): Promise<boolean> {
    if (!destination && sourceIds().some((id) => !taskSources()?.some((source) => source.id === id))) {
      setError(t("projects.context.task_unavailable"));
      return false;
    }
    // Antes de cualquier `await`: es lo que impide que el despacho de
    // la cola saque dos mensajes en el mismo respiro.
    // Se marca la sesión si ya existe, y si no, la ventana sin id: un
    // turno que reanuda tiene su id desde el principio; el primero de
    // una tarea nueva lo recibe al volver de Rust, más abajo.
    const generation = workspaceContext.generation();
    const initialWorkspace = workspaceActivo();
    const initialContext = currentSendOrgContext();
    const abierta = destination?.session ?? sessionId();
    // Una tarea de una máquina que no contesta ni se enciende sola: lo escrito espera en la salida.
    const retenida = !!abierta && !esProvisional(abierta) && capabilities().taskWritable?.(abierta) === false;
    if (retenida && (respuestas || destination || llevar || m.attachments.length > 0 || !deLaTarea(abierta))) return false;
    // La identidad del envío: un reintento la repite y el motor no lo manda dos veces.
    const clientMessageId = again ? resendKey(again, 1) : deLaCola ?? crypto.randomUUID();
    const creationOptions = abierta ? undefined : draftOptions();
    if (abierta) advanceTurn(abierta);
    else deps.lifecycleRevision++;
    const start = Symbol();
    if (abierta) pendingStarts.set(abierta, start);
    if (abierta) finishedTurns.delete(abierta);
    const proyecto = destination?.project ?? project();
    const agenteDelBorrador = abierta ? null : hablandoCon()?.name ?? null;
    const activeWorkspaceProjectId = abierta ? null : activeView.workspaceProjectId();
    // De qué hilo y de qué borrador es este turno, capturado aquí: el
    // primero de una tarea nueva cambia la sesión abierta a mitad de
    // camino, y hay que soltar la clave con la que se mandó.
    const clave = abierta ?? "";
    const claveBorrador = destination?.session ?? claveAbierta();
    const selectedBase = draftBases()[claveBorrador] ?? null;
    const pendientes = destination ? drafts.peek(claveBorrador)?.sourceIds ?? [] : sourceIds();
    const excluidas = destination ? drafts.peek(claveBorrador)?.excludedSourceIds ?? [] : excludedSourceIds();
    const marcarArranque = () => {
      if (abierta) {
        marcarViva(abierta, Date.now());
      } else {
        threads.beginActivity("", Date.now());
        setArrancando(true);
      }
    };
    // Con respuestas hay `await` antes del globo: marcar el turno antes impide
    // que el despacho de la cola saque dos mensajes en el mismo respiro.
    if (respuestas) marcarArranque();
    // Con qué se firma este turno. Se pregunta por el agente de ESTE mensaje y
    // no por el del selector: la cola guarda con qué se escribió cada uno, y
    // moverlo a mitad de un turno no puede reescribir hacia atrás quién
    // contestó los que ya estaban esperando.
    const signatureReady = m.provider
      ? callEngine<Signatures>("turn_authors", {
          provider: m.provider,
        }).catch(() => null)
      : Promise.resolve(null);
    const firmaDelTurno = respuestas ? await signatureReady : null;
    firmas[abierta ?? ""] = firmaDelTurno?.agent ?? null;
    modelosEnVivo[abierta ?? ""] = m.model || null;
    // El material que entra con este mensaje se dice en el hilo y
    // ahora, no al reabrir la tarea. Solo en una conversación
    // empezada: en el primer turno el preámbulo enumera el material
    // entero.
    const entrando: Msg[] =
      abierta && pendientes.length > 0
        ? [
            {
              role: "system",
              text: "",
              contexto: { entraron: pendientes },
            },
          ]
        : [];
    // El globo puede existir mientras se manda; su procedencia no. Afirmar aquí
    // que una persona contestó fabricaría ese dato si Rust rechazara la
    // relación. Se conserva la misma referencia para completarlo solo después
    // de que `send_message` haya validado y persistido la respuesta.
    const turnoPropio: Msg = {
      role: "user",
      text: m.text,
      task_mentions: m.task_mentions,
      // La línea de dirección se pinta con el globo y no al recargar: quien
      // manda tiene que ver a quién se le entregó en el momento de mandarlo.
      recipients: m.recipients?.length ? m.recipients : undefined,
      author: firmaDelTurno?.person ?? null,
      // Las rutas absolutas preparadas al adjuntar también sirven al releer del disco.
      attachments: m.attachments.length ? m.attachments : undefined,
      // Sin turno todavía: al releer, el del disco con este texto después de `tras` es él.
      inyectado: { tras: [...(threads.rows()[clave]?.base ?? [])].reverse().find((row) => row.turno)?.turno ?? null },
    };
    // Mandar a una tarea de una máquina apagada la enciende: el proxy espera a que
    // conteste y entrega una sola vez.
    const dormida = abierta ? apagadas()[abierta] ?? null : null;
    // Y crear en la elegida en «Ejecutar en» si está apagada: el aviso cuelga de la pestaña que nace.
    const destino = creationOptions?.headers["x-danil-machine"] ?? null;
    const naceDormida = destino && machines().find((x) => x.id === destino)?.on === false ? destino : null;
    // Arranque, globo optimista y pestaña provisional en un único lote: la nueva
    // pestaña ya nace con su primer mensaje y sin montar el selector de carpetas.
    let provisional: string | null = null;
    batch(() => {
      threads.appendOptimistic(clave, [...entrando, turnoPropio]);
      if (!respuestas) marcarArranque();
      // La tarea se pinta antes de que Rust la cree. Lo que la retrasaba no era
      // su nombre —`mentions::titulo_desde` lo saca del encargo antes de lanzar
      // nada— sino el evento `started`, que `chat::acp` emite cuando el proceso
      // del agente ya contestó al saludo.
      if (!abierta) provisional = pintarNaciendo(proyecto, tituloProvisional(m.text), m, agenteDelBorrador);
    });
    let enviado = false;
    // Lo que se iba a mandar, tal cual: si la máquina no contesta, sale después con esto mismo.
    let intento: { args: Record<string, unknown>; machine: string } | null = null;
    let movedAttachments: string[] | null = null;
    try {
      const llevado = llevar ? await llevar(claveBorrador) : null;
      if (llevar && !llevado) throw CARRY_STOPPED;
      // La respuesta de una persona no existe en la interfaz hasta que Rust la
      // validó y la escribió: primero persistir, y solo entonces pintarla.
      const opciones = abierta ? deLaTarea(abierta) : llevado ? { headers: { "x-danil-machine": llevado.target } } : creationOptions;
      let resolvedProvider = m.provider;
      let resolvedModel = m.model;
      let resolvedEffort = m.effort;
      const targetMachineId = opciones?.headers?.["x-danil-machine"];
      const targetMachine = targetMachineId
        ? machines().find((row) => row.id === targetMachineId)
        : machines().find((row) => row.local || row.active) ?? machines()[0];
      if (!abierta && !m.text.trimStart().startsWith("!") && resolveProviderOnWake) {
        const wakeTarget = targetMachineId ?? targetMachine?.id;
        const waitingId = provisional ?? claveBorrador;
        const showWake = Boolean(wakeTarget && targetMachine && !targetMachine.local && !targetMachine.on);
        let wait: MachineWait | null = showWake && wakeTarget ? { machine: wakeTarget, phase: "waking" } : null;
        if (wait) threads.markMachineWait(waitingId, wait);
        const preparing = () => { wait = { machine: wakeTarget ?? "", phase: "router" }; threads.markMachineWait(waitingId, wait); };
        let resolved: Awaited<ReturnType<NonNullable<SendDeps["resolveProviderOnWake"]>>>;
        try {
          resolved = await resolveProviderOnWake(wakeTarget, preparing);
        } finally {
          if (wait && machineWaits()[waitingId] === wait) threads.markMachineWait(waitingId, null);
        }
        if (resolved && "noAccount" in resolved) {
          throw new Error(t("chat.account.connect_required"));
        }
        if (resolved && "passLate" in resolved) throw passLate();
        if (resolved) {
          resolvedProvider = resolved.provider;
          resolvedModel = resolved.model;
          resolvedEffort = resolved.effort;
          modelosEnVivo[abierta ?? ""] = resolvedModel || null;
        }
      }
      const attachments = await attachmentsFor(m.attachments, opciones, proyecto);
      movedAttachments = attachments;
      if (canonicalAgentId(resolvedProvider) === OPENCODE && !isFreeRouterModel(resolvedModel)) {
        const catalog = catalogos()[resolvedProvider];
        const selected = catalog?.models.find((model) => model.id === resolvedModel);
        if (catalog && (!selected || selected.gratis === true)) throw new Error(t("surfaces.free_off"));
      }
      const supportsWorkspaceProjects = targetMachine?.features?.includes("workspace_projects_v1") === true;
      const sendArgs = {
        provider: resolvedProvider, project: proyecto, session: abierta, prompt: m.text,
        ...sobreDeEnvio(m),
        model: resolvedModel, effort: resolvedEffort, permissionMode: m.permission_mode, attachments,
        sources: pendientes, excludedSources: excluidas, respuestas: respuestas?.manda ?? null,
        baseRef: abierta ? null : (llevado?.baseRef ?? selectedBase),
        ...(llevado?.unwrapSnapshot ? { unwrapSnapshot: true } : {}),
        agent: agenteDelBorrador, taskFromAgent: !!agenteDelBorrador,
        space: null, clientMessageId,
      };
      const requestPass = deps.requestFreeRouterPass;
      const routerWait: MachineWait = { machine: targetMachineId ?? targetMachine?.id ?? "", phase: "router" };
      const preparingRouter = (waiting: boolean) => {
        const id = abierta ?? provisional ?? claveBorrador;
        if (waiting) threads.markMachineWait(id, routerWait);
        else if (machineWaits()[id] === routerWait) threads.markMachineWait(id, null);
      };
      const mandarCon = (args: typeof sendArgs) => sendMessageWithWorkspaceProject({
        args,
        options: opciones,
        workspaceProjectId: activeWorkspaceProjectId,
        supportsWorkspaceProjects,
        ensureWorkspaceProject: ensureWorkspaceProjectOnMachine,
        invoke: <T>(cmd: string, args?: Parameters<typeof callEngine>[1], opts?: Parameters<typeof callEngine>[2]) =>
          sendWithFreeRouterRetry(resolvedModel, requestPass && ((owned) => requestPass(targetMachineId, owned)), () => callEngine<T>(cmd, args, opts), preparingRouter),
      });
      const mandarTurno = async () => again && abierta ? (await resend(again, errorKey, (key) => mandarCon({ ...sendArgs, clientMessageId: key }))) ?? abierta : mandarCon(sendArgs);
      // El consentimiento del traspaso va justo antes del turno: el motor lo
      // consume en `send_message` y deja de valer para el siguiente.
      const pendiente = abierta ? drafts.peek(claveBorrador)?.provider ?? null : null;
      const actual = abierta ? (traspasos()[abierta]?.provider ?? filaDe(abierta)?.provider ?? null) : null;
      const vigente = handoverInForce(pendiente, actual);
      // Otro cliente cambió el CLI: el gesto confirmado ya no parte del que la
      // sesión tiene. Se suelta en vez de traspasar desde otro.
      if (pendiente && !vigente) {
        drafts.handover(null, claveBorrador);
      }
      const { sendWithHandover } = await import("./handoverSend");
      const traspaso = await sendWithHandover({
        session: abierta,
        pending: vigente?.to ?? null,
        current: actual,
        provider: resolvedProvider,
        command: m.text.trimStart().startsWith("!"),
        setProvider: (provider) =>
          callEngine("set_session_provider", { project: proyecto, session: abierta ?? "", provider }, opcionesDeLaTarea(abierta, workspaceActivo())),
        send: () => {
          const target = opciones?.headers?.["x-danil-machine"] ?? dormida ?? naceDormida ?? undefined;
          intento = { args: sendArgs, machine: target ?? "local" };
          // Una respuesta la espera el turno en marcha: no va detrás de lo pendiente.
          if (retenida || (abierta && !respuestas && threads.outboxHas(abierta))) return Promise.reject(OUTBOX_AHEAD);
          const machine = target ? machines().find((row) => row.id === target) : undefined;
          const wakingTarget = dormida || naceDormida || (machine && !machine.local && !machine.on);
          const connectingTarget = !wakingTarget && machine && !machine.local && machine.on && machine.connection === "unknown";
          if (!target || (!wakingTarget && !connectingTarget)) return mandarTurno();
          const waitingId = abierta ?? provisional ?? claveBorrador;
          const wait = { machine: target, phase: wakingTarget ? "waking" : "connecting" } as const;
          threads.markMachineWait(waitingId, wait);
          return mandarTurno().finally(() => {
            if (machineWaits()[waitingId] === wait) threads.markMachineWait(waitingId, null);
          });
        },
      });
      enviado = true;
      const id = traspaso.answer;
      if (generation === workspaceContext.generation()) handoff.observe({ kind: "accepted", scope: conversationScope(id, proyecto) });
      threads.acknowledgeOptimistic(clave, [...entrando, turnoPropio]);
      // El gesto quedó consumido: se escribió el consentimiento o el mensaje ya
      // salió con el CLI que pedía. Un `!` no lo consume.
      if (traspaso.settled) {
        drafts.handover(null, claveBorrador);
      }
      if (provisional && naceDormida) {
        threads.markMachineWait(provisional, null);
        void refetchMachines();
      }
      if (abierta && dormida) {
        threads.markMachineWait(abierta, null);
        threads.markAwake(abierta);
        void refreshSessions(grupos());
        void leerTarea(proyecto, abierta)
          .then((s) => loadResult(abierta, s, false, generation))
          .catch(() => {});
      }
      if (!isSameSendContext(generation, workspaceContext.generation(), initialWorkspace, initialContext)) return true;
      if (respuestas) {
        threads.reviseOptimistic(clave, turnoPropio, { respuestas: respuestas.pinta });
      }
      // El turno ya tiene a qué colgarse: deja de ser «la ventana sin id».
      firmas[id] = firmas[id] ?? firmas[""] ?? null;
      modelosEnVivo[id] = modelosEnVivo[id] ?? modelosEnVivo[""] ?? null;
      // Adopción, estado vivo y sesión abierta en un solo lote: no parpadea `busy`
      // ni vuelve a quedar vacío el hilo al mudar de la pestaña provisional al id real.
      batch(() => {
        // Antes de adoptarla: su encabezado lee de dónde vino al pintarse.
        if (llevado) carryModule()?.adoptOrigin(claveBorrador, id);
        if (!abierta) adoptarNacida(id, { provisional, proyecto, titulo: tituloProvisional(m.text), claveBorrador });
        if (!abierta && activeWorkspaceProjectId) onProjectSessionCreated?.(activeWorkspaceProjectId, id, proyecto);
        if (!finishedTurns.has(id)) {
          // Protege el turno recién aceptado hasta que `started` o `list_active_turns`
          // lo confirme; sin esto, `reconcileActiveTurns()` al salir de `enviar` lo
          // asentaba antes de tiempo en máquinas lentas o remotas. Si ya se confirmó mientras volvía
          // la respuesta, no: nadie quitaría esa protección y la tarea quedaba «pensando» para siempre.
          const confirmado = abierta ? pendingStarts.get(abierta) !== start : vivas().includes(id);
          if (!confirmado) pendingStarts.set(id, acceptedStart());
          marcarViva(id);
        }
        if (!abierta) { threads.finishActivity(""); setArrancando(false); }
        // Las fuentes de este mensaje salen del borrador; las de otro
        // que siga esperando, no. Va por id: da igual qué se esté mirando.
        drafts.sentSources(id, pendientes);
        // Lo que cuelga de la vista, solo si la vista sigue donde
        // arrancó el turno: el primer mensaje crea la tarea en Rust
        // mientras se puede mirar otra, y ponerla delante aquí dejaba
        // `colaDe` nombrando la recién nacida con la cola de la que se
        // mira en la mano —lo escrito para aquélla se guardaba en la
        // carpeta de ésta. Lo de la tarea ya quedó hecho arriba, por id.
        if (
          abierta
            ? sessionId() === abierta
            : claveAbierta() === claveBorrador || (provisional !== null && activeView.sessionId() === id)
        ) {
          if (!abierta) {
            activeView.openTask(proyecto, id, workspaceActivo(), activeWorkspaceProjectId);
            // La cola escrita durante el primer turno es de la sesión que ese turno
            // acaba de crear.
            taskQueues.adopt(id);
          }
          // Ya viajaron: dejan de ser pendientes y pasan a ser el contexto de la
          // conversación, que se sigue viendo mientras esté abierta.
          if (pendientes.length > 0)
            drafts.acceptSources(pendientes);
        }
      });
      if (provisional) taskQueues.born(provisional, id, proyecto);
      void leerTarea(proyecto, id)
        .then((s) => loadResult(id, s, false, generation))
        // Apagada o encendiendo es un estado neutro que ya pinta la máquina, nunca un aviso rojo (`machineFailureView`).
        .catch((error) => { if (generation === workspaceContext.generation() && classifyMachineFailure(error)?.tone !== "neutral") setError(prosaDe(error)); });
      void signatureReady.then((signature) => {
        if (generation !== workspaceContext.generation()) return;
        firmas[id] = signature?.agent ?? null;
        if (!respuestas) {
          threads.reviseOptimistic(id, turnoPropio, { author: signature?.person ?? null });
        }
      });
      const finished = finishedTurns.get(id);
      if (finished !== undefined) void settleTurn(id, finished.ok, false, finished.statusClass);
      return true;
    } catch (e) {
      return handleSendFailure(
        { activeView, agents, conversationScope, handoff, marcarQuieta, retirarNaciendo, sessionId, setArrancando, taskQueues, threads, workspaceContext },
        { error: e, carryStopped: CARRY_STOPPED, outboxAhead: OUTBOX_AHEAD, intento, abierta, provisional, dormida, naceDormida, enviado, generation, initialWorkspace, initialContext, proyecto, clave, turnoPropio, entrando, m, movedAttachments, clientMessageId, respuestas: Boolean(respuestas), deLaCola, waitsTurn, destination },
      );
    } finally {
      if (!enviado && abierta && pendingStarts.get(abierta) === start) pendingStarts.delete(abierta);
      void reconcileActiveTurns();
    }
  }

  const pendientesDe = (session: string, workspace = workspaceActivo()) =>
    readPendingRequests(session, workspace, opcionesDeLaTarea);
  return { enviar, pendientesDe };
}
