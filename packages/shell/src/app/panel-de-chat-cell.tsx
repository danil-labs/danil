import { type createSendGates as T_createSendGates, type createShellCommand as T_createShellCommand, type createThreadStream as T_createThreadStream } from "../../../features/chat/src";
import { t } from "../../../ui/src/lib/i18n";
import { type MentionSources } from "../../../ui/src/lib/mentions.ts";
import { carpetaDeTrabajo } from "../../../ui/src/lib/model";
import { type Agent, type AgentModels, type AgentProfile, type HandlerDefinition, type ModoDePermiso, type Source } from "../../../ui/src/lib/model.ts";
import { type CatalogosDeModelos, type OpcionDeModelo } from "../../../ui/src/lib/models.ts";
import { type RecipientCandidate, type SenderTask } from "../../../ui/src/lib/recipients.ts";
import { comandosConAlMargen } from "../../../ui/src/lib/side-question";
import { type CliCommand, type Skill } from "../../../ui/src/lib/skills.ts";
import { esProvisional } from "../../../ui/src/lib/taskDraft";
import { taskSideLayout, taskSideUsesSplitWidth, type TaskFiles, type TaskSideLayout } from "../../../ui/src/lib/taskFiles.ts";
import { createInlineComposer, type InlineComposerDeps } from "./inline-composer.ts";
import { type PlaceCandidate, type TaskCandidate, type TaskMention, type TextEdit } from "../../../ui/src/lib/taskMentions.ts";
import { type Ventana } from "../../../ui/src/lib/usage.ts";
import { type OlderState } from "../../../engine-client/src/history.ts";
import { capabilities } from "../../../host/src/platform";
import { machineIdOf } from "../../../host/src/machine";
import { launchKindOfRow } from "../../../features/projects/src/model/delegatedRail";
import { Button } from "../../../ui/src/Button";
import { prosaDe } from "../../../ui/src/Failure";
import { type Preview } from "../../../ui/src/lib/preview.ts";
import { type Encolado } from "../../../ui/src/lib/queue.ts";
import { type RespuestaEnviada } from "../../../features/chat/src/components/Questions.tsx";
import { type ComandoEnVivo } from "../../../features/chat/src/components/ShellCard.tsx";
import { type AlMargen } from "../../../features/chat/src/components/SideQuestion.tsx";
import { type Lectura } from "../../../features/chat/src/model/threadWindow.ts";
import { openChatVisual, readChatVisual } from "../../../features/chat/src/queries/readVisual";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../session/src/workspace-context";
import type { WorkspaceProject } from "../../../platform-client/src/workspace-projects";
import { resolveActivePlatformContext } from "../shell/session-groups";
import { createDiskForChat } from "../shell/storage-notices";
import { windowAgentDisplayName } from "../shell/workspace-agents-catalog";
import { type createPanelDeChatParts as T_createPanelDeChatParts } from "./panel-de-chat-parts.tsx";
import { type createPanelDeChatState as T_createPanelDeChatState } from "./panel-de-chat-state.ts";
import { type createCloneFolder, type createCloneFolder as T_createCloneFolder, type createDeskStrip as T_createDeskStrip, type createSessionMutations, type createWorkspaceSession } from "../../../features/projects/src";
import { type default as AgentPageTasksScreen } from "../../../features/projects/src/screens/AgentPageTasks";
import { type default as RecentAgentChatsScreen } from "../../../features/projects/src/screens/RecentAgentChats";
import { type carryOrigin, machineName } from "../../../features/machines/src/queries/store";
import { OfflineCopyBanner, OutboxList } from "../../../features/chat/src/components/OfflineCopy.tsx";
import { type default as CarryProgressScreen, type CarryOriginLabel as CarryOriginLabelScreen } from "../../../features/machines/src/screens/CarryProgress";
import { type ConversationScope } from "../../../ui/src/lib/handoff.ts";
import { type Draft } from "../../../ui/src/lib/draft.ts";
import { type SessionRow } from "../../../ui/src/lib/session-row.ts";
import Chat, { type Msg } from "../../../features/chat/src/screens/Chat";
import { FileBytesSource } from "../../../ui/src/fileMachine";
import { chatFileBytes } from "./chat-file-bytes";
import { type PermissionRequest } from "../../../features/chat/src/screens/Chat.tsx";
import { type ThreadSearchTarget } from "../../../features/chat/src/screens/ThreadSearch.tsx";
import { DelegatedLaunch, PreviousAgentChat, TranscriptSource } from "./lazy-screens";
import ArrowLeft from "lucide-solid/icons/arrow-left";
import { createMemo, Show, Suspense, type Accessor, type JSX, type Resource, type Setter, type ComponentProps, type lazy } from "solid-js";
import { agentOrigin } from "../../../features/settings/src/agent-packages";


/** Lo que el bloque usaba del cuerpo de App. */
export type PanelDeChatCellDeps = { workspaceProjectFor: (sesion: string | null) => WorkspaceProject | null; grandesEn: (options: { headers: Record<string, string> } | undefined) => boolean; subirGrande: (...args: [...Parameters<NonNullable<ComponentProps<typeof Chat>["onSubirGrande"]>>, { context?: string | null; workspace?: string | null }]) => Promise<string>; CarryOriginLabel: ReturnType<typeof lazy<typeof CarryOriginLabelScreen>>; CarryProgress: ReturnType<typeof lazy<typeof CarryProgressScreen>>; createFreeRouterConsent: ComponentProps<typeof Chat>["createFreeRouterConsent"]; renderAvatar: ComponentProps<typeof Chat>["renderAvatar"]; renderPdf: ComponentProps<typeof Chat>["renderPdf"]; AgentPageTasks: typeof AgentPageTasksScreen; BaseBranchPicker: (props: { project: string; directory?: string | null; machine?: string | null; preference?: boolean; inlineLabel?: boolean; value?: string | null; disabled?: boolean; onChange?: (reference: string) => void; }) => JSX.Element; RecentAgentChats: (props: ComponentProps<typeof RecentAgentChatsScreen>) => JSX.Element; ResumeTask: (props: { project: string; id: string; onChanged: () => void; }) => JSX.Element; SelectorDeProyecto: (props: { branch?: JSX.Element; locked?: boolean; nueva?: boolean; projectMode?: boolean; }) => JSX.Element; TaskFilesRow: (props: { layout: TaskSideLayout; splitWidth: boolean; width: number; treeWidth: number; onWidth: (fraction: number) => void; onTreeWidth: (px: number) => void; location?: () => JSX.Element; chat: JSX.Element; }) => JSX.Element; abrirPorRel: (rel: string) => void; abrirSesion: (proyecto: string, id: string, propagateError?: boolean) => Promise<void>; abrirTraer: (proyecto: string | undefined, id: string) => Promise<void>; adjuntarFuente: (id: string) => Promise<void>; agent: Accessor<string>; agents: Accessor<Agent[]>; agregarArchivos: (paths: string[]) => Promise<void>; alMargen: Accessor<AlMargen | null>; anchoDeArchivos: Accessor<number>; anchoDeSubtarea: Accessor<number>; anchoDelArbol: Accessor<number>; archivos: () => string[]; archivosDeTarea: TaskFiles; arrancando: Accessor<boolean>; avisarDeLosArboles: (session: string) => void; borrador: () => Draft; bringHereLabel: () => string; busy: () => boolean; cambiarRama: (fuente: Source, rama: string) => Promise<void>; canBringHere: () => boolean; cancelarPregunta: (turno: string, target?: { project: string; session: string }) => Promise<void>; cargandoHilo: Accessor<string | null>; cargarAntiguos: (project: string, id: string) => Promise<(() => void) | null>; carpetasDeTerminal: Accessor<Record<string, string>>; carryModule: ReturnType<typeof T_createSendGates>["carryModule"]; carryOrigin: typeof carryOrigin; catalogos: Accessor<CatalogosDeModelos>; cerrarAlMargen: () => void; chooseEffort: (id: string) => void; claveAbierta: () => string; cliCommands: Accessor<CliCommand[]>; cola: Accessor<Encolado[]>; compacta: Accessor<boolean>; composer: ReturnType<typeof T_createDeskStrip>["composer"]; conAntiguos: Accessor<Readonly<Record<string, boolean>>>; conRecientes: Accessor<Readonly<Record<string, boolean>>>; contexto: Accessor<Source[]>; conversationScope: (id: string, projectId?: string) => ConversationScope; createdTasks: (rows: SessionRow[], agent: string, thread: string | null, folder?: string) => SessionRow[]; deleteTask: (project: string, id: string, members?: number) => void; desdeDeTurno: Accessor<Record<string, number>>; detener: () => Promise<void>; detenerYEnviar: (id: string) => Promise<void>; displayName: (name: string, profile?: AgentProfile) => string; documentosEn: (options: { headers: Record<string, string>; } | undefined) => boolean; draftBases: Accessor<Record<string, string>>; draftMachine: () => string | null; draftMachineOn: () => boolean | undefined; drafts: ReturnType<typeof T_createDeskStrip>["drafts"]; editarEncolado: (id: string, text: string, mentions?: TaskMention[]) => void; effort: Accessor<string>; elegirModelo: (opcion: OpcionDeModelo) => void; elegirModo: (id: string) => void; enFondo: Accessor<string[]>; enviarDeLaCola: (session: string, id: string, clientMessageId?: string) => Promise<void>; esRemota: (id: string) => boolean; esperaMaquinaEn: (sesion: string | null | undefined) => { phase: "waking" | "connecting"; name: string; wakes: boolean; } | null; esperando: ReturnType<typeof createCloneFolder>["esperando"]; estadoAntiguos: Accessor<Readonly<Record<string, OlderState>>>; estadoDePanelDeChat: ReturnType<typeof T_createPanelDeChatState>["estadoDePanelDeChat"]; etaparSesion: ReturnType<typeof createSessionMutations>["etaparSesion"]; filaDe: (id: string) => SessionRow | undefined; forkDesde: (turno: string, mode: "full" | "focused", encargado: string | null) => Promise<void>; guardarLectura: (session: string | null, lectura: Lectura | null) => void; handoff: ReturnType<typeof T_createThreadStream>["handoff"]; handoffAt: ReturnType<typeof T_createThreadStream>["handoffAt"]; inlineDeps: InlineComposerDeps; injecting: Accessor<{ session: string; id: string; }[]>; input: () => string; machineOf: (id: string | null | undefined) => { headers: { "x-danil-machine": string; }; } | undefined; mandar: (attachments: string[]) => Promise<boolean>; mandarCola: () => undefined; mandarTexto: (texto: string) => Promise<boolean>; materialPendiente: Accessor<Source[]>; materialTarget: () => string; mentionSources: Accessor<MentionSources | null>; miniaturaDeAdjunto: (rel: string) => Promise<string | null>; model: Accessor<string>; models: Accessor<AgentModels | null>; modo: Accessor<string>; modos: Accessor<ModoDePermiso[]>; moverSesion: (de: string, id: string, a: string) => Promise<void>; navigateMentionHistory: (redo: boolean) => boolean; opcionesDeAdjunto: () => { headers: { "x-danil-machine": string; }; } | undefined; pasarAlHilo: () => void; pegarImagen: (mime: string, datos: string, nombre?: string) => Promise<string>; perfilDePanelDeChat: ReturnType<typeof T_createPanelDeChatParts>["perfilDePanelDeChat"]; permissionError: Accessor<string | null>; permissions: Accessor<PermissionRequest[]>; placeCandidates: Accessor<PlaceCandidate[]>; porContestar: Accessor<readonly string[]>; previewDeAdjunto: (rel: string) => Promise<Preview | null>; project: ReturnType<typeof createWorkspaceSession>["project"]; projectList: ReturnType<typeof createWorkspaceSession>["projectList"]; quitarEncolado: (id: string) => void; quitarFuente: (id: string) => Promise<void>; razonDeLaCola: ReturnType<typeof T_createShellCommand>["razonDeLaCola"]; recipientCandidates: Accessor<RecipientCandidate[]>; refreshFolder: (p: string, id: string) => Promise<void>; refreshTaskCandidates: () => Promise<void>; reintentar: () => Promise<void>; reintento: Accessor<{ session: string; intento: number; total: number; clase: string; } | null>; renombrarSesion: (proyecto: string, id: string, title: string) => Promise<boolean>; responder: (turno: string, manda: RespuestaEnviada[], target?: { project: string; session: string; msgs: Msg[] }) => Promise<boolean>; responderPermiso: (p: PermissionRequest, allow: boolean) => Promise<void>; respondiendoPermiso: Accessor<boolean>; rosterDelProyecto: Resource<HandlerDefinition[]>; saveDraftConfiguration: (mode?: string, clave?: string) => void; senderTaskId: (machine: string, task: string) => string; sesionesConEstado: ReturnType<typeof T_createCloneFolder>["sesionesConEstado"]; sessionId: ReturnType<typeof createWorkspaceSession>["sessionId"]; setAnchoDeArchivos: (valor: number) => void; setAnchoDeSubtarea: (valor: number) => void; setAnchoDelArbol: (valor: number) => void; setArchivos: ReturnType<typeof T_createDeskStrip>["setArchivos"]; setDraftBases: Setter<Record<string, string>>; setError: Setter<string | null>; setInput: (value: string, inputType?: string, change?: TextEdit) => void; setSettings: Setter<string | null>; setThreadSearchTargets: Setter<Map<string, ThreadSearchTarget>>; sideCommand: Accessor<string | null>; skills: Accessor<Skill[]>; superficie: Accessor<string>; tareaDelRiel: (id: string) => SenderTask | null; taskCandidates: Accessor<TaskCandidate[]>; taskMaterialOptions: () => { headers: { "x-danil-machine": string; }; } | { headers: {}; } | undefined; taskQueues: ReturnType<typeof T_createThreadStream>["taskQueues"]; taskSources: Accessor<Source[] | null>; teclearAlComando: (id: string | null | undefined, texto: string, eco: boolean) => Promise<boolean>; terminales: Accessor<Record<string, ComandoEnVivo>>; threadTitle: (row: Pick<SessionRow, "inbox" | "title"> | undefined) => string; threads: ReturnType<typeof T_createDeskStrip>["threads"]; traer: (key: string) => Promise<void>; ubicacionDePanelDeChat: ReturnType<typeof T_createPanelDeChatParts>["ubicacionDePanelDeChat"]; ubicacionEnCaja: ReturnType<typeof T_createPanelDeChatParts>["ubicacionEnCaja"]; ventana: Accessor<Ventana>; vivas: Accessor<string[]> };

/** Movido tal cual de packages/shell/src/app/App.tsx (líneas 170–508, tarea 2.5). Lo que usaba del cuerpo de App llega por `deps`. */
export function createPanelDeChatCell(deps: PanelDeChatCellDeps) {
  const { workspaceProjectFor, grandesEn, subirGrande, CarryOriginLabel, CarryProgress, createFreeRouterConsent, renderAvatar, renderPdf, AgentPageTasks, BaseBranchPicker, RecentAgentChats, ResumeTask, SelectorDeProyecto, TaskFilesRow, abrirPorRel, abrirSesion, abrirTraer, adjuntarFuente, agent, agents, agregarArchivos, alMargen, anchoDeArchivos, anchoDeSubtarea, anchoDelArbol, archivos, archivosDeTarea, arrancando, avisarDeLosArboles, borrador, bringHereLabel, busy, cambiarRama, canBringHere, cancelarPregunta, cargandoHilo, cargarAntiguos, carpetasDeTerminal, carryModule, carryOrigin, catalogos, cerrarAlMargen, chooseEffort, claveAbierta, cliCommands, cola, compacta, composer, conAntiguos, conRecientes, contexto, conversationScope, createdTasks, deleteTask, desdeDeTurno, detener, detenerYEnviar, documentosEn, draftBases, draftMachine, draftMachineOn, drafts, editarEncolado, effort, elegirModelo, elegirModo, enFondo, enviarDeLaCola, esRemota, esperaMaquinaEn, esperando, estadoAntiguos, estadoDePanelDeChat, etaparSesion, filaDe, forkDesde, guardarLectura, handoff, handoffAt, inlineDeps, injecting, input, machineOf, mandar, mandarCola, mandarTexto, materialPendiente, materialTarget, mentionSources, miniaturaDeAdjunto, model, models, modo, modos, moverSesion, navigateMentionHistory, opcionesDeAdjunto, pasarAlHilo, pegarImagen, perfilDePanelDeChat, permissionError, permissions, placeCandidates, porContestar, previewDeAdjunto, project, projectList, quitarEncolado, quitarFuente, razonDeLaCola, recipientCandidates, refreshFolder, refreshTaskCandidates, reintentar, reintento, renombrarSesion, responder, responderPermiso, respondiendoPermiso, rosterDelProyecto, saveDraftConfiguration, senderTaskId, sesionesConEstado, sessionId, setAnchoDeArchivos, setAnchoDeSubtarea, setAnchoDelArbol, setArchivos, setDraftBases, setError, setInput, setSettings, setThreadSearchTargets, sideCommand, skills, superficie, tareaDelRiel, taskCandidates, taskMaterialOptions, taskQueues, taskSources, teclearAlComando, terminales, threadTitle, threads, traer, ubicacionDePanelDeChat, ubicacionEnCaja, ventana, vivas } = deps;
  const disco = createDiskForChat({ machineOf, draftMachine, vivas });
  const PanelDeChat = (pp: {
    sesion: string | null;
    /** El proyecto de esa tarea. `null` en la ventana en blanco, que no tiene. */
    proyecto?: string | null;
    soloLectura?: boolean;
    inline?: boolean;
  }) => {
    const estado = estadoDePanelDeChat(pp);
    const { iconoDeLaCelda, iconoDe, openProfile, visualWorkspace, claveDelHilo, esperandoAqui, proyectoDeLaCelda, clavePanel, estadoDelTrabajo, refreshWork, delegation, delegationData, delegatedRows, delegatedList, coordinatingTask, recuperable, origenArchivada, esRepositorio, encargadoDeLaCelda, bloqueoDeTraspaso, identidadVisualDeLaCelda, estadoDelEncargado, cellProfile, declared, viewingProfile, lecturaDeLaCelda, preguntasDeLaCelda, vistaDeLaCelda, mensajes, historialAnteriorEnReposo, soloPorSerAnterior, seguirConElAgente } = estado;
    const ubicacion = pp.inline ? undefined : ubicacionDePanelDeChat(pp, estado);
    const ubicacionDeLaCaja = pp.inline ? undefined : ubicacionEnCaja(pp, estado);
    const inline = pp.inline ? createInlineComposer(inlineDeps, { session: () => pp.sesion ?? "", project: () => proyectoDeLaCelda()?.id ?? pp.proyecto ?? "", msgs: mensajes }) : null;
    const isWorkspaceAgent = () => {
      const info = declared();
      if (info) return agentOrigin(info) === "workspace";
      return !proyectoDeLaCelda()?.id;
    };
    const folderLocked = () => Boolean(encargadoDeLaCelda()) && !isWorkspaceAgent();
    const copia = () => (pp.sesion ? threads.offlineCopies()[pp.sesion] : undefined);
    const actividades = createMemo(() => threads.activities(claveDelHilo(), mensajes()));
    const chatElement = (
    <FileBytesSource.Provider value={chatFileBytes(() => pp.proyecto, () => pp.sesion)}>
    <Chat
        besideFiles={!pp.inline && !!clavePanel() && archivosDeTarea.panel(clavePanel()).dock !== "none"}
        onSearchReady={pp.inline ? undefined : target => {
          if (!pp.sesion) return;
          setThreadSearchTargets(previous => {
            const next = new Map(previous);
            if (target) next.set(pp.sesion!, target);
            else next.delete(pp.sesion!);
            return next;
          });
        }}
        soloLectura={pp.soloLectura || !!estadoDelTrabajo()?.history.archived || (estadoDelTrabajo()?.available === false && recuperable()) || historialAnteriorEnReposo()}
        recovery={pp.sesion && (recuperable() || origenArchivada() !== undefined || soloPorSerAnterior()) ? <>
          <Show when={recuperable()}>
            <ResumeTask project={proyectoDeLaCelda()?.id ?? ""} id={pp.sesion ?? ""} onChanged={() => {
              void refreshWork();
              if (pp.sesion) {
                avisarDeLosArboles(pp.sesion);
                void refreshFolder(proyectoDeLaCelda()?.id ?? "", pp.sesion);
              }
            }} />
          </Show>
          <Show when={origenArchivada() !== undefined}>
            <TranscriptSource origin={origenArchivada() ?? null} agents={agents()} />
          </Show>
          <Show when={soloPorSerAnterior()}>
            <PreviousAgentChat name={encargadoDeLaCelda() ? windowAgentDisplayName(encargadoDeLaCelda() ?? "", cellProfile()?.display_name, proyectoDeLaCelda()?.id ?? "", declared()) : null}
              onContinue={seguirConElAgente} />
          </Show>
        </> : undefined}
        delegatedTask={reference => <DelegatedLaunch reference={reference.machine
          ? { ...reference, task: senderTaskId(reference.machine, reference.task) } : reference} rows={delegatedRows()}
          list={delegatedList} loading={delegation.loading} error={delegationData()?.error} />}
        launchKind={reference => {
          const id = reference.machine ? senderTaskId(reference.machine, reference.task) : reference.task;
          return launchKindOfRow(delegatedRows().find(row => row.id === id) ?? filaDe(id));
        }}
        outbox={pp.sesion ? <OutboxList entries={threads.outboxOf(pp.sesion)} onCancel={threads.outboxCancel} onRetry={threads.outboxRetry} /> : undefined}
        coordinator={pp.inline ? undefined : <>
          <OfflineCopyBanner view={copia()} name={copia() && copia()!.machine !== "local" ? machineName(copia()!.machine) : ""} />
          <Show when={coordinatingTask()}>
            <div class="shrink-0 px-4 py-1">
              <Button variant="ghost" size="sm" class="max-w-full min-w-0 shrink text-xs" data-task-coordinator
                onClick={() => void abrirSesion(coordinatingTask()!.folder, coordinatingTask()!.task)}>
                <ArrowLeft size={14} class="shrink-0" aria-hidden="true" />
                <span class="truncate">{t("chat.delegation.back", { title: coordinatingTask()!.title })}</span>
              </Button>
            </div>
          </Show>
          <Show when={!pp.sesion && carryModule()?.carries()[claveAbierta()]}>
            <Suspense fallback={null}>
              <CarryProgress draft={claveAbierta()} onRetry={() => void mandar(archivos())} onOpenSettings={(panel) => setSettings(panel)} />
            </Suspense>
          </Show>
          <Show when={pp.sesion && carryOrigin(pp.sesion)}>
            <Suspense fallback={null}><CarryOriginLabel session={pp.sesion ?? ""} onOpen={(p, id) => void abrirSesion(p, id)} /></Suspense>
          </Show>
          <Show when={pp.sesion && carryModule()?.carries()[`bring:${pp.sesion}`]}>
            <Suspense fallback={null}>
              <CarryProgress draft={`bring:${pp.sesion}`} onRetry={() => void traer(`bring:${pp.sesion}`)} onOpenSettings={(panel) => setSettings(panel)} />
            </Suspense>
          </Show>
          <Show when={pp.sesion && canBringHere() && esRemota(pp.sesion) && !carryModule()?.carries()[`bring:${pp.sesion}`]}>
            <div class="shrink-0 px-4 py-1">
              <Button variant="outline" size="compact" data-bring-here onClick={() => void abrirTraer(proyectoDeLaCelda()?.id, pp.sesion ?? "")}>
                {bringHereLabel()}
              </Button>
            </div>
          </Show>
        </>}
        machine={machineIdOf(pp.sesion) ?? undefined}
        activities={actividades()}
        msgs={mensajes()}
        /* Identidad de lo que tiene delante, no ids de proyecto/tarea: es lo
           único con lo que distingue «entró un mensaje» de «otra
           conversación». La caja es la misma instancia al cambiar de tarea:
           sin esto el fondo del hilo anterior quedaría puesto. */
        conversacion={pp.sesion ?? ""}
        /* Sin fila todavía es la que acaba de nacer vacía (`crearEnTareaVacia`). */
        sinEmpezar={!!pp.sesion && !esProvisional(pp.sesion) && (filaDe(pp.sesion)?.turns ?? 0) === 0 && !filaDe(pp.sesion)?.chat_de_agente
          && !vivas().includes(pp.sesion) && cargandoHilo() !== pp.sesion}
        lectura={lecturaDeLaCelda()}
        onLectura={(lectura) => guardarLectura(pp.sesion, lectura)}
        chatEncargado={identidadVisualDeLaCelda()}
        agentDraft={!pp.sesion && !!encargadoDeLaCelda()}
        recentTasks={<Show when={!pp.sesion && encargadoDeLaCelda()}>{agent => {
          const de = () => proyectoDeLaCelda()?.id ?? "";
          return <RecentAgentChats
            project={de()}
            agent={agent()}
            sessions={sesionesConEstado()[de()] ?? []}
            list={{
              carpetaDe: () => projectList().find(item => item.id === de())?.name,
              de: de(),
              current: null,
              vivas: vivas(),
              aprobando: permissions().map(item => item.session),
              destinos: projectList().filter(item => item.id !== de()).map(item => ({ id: item.id, name: item.name })),
              onDelete: (id, members) => void deleteTask(de(), id, members),
              onMove: (id, destination) => void moverSesion(de(), id, destination),
              onEtapa: (id, stage) => void etaparSesion(de(), id, stage),
              onRenombrar: (id, title) => void renombrarSesion(de(), id, title),
            }}
            onPick={id => { void abrirSesion(de(), id); }}
          />;
        }}</Show>}
        agentTasks={<Show when={!pp.sesion && encargadoDeLaCelda()}>{agent => {
          const de = () => proyectoDeLaCelda()?.id ?? "";
          const folderOf = (id: string) => Object.entries(sesionesConEstado()).find(([, rows]) => rows.some(row => row.id === id))?.[0] ?? de();
          return <AgentPageTasks
            context={`${de()}/${agent()}`}
            tasks={createdTasks(Object.entries(sesionesConEstado()).flatMap(([folder, rows]) => rows.map(row => ({ ...row, folder }))), agent(), null, de())}
            list={{
              carpetaDe: row => projectList().find(item => item.id === folderOf(row.id))?.name,
              projectOf: row => folderOf(row.id), destinosDe: row => projectList().filter(item => item.id !== folderOf(row.id)).map(item => ({ id: item.id, name: item.name })),
              de: de(), current: null, vivas: vivas(), aprobando: permissions().map(item => item.session),
              destinos: projectList().filter(item => item.id !== de()).map(item => ({ id: item.id, name: item.name })),
              onDelete: (id, members) => void deleteTask(folderOf(id), id, members),
              onMove: (id, destination) => void moverSesion(folderOf(id), id, destination),
              onEtapa: (id, stage) => void etaparSesion(folderOf(id), id, stage),
              onRenombrar: (id, title) => void renombrarSesion(folderOf(id), id, title),
            }}
            onPick={id => { void abrirSesion(folderOf(id), id); }} />;
        }}</Show>}
        chatEstado={!pp.sesion && encargadoDeLaCelda() ? "awake" : estadoDelEncargado()}
        chatName={filaDe(pp.sesion ?? "")?.agent_thread
          ? t("projects.threads.heading", { name: windowAgentDisplayName(identidadVisualDeLaCelda() ?? "", cellProfile()?.display_name, proyectoDeLaCelda()?.id ?? "", declared()), title: threadTitle(filaDe(pp.sesion ?? "")) })
          : windowAgentDisplayName(identidadVisualDeLaCelda() ?? "", cellProfile()?.display_name, proyectoDeLaCelda()?.id ?? "", declared())}
        chatIcon={iconoDeLaCelda()}
        chatDescription={declared()?.description}
        iconOf={iconoDe}
        onOpenProfile={openProfile}
        /* Que el hilo viene, no que no hay: sin esto el chat lee el vacío en
           vuelo como conversación nueva y salta al fondo (#315). Va por
           sesión y no por `hiloEnVuelo()` —global, solo pregunta por la
           abierta—: una celda separada tiene su propia lectura en vuelo. Es
           opcional: `tsc` no avisa si se pierde. */
        cargando={cargandoHilo() !== null && cargandoHilo() === pp.sesion}
        masRecientes={!!conRecientes()[pp.sesion ?? ""]}
        onRecientes={async () => {
          if (!pp.sesion) return;
          try { await threads.latest(pp.sesion); }
          catch (e) { setError(prosaDe(e)); }
        }}
        estadoAntiguos={estadoAntiguos()[pp.sesion ?? ""] ?? "idle"}
        onLeyendo={(leyendo) => {
          if (!pp.sesion) return;
          threads.reading(pp.sesion, leyendo);
        }}
        masAntiguos={!!conAntiguos()[pp.sesion ?? ""]}
        onAntiguos={() => cargarAntiguos(proyectoDeLaCelda()?.id ?? "", pp.sesion ?? "")}
        /* El medidor de memoria es de la sesión abierta —`ventana` se
           recalcula al abrir otra—: una celda separada no tiene el suyo. Va
           `null`, que el contrato lee como «todavía no hay ninguno». Pasarle
           `ventana()` enseñaría el de OTRA conversación, con un número
           creíble y equivocado. */
        ventana={pp.sesion === sessionId() ? ventana() : null}
        busy={pp.sesion === sessionId() ? busy() : esProvisional(pp.sesion) ? arrancando() : vivas().includes(pp.sesion ?? "")}
        stopping={(() => {
          const view = handoffAt(pp.sesion, proyectoDeLaCelda()?.id);
          if (!view?.stopping) return false;
          const cellBusy = pp.sesion === sessionId() ? busy() : esProvisional(pp.sesion) ? arrancando() : vivas().includes(pp.sesion ?? "");
          return cellBusy || Boolean(view.pending);
        })()}
        handoff={pp.sesion ? handoff.presentation(conversationScope(pp.sesion, proyectoDeLaCelda()?.id)) : null}
        agents={agents()}
        proyecto={
          <Show
            when={!workspaceProjectFor(pp.sesion)}
            fallback={<SelectorDeProyecto nueva={!pp.sesion} locked={folderLocked()} projectMode />}
          >
            <SelectorDeProyecto nueva={!pp.sesion} locked={folderLocked()} branch={
              /* Apagada no contesta sus ramas: la tarea sale de la rama por defecto. */
              <Show when={!pp.sesion && esRepositorio() && draftMachineOn() !== false}>
                <BaseBranchPicker
                  project={project()}
                  machine={draftMachine()}
                  directory={carpetaDeTrabajo(proyectoDeLaCelda() ?? {})}
                  value={draftBases()[claveAbierta()]}
                  disabled={busy()}
                  onChange={(reference) => {
                    setDraftBases((bases) => ({ ...bases, [claveAbierta()]: reference }));
                    saveDraftConfiguration();
                  }}
                />
              </Show>
            } />
          </Show>
        }
        ubicacion={ubicacionDeLaCaja?.()}
        /* Tarea de ESTA ventana (`pp.sesion`), no la que tenga el mando: el
           botón vive dentro del hilo de cada panel. Sin git no se ofrece: la
           foto del turno incluye todo lo que se movió en la carpeta. */
        onVerCambios={esRepositorio() && pp.sesion ? () => {
          archivosDeTarea.setSide(pp.sesion!, "changes");
          archivosDeTarea.setOpen(pp.sesion!, true);
        } : undefined}
        material={materialPendiente()}
        materialTarget={materialTarget()}
        materialAvailable={taskSources() !== null && (!pp.sesion || !!taskMaterialOptions())}
        materialOptions={pp.sesion && filaDe(pp.sesion)?.machine
          ? { headers: { "x-danil-machine": filaDe(pp.sesion)!.machine! } }
          : taskMaterialOptions()}
        contexto={contexto()}
        catalogo={taskSources() ?? []}
        onAdjuntarFuente={adjuntarFuente}
        onQuitarFuente={quitarFuente}
        onCambiarRama={cambiarRama}
        onAbrirArtefacto={abrirPorRel}
        onOpenTask={(folder, task, machine) => void abrirSesion(folder, machine ? senderTaskId(machine, task) : task)}
        tareaPorId={tareaDelRiel}
        onForkDesde={!pp.inline && sessionId() && !copia()?.offline ? forkDesde : null}
        forkAgents={(rosterDelProyecto() ?? []).map((e) => e.name)}
        forkAgent={sessionId() ? (filaDe(sessionId()!)?.agent ?? null) : null}
        onError={setError}
        adjuntos={inline ? inline.archivos() : archivos()}
        onAdjuntos={inline ? inline.setArchivos : setArchivos}
        onAgregarAdjuntos={inline ? inline.agregarArchivos : agregarArchivos}
        agent={inline ? inline.agent() : agent()}
        modelOptions={composer.options()}
        superficies={composer.menu()}
        superficie={superficie()}
        surfacesConfirmed={composer.surfacesConfirmed()}
        canSendWithoutSurfaces={composer.canSendWithoutSurfaces()}
        onConectar={() => setSettings("proveedores-ia")}
        onComprarCreditos={() => setSettings("cuenta-danil")}
        onReintentar={() => void reintentar()}
        reintento={reintento()?.session === pp.sesion ? reintento() : null}
        enFondo={enFondo().includes(pp.sesion ?? "")}
        machineWait={esperaMaquinaEn(pp.sesion) ?? disco.machineWaitOf(pp.sesion)}
        diskNote={disco.composerNoteOf(pp.sesion)}
        inicioDelTurno={desdeDeTurno()[pp.sesion ?? ""] ?? null}
        terminal={terminales()[claveDelHilo()] ?? null}
        carpetaDeTerminal={carpetasDeTerminal()[pp.sesion ?? ""] ?? null}
        onEntradaDeComando={(texto, eco) => teclearAlComando(pp.sesion, texto, eco)}
        models={models()}
        catalogos={catalogos()}
        model={inline ? inline.model() : model()}
        nativeSubagent={Boolean(pp.sesion && filaDe(pp.sesion)?.subagent)}
        modelLocked={Boolean(pp.sesion && filaDe(pp.sesion)?.subagent)}
        agentLocked={Boolean(pp.sesion) && bloqueoDeTraspaso() !== null}
        onModel={inline ? inline.onModel : elegirModelo}
        effort={inline ? inline.effort() : effort()}
        onEffort={inline ? inline.onEffort : chooseEffort}
        modo={inline ? inline.modo() : modo()}
        modos={modos()}
        modoLimite={inline ? null : composer.modoLimite()}
        onModo={inline ? inline.onModo : elegirModo}
        skills={skills()}
        commands={comandosConAlMargen({ commands: cliCommands(), skills: [], side_question: sideCommand() }, t("chat.side.menu"))}
        sideCommand={sideCommand()}
        contestandoALaTerminal={porContestar().includes(pp.sesion ?? "")}
        alMargen={alMargen()?.session === (pp.sesion ?? "") ? alMargen() : null}
        onCerrarAlMargen={cerrarAlMargen}
        onPasarAlHilo={pasarAlHilo}
        mentionSources={mentionSources()}
        input={inline ? inline.input() : input()}
        taskCandidates={taskCandidates()}
        onTaskMenuOpen={() => void refreshTaskCandidates()}
        taskMentions={(inline ? inline.borrador() : borrador()).task_mentions}
        mentionProject={pp.proyecto ?? project()}
        mentionSession={inline ? pp.sesion : sessionId()}
        mentionMachineName={capabilities().taskMachine ? (id) => (id ? capabilities().machineName?.(id) : capabilities().windowMachine?.()?.name) : undefined}
        onMentionHistory={inline ? inline.navigateMentionHistory : navigateMentionHistory}
        placeCandidates={placeCandidates()}
        recipientCandidates={recipientCandidates()}
        recipientFolder={projectList().find((p) => p.id === (pp.proyecto ?? project()))?.name}
        recipients={(inline ? inline.borrador() : borrador()).recipients}
        onRecipient={inline ? inline.onRecipient : drafts.recipient}
        onReference={inline ? inline.onReference : drafts.reference}
        onInput={inline ? inline.setInput : setInput} draftKey={inline ? (pp.sesion ?? "") : claveAbierta()} onFlushDraft={(key, value) => drafts.changeTextAt(key, value)}
        onSend={inline ? inline.mandar : mandar} renderAvatar={renderAvatar} renderPdf={renderPdf} createFreeRouterConsent={createFreeRouterConsent} machineOf={machineOf}
        workspaceId={resolveActivePlatformContext(visualWorkspace, activeWorkspaceContext() ?? displayWorkspaceContext()).workspaceId}
        contextId={resolveActivePlatformContext(visualWorkspace, activeWorkspaceContext() ?? displayWorkspaceContext()).contextId}
        onRespuestaRapida={inline ? inline.mandarTexto : mandarTexto}
        visualScope={JSON.stringify([visualWorkspace, pp.proyecto ?? "", pp.sesion])}
        readVisual={(file) => readChatVisual({ workspace: visualWorkspace, project: pp.proyecto ?? "", session: pp.sesion ?? "", machine: machineOf(pp.sesion) }, file)}
        openVisual={capabilities().nativeWindow ? (file) => openChatVisual({ workspace: visualWorkspace, project: pp.proyecto ?? "", session: pp.sesion ?? "", machine: machineOf(pp.sesion) }, file) : undefined}
        onMiniatura={miniaturaDeAdjunto}
        onPreview={previewDeAdjunto}
        onPegarImagen={pegarImagen}
        aceptaDocumentos={() => documentosEn(opcionesDeAdjunto())}
        aceptaGrandes={() => grandesEn(opcionesDeAdjunto())}
        onSubirGrande={(file, progreso, signal) => {
          const context = activeWorkspaceContext() ?? displayWorkspaceContext();
          return subirGrande(file, progreso, signal, { context, workspace: resolveActivePlatformContext(visualWorkspace, context).workspaceId });
        }}
        onStop={inline ? inline.detener : detener}
        permission={permissions().find((p) => p.session === pp.sesion) ?? null}
        permissionError={permissionError()}
        respondingPermission={respondiendoPermiso()}
        onPermission={(permission, allow) => void responderPermiso(permission, allow)}
        esperando={inline ? false : esperandoAqui()}
        onResponder={inline ? inline.makeResponder(responder) : responder}
        onCancelarPregunta={inline ? inline.makeCancel(cancelarPregunta) : cancelarPregunta}
        preguntasAMedias={preguntasDeLaCelda}
        vista={vistaDeLaCelda}
        cola={{
          items: inline ? [] : cola(),
          pending: inline ? [] : injecting().filter((item) => item.session === sessionId()).map((item) => item.id),
          blocked: inline ? false : Boolean(busy() || (pp.sesion && handoff.blocked(conversationScope(pp.sesion, proyectoDeLaCelda()?.id)))),
          canInterrupt: inline ? false : Boolean(busy() || (pp.sesion && handoffAt(pp.sesion, proyectoDeLaCelda()?.id)?.stopping)),
          agentes: agents(),
          actual: { agent: inline ? inline.agent() : agent(), model: inline ? inline.model() : model() },
          retenida: inline ? null : razonDeLaCola(),
          onEditar: editarEncolado,
          onBorrar: quitarEncolado,
          onEditando: taskQueues.editMode,
          onMandar: mandarCola,
          onReenviar: (id) => { const session = inline ? pp.sesion : sessionId(); if (session) void enviarDeLaCola(session, id, crypto.randomUUID()); },
          onDetenerYEnviar: !inline && pp.sesion && vivas().includes(pp.sesion) && !esperando() ? detenerYEnviar : null,
        }}
        />
    </FileBytesSource.Provider>
    );
    const panelLayout = () => (clavePanel() ? taskSideLayout(archivosDeTarea.panel(clavePanel()), compacta()) : "closed");
    const esSubtareaPanel = () => panelLayout() === "subtask-split" || panelLayout() === "subtask-full";
    return (
      <Show
        when={viewingProfile() && declared()}
        fallback={pp.inline ? chatElement : (
          <TaskFilesRow
            layout={panelLayout()}
            splitWidth={clavePanel() ? taskSideUsesSplitWidth(archivosDeTarea.panel(clavePanel())) : false}
            width={esSubtareaPanel() ? anchoDeSubtarea() : anchoDeArchivos()}
            treeWidth={anchoDelArbol()}
            onWidth={(valor) => (esSubtareaPanel() ? setAnchoDeSubtarea(valor) : setAnchoDeArchivos(valor))}
            onTreeWidth={setAnchoDelArbol}
            location={ubicacion}
            chat={chatElement}
          />
        )}
      >
        {perfilDePanelDeChat(pp, estado)}
      </Show>
    );
  };
  return { PanelDeChat };
}
