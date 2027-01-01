import { createEffect, createSignal, on, Show } from "solid-js";
import { createCeldasDeContenido } from "./conversation-content";
import { createCeldasDeTareas } from "./conversation-tasks";
import { createConversacion } from "./conversation";
import { createTaskToolbar } from "./task-toolbar";
import { createServiceListeners } from "./service-listeners";
import { createTabDrag } from "./tab-drag";
import { createTaskRouting } from "./task-routing";
import { createColumnasDePrincipal } from "./principal-columns";
import { createPrincipal } from "./principal";
import { createWindowBackground } from "./window-background";
import { createSpacesState } from "./spaces-state";
import { AgentPageTasks, AgentProfile, BaseBranchPicker, CarryOriginLabel, CarryProgress, EmptyContext, MachinePicker, PantallaDeBloqueo, ProjectPicker, RecentAgentChats, ResumeTask, TaskLocation } from "./lazy-screens";
import { noteMcpSignIn } from "../../../features/settings/src/queries/mcp-sign-in";
import { modoInicial, modoRecordado, recordarModo } from "../../../features/chat/src/model/modes";
import { createComposerStore } from "../../../features/composer/src";
import { createCloneFolder, createDeskStrip, createNewTask, createRailSessions, createWorkspaceProjectsStore, createWorkspaceSession, ensureWorkspaceProjectOnMachine, resolveOnlineWorkspaceProjectsMachine } from "../../../features/projects/src";
import type { WorkspaceProject } from "../../../platform-client/src/workspace-projects";
import { agentSwitchBlocked, createBalanceDraftRecovery, createThreadsStore, createTurnRetry } from "../../../features/chat/src/index.ts";
import { createWorkspaceStore, reconciliar } from "../../../features/workspace/src";
import { createContextSource } from "../../../features/workspaces/src";
import { avisarDeLosArboles } from "../../../features/code/src/queries/refresh";
import TaskFilesRow from "../../../features/code/src/screens/TaskFilesRow";
import { createFreeRouterConsent, folderIcon, importCarry, renderAvatar, renderPdf } from "./chatSlots";
import { bringHereLabel, canBringHere, carryOrigin, machineName, machineOf, machines, machineWakes, refetchMachines, rememberedRunOn, remoteChildScope, runOn, runsWorkspace, senderTaskId, setRunOn } from "../../../features/machines/src/queries/store";
import { createdTasks } from "../../../features/projects/src/model/agentPageFilters";
import { watchHandlerStatus, watchHandlerStatuses } from "../../../features/projects/src/queries/handlerPresence";
import { DEFAULT_PROFILE, displayName, notifyProfiles, watchProfiles } from "../../../features/projects/src/queries/profiles";
import { threadTitle } from "../../../features/projects/src/screens/Sessions";
import { createTaskWork } from "../../../features/projects/src/screens/TaskHistory";
import { esChatDeAgente } from "../../../features/projects/src/model/taskTree";
import { DEFAULT_PERMISSION_MODE_EVENT } from "../../../ui/src/lib/default-permission-mode";
import { opcionesDeModelos } from "../../../ui/src/lib/models";
import { listaBasta } from "../../../features/settings/src/model/early-startup";
import { createAttention } from "../shell/attention";
import { createConversationHandoff } from "../../../features/conversation-handoff/src";
import { createDraftsStore } from "../../../features/drafts/src";
import { asleep, peekLastAnswer, withLastAnswer } from "../../../features/machines/src/queries/lastAnswer";
import { unconfirmedOpen } from "../../../features/machines/src/model/unconfirmedOpen";
import { createBatchDelivery, createServiceStream } from "../../../features/service-stream/src";
import { createSidebar } from "../shell/Sidebar";
import { createUsage, type Usage } from "../shell/usage";
import { type DelegatedPanelModel } from "../../../features/projects/src/screens/DelegatedTasks";
import { createPanelDeChatState } from "./panel-de-chat-state.ts";
import { createPanelDeChatParts } from "./panel-de-chat-parts.tsx";
import { createPanelDeChatCell } from "./panel-de-chat-cell.tsx";
import { createWorkspaceProjectsActions } from "./workspace-projects-actions.ts";
import { isFreeRouterModel } from "../../../ui/src/lib/tasks";
import { createPlatformFreeRouterHydration } from "./free-router-hydration";
import { createProviderOnWake } from "./provider-on-wake";
import { INVENTORY_EXTENSION_ID } from "../../../platform-client/src/extensions.ts";
import { originOf } from "../../../ui/src/lib/url";
import { linksInText } from "../../../ui/src/lib/chat/links";
import { createChannelsPlanState } from "../shell/business-channels";
import { createResolvedExtensions } from "../shell/extensions-gate";
import { channelsPlugin, connectorsPlugin } from "../shell/inbox-plugin";
import { capabilities } from "../../../host/src/platform";
import { readLastWorkspace, requestedWorkspaceFromSearch } from "../../../session/src/last-workspace";
import { sessionRailState } from "../shell/session-groups";
import { createEngineQueue, createTaskQueues } from "../../../features/task-queues/src";
import { connected } from "../../../session/src/engineConnection.ts";
import { pedirElCampo } from "../../../ui/src/lib/focus";
import { proyectoDeNuevaTarea } from "../../../ui/src/lib/taskDraft";
import { createChatEvents, createSleepSession, createThreadStream, createThreadSide, createAttachments, createAttachmentsMount, createResync, createResyncCommands, createShellCommand, createDraftSend, createHandover, createSend, createSendGates, createSendNow, createPanelDeChat } from "../../../features/chat/src";

createSleepSession({ machineOf });

export default function App() {
  /**
   * El alta en curso: un pestillo a propósito, que se enciende cuando no
   * hay workspace y se apaga solo al terminar. Derivarlo de
   * «¿hay workspace?» desmontaría el asistente en cuanto el paso 1 crea el
   * primero, antes de pedir proveedores de IA y source control.
   */
  const [alta, setAlta] = createSignal(false);
  const { activeView, fondoDelAgente, setFondoDelAgente, workspaceContext, contextRoot, contextConfirmed, workspaceMode, workspaceActivo, confirmContext, attention, draftBases, setDraftBases, hablandoCon, paginaDeAgente, projectCatalog, projectList, sources, setSources, draftMachine, draftOptions, composerProjects, materialError, setMaterialError, taskSourcesError, setTaskSourcesError, draftProjectError, setDraftProjectError, projectReadError, setProjectReadError, startupReadError, setStartupReadError, connectionError, setConnectionError, readRevision, setReadRevision, draftMachineOn, taskSources, setTaskSources, setError, errorVisible, bloqueo, setBloqueo, grupos, project, sesiones, setSesiones, actividadDeProyectos, elegidosAqui, recordarEleccion, tareasActivas, ocultosAqui, ocultarDelSelector, naciendo, setNaciendo, retoques, setRetoques, retirarNaciendo, sessionId, materialPedido, setMaterialPedido, proyectoAbierto, archivosDeTarea, viewerDrawer, llaveDeBorrador, anchoDeArchivos, setAnchoDeArchivos, anchoDelArbol, setAnchoDelArbol } = createWorkspaceSession({ asleep, createAttention, createWorkspaceStore, machineName, machines, runOn });

  const { buscando, enCache, guardarCache, setBuscando, setEnCache, shellCache, aviso, setAviso, workspaceActual } = createSpacesState({ bloqueo, projectCatalog, projectList, sesiones, setSesiones, workspaceActivo });
  const projectsWorkspaceId = () => {
    const active = workspaceActivo();
    if (active) return active;
    if (typeof window !== "undefined") {
      const requested = requestedWorkspaceFromSearch(window.location.search)?.workspace;
      if (requested) return requested;
    }
    if (enCache() && shellCache?.workspace) return shellCache.workspace;
    return readLastWorkspace()?.workspace ?? null;
  };
  const workspaceProjects = createWorkspaceProjectsStore({
    workspaceId: projectsWorkspaceId,
    accountWorkspaceId: () => workspaceActual()?.id ?? null,
    source: () => capabilities().accountProjects,
    readySignal: () => sessionRailState()?.groups()?.length ?? 0,
    targetMachineOptions: (preferredMachineId) => resolveOnlineWorkspaceProjectsMachine(machines(), preferredMachineId ?? draftMachine()),
  });
  const [editingProjectId, setEditingProjectId] = createSignal<string | null>(null);
  const editingWorkspaceProject = () => workspaceProjects.byId(editingProjectId());
  const workspaceProjectFor = (sesion: string | null): WorkspaceProject | null => {
    if (!sesion) return workspaceProjects.byId(activeView.workspaceProjectId());
    if (sesion === sessionId()) {
      return workspaceProjects.byId(activeView.workspaceProjectId()) ?? workspaceProjects.projectOfSession(sesion);
    }
    return workspaceProjects.projectOfSession(sesion);
  };
  const activeWorkspaceProject = (): WorkspaceProject | null => workspaceProjectFor(sessionId());

  const { abrirPantalla, attachmentMachineByPath, compacta, deLaTarea, enMaquina, filaDe, opcionesDeLaTarea, pastedMachineByPath, tareaDelRiel } = createTaskRouting({ naciendo, sesiones, viewerDrawer });

  const { sesionesAbiertas, agentesEnUso, pedidas, esperandoFila, claveDelHilo, claveAbierta, drafts, borrador, input, setInput, navigateMentionHistory, sourceIds, excludedSourceIds, archivos, setArchivos, agregarArchivos, adjuntas, materialPendiente, contexto, composer, agents, agent, superficies, superficie, catalogos, models, modelosParaAgentes, model, effort, modo, modos, skills, cliCommands, sideCommand, threads, hilos, hiloAbierto, msgs, cargandoHilo, origenes, apagadas, machineWaits, traspasos, conAntiguos, conRecientes, estadoAntiguos, colaSuelta, leerTarea, cargarAntiguos, soltarHilo, avisar, loadResult } = createDeskStrip({ activeView, attachmentMachineByPath, composerMachine: () => composerMachine(), connected, createComposerStore, createDraftsStore, createThreadsStore, deLaTarea: (id) => deLaTarea(id), grupos, hablandoCon, irAlBlanco: (enProyecto, ag) => irAlBlanco(enProyecto, ag), get liveThreads() { return liveThreads; }, machines, modoInicial, modoRecordado, recordarModo, naciendo, olvidarTarea: (session) => olvidarTarea(session), peekLastAnswer, pastedMachineByPath, project, projectList, protectedSessions: () => [...vivas(), ...archivosDeTarea.subtaskSessions(), ...permissions().map((p) => p.session)], refreshSessions: (proyectos) => refreshSessions(proyectos), get serviceStream() { return serviceStream; }, sesiones, sessionId, taskSources, vivas: () => vivas(), withLastAnswer, workspaceActivo, workspaceContext, workspaceMode });

  let lifecycleRevision = 0;
  const { addComposerBanner, advanceTurn, alMargen, almacenDePreguntas, arrancando, busy, carpetasDeTerminal, cerrarAlMargen, cola, colaDe, comandosDeLaCola, composerBanners, conversationScope, desdeDeTurno, detenidos, dismissComposerBanner, editando, enFondo, engineCanDispatch, esDeLaAbierta, esDelWorkspaceAbierto, esperaMaquinaEn, finishedTurns, folder, handoff, handoffAt, injecting, lanzados, liveThreadKey, liveThreads, marcarQuieta, marcarViva, mayDispatch, mentionSources, nacenConComando, pasarAlHilo, pendingStarts, permissionError, permissions, placeCandidates, preguntarAlMargen, queueBusy, recipientCandidates, refreshTaskCandidates, reintento, releerCola, respondiendoPermiso, resumeQueue, retenidaPorElMotor, rosterDelProyecto, setArrancando, setCarpetasDeTerminal, setDesdeDeTurno, setEnFondo, setFolder, setInjecting, setMentionSources, setPermissionError, setPermissions, setReintento, setRespondiendoPermiso, setSettlingTurns, setSinSteer, setSteerUnconfirmed, setTerminales, setVentana, setVivas, settlingTurns, sinSteer, soltarPreguntas, steerUnconfirmed, stopping, taskCandidates, taskQueues, terminales, turnClosed, turnRevisions, turnStarted, ventana, vivas } = createThreadStream({ activeView, apagadas, claveAbierta, createConversationHandoff, createEngineQueue, createTaskQueues, deLaTarea, filaDe, input, leerTarea, loadResult, machineName, machineOf, machineWaits, machineWakes, machines, opcionesDeLaTarea, project, projectList, sesiones, sessionId, setError, setInput, tareaDelRiel, threads, watchHandlerStatuses, watchProfiles, workspaceActivo, workspaceContext, get enviarFiltro() { return enviarFiltro; }, get lifecycleRevision() { return lifecycleRevision; }, set lifecycleRevision(v) { lifecycleRevision = v; }, get mandarElegido() { return mandarElegido; }, get reconcileActiveTurns() { return reconcileActiveTurns; } });

  const { activityNotice, anadiendoCarpeta, carpetaDelProyecto, inicioDeCarpeta, setActivityNotice, setAnadiendoCarpeta, setInicioDeCarpeta, setSettings, settings, sidebar } = createThreadSide({ createSidebar, alta, archivosDeTarea, llaveDeBorrador, nuevaSesion: (enProyecto) => nuevaSesion(enProyecto), project, projectList, sessionId, setBuscando, workspaceActivo });
  const { clonEnCurso, setClonEnCurso, cuentasTocadas, setCuentasTocadas, firmas, modelosEnVivo, esperando, preguntadas, sesionesConEstado, sessionLists, refreshSessions, sessionsRetrying, carpetasDeTarea, refreshSessionsOnEvent, releerTrasHueco, previewDeAdjunto, miniaturaDeAdjunto, supportsDocumentAttachments, opcionesDeAdjunto } = createCloneFolder({ activeView, attention, avisarDeLosArboles, claveDelHilo, colaSuelta, deLaTarea: (id) => deLaTarea(id), draftOptions, esperandoFila, grupos, hiloAbierto, hilos, leerTarea, loadResult, machines, msgs, naciendo, pedidas, project, remoteChildScope, retoques, sesiones, sesionesAbiertas, sessionId, setSesiones, unconfirmedOpen, vivas: () => vivas(), workspaceActivo, workspaceContext });

  const { aplicar, attachmentsFor, catalogReady, savePastedAttachment, recargarMaterial, refreshFolder, retryStartupRead, supportsLargeAttachments, loadingWorkspace, uploadLargeAttachment } = createAttachments({ activeView, attachmentMachineByPath, asleep, composer, confirmContext, deLaTarea, supportsDocumentAttachments, draftOptions, drafts, enCache, enMaquina, finishedTurns, grupos, guardarCache, handoff, machineName, machines, pastedMachineByPath, pendingStarts, projectCatalog, refetchMachines, refreshSessions, sesiones, sessionId, sessionLists, setAlta, setArrancando, setAviso, setBloqueo, setCuentasTocadas, setDesdeDeTurno, setDraftBases, setEnCache, setError, setFolder, setMaterialError, setProjectReadError, setSesiones, setSettlingTurns, setSources, setStartupReadError, setTaskSourcesError, setVentana, setVivas, shellCache, taskQueues, threads, workspaceActivo, workspaceContext, get abrirSesion() { return abrirSesion; }, get lifecycleRevision() { return lifecycleRevision; }, set lifecycleRevision(v) { lifecycleRevision = v; }, get reconcileActiveTurns() { return reconcileActiveTurns; }, get soltarCola() { return soltarCola; } });

  const balanceRecovery = createBalanceDraftRecovery({
    peekDraft: (key) => drafts.peek(key),
    restoreFailed: (key, entry, files) => drafts.restoreFailed(key, entry, files),
    currentModel: (id) => (id === sessionId() ? model() || null : (traspasos()[id]?.model ?? filaDe(id)?.model ?? null)),
    currentSurface: (id) => (id === sessionId() ? superficie() || null : null),
    options: () => opcionesDeModelos(composer.menu() ?? [], catalogos()),
    modelLocked: (id) => Boolean(filaDe(id)?.subagent),
    lockedAgent: (id) => {
      const fila = filaDe(id);
      const blocked = agentSwitchBlocked({ ...situacionDeTraspaso(id), agentChat: Boolean(fila && esChatDeAgente(fila)) });
      if (blocked === null) return undefined;
      return id === sessionId() ? agent() : (traspasos()[id]?.provider ?? fila?.provider ?? undefined);
    },
  });
  createEffect(on(() => workspaceContext.generation(), () => balanceRecovery.reset(), { defer: true }));

  const { applyPushed, settleTurn } = createAttachmentsMount({ activeView, advanceTurn, agent, aplicar, asleep, bloqueo, composer, conversationScope, createBatchDelivery, enCache, finishedTurns, grupos, handoff, hilos, leerTarea, listaBasta, loadResult, marcarQuieta, onLiveTurnSettled: balanceRecovery.onLiveTurnSettled, onTurnUnretained: balanceRecovery.clearSentAttachments, project, projectCatalog, recargarMaterial, reconciliar, refreshSessions, sessionId, setBloqueo, setEnCache, setEnFondo, setPermissions, setSesiones, setSettings, setSettlingTurns, setStartupReadError, soltarHilo, tareaDelRiel, taskQueues, threads, turnRevisions, vivas, workspaceContext, get mandarElegido() { return mandarElegido; }, get releerProyectos() { return releerProyectos; }, get releerUna() { return releerUna; }, get soltarTerminal() { return soltarTerminal; } });
  let serviceListenersReady: Promise<unknown> = Promise.resolve();
  const { enviarFiltro, reconcileActiveTurns, reconcileSoon, releerUna, serviceStream } = createResync({ activeView, applyPushed, asleep, conversationScope, createServiceStream, esDeLaAbierta, handoff, leerTarea, liveThreads, loadResult, machines, marcarViva, pendingStarts, project, recargarMaterial, releerTrasHueco, sessionId, setConnectionError, setDesdeDeTurno, setEnFondo, setError, setPermissions, settleTurn, settlingTurns, tareaDelRiel, terminales, threads, vivas, workspaceActivo, workspaceContext, get lifecycleRevision() { return lifecycleRevision; }, set lifecycleRevision(v) { lifecycleRevision = v; }, get ponerTerminal() { return ponerTerminal; }, get reponerGates() { return reponerGates; }, get serviceListenersReady() { return serviceListenersReady; }, set serviceListenersReady(v) { serviceListenersReady = v; }, subtasks: archivosDeTarea.activeSubtasks });

  const { alEventoDeChat } = createChatEvents({ addComposerBanner, advanceTurn, agent, avisarDeLosArboles, carpetasDeTarea, cola, composer, conversationScope, editando, enFondo, enviarFiltro, esDelWorkspaceAbierto, filaDe, finishedTurns, firmas, handoff, liveThreadKey, liveThreads, marcarViva, modelosEnVivo, noteMcpSignIn, pendingStarts, permissions, refreshSessionsOnEvent, reintento, releerCola, releerUna, sessionId, setEnFondo, setPermissionError, setPermissions, setReintento, setSettlingTurns, settleTurn, threads, turnClosed, turnStarted, workspaceActivo, get alComando() { return alComando; }, get gateSeq() { return gateSeq; }, set gateSeq(v) { gateSeq = v; }, get mandarAhora() { return mandarAhora; }, get permissionReads() { return permissionReads; }, get reponerGates() { return reponerGates; } });

  createServiceListeners({ activeView, agent, alEventoDeChat, aplicar, archivosDeTarea, carpetasDeTarea, composer, esDeLaAbierta, esDelWorkspaceAbierto, filaDe, grupos, input, leerTarea, llaveDeBorrador, loadResult, project, projectCatalog, reconcileSoon, refreshSessions, refreshSessionsOnEvent, refreshTaskCandidates, releerTrasHueco, senderTaskId, sesiones, sessionId, setCuentasTocadas, setError, setProjectReadError, setStartupReadError, setVentana, threads, vivas, workspaceActivo, workspaceContext, get abrirEnlace() { return abrirEnlace; }, get abrirRuta() { return abrirRuta; }, get abrirSesion() { return abrirSesion; }, get serviceListenersReady() { return serviceListenersReady; }, set serviceListenersReady(v) { serviceListenersReady = v; } });

  const { alComando, ponerTerminal, porContestar, quitarDeLaCola, responderPermiso, setPorContestar, soltarTerminal } = createResyncCommands({ advanceTurn, cola, comandosDeLaCola, detenidos, engineCanDispatch, finishedTurns, lanzados, marcarViva, opcionesDeLaTarea, pendingStarts, retenidaPorElMotor, sessionId, setCarpetasDeTerminal, setPermissionError, setPermissions, setRespondiendoPermiso, setSettlingTurns, setTerminales, settleTurn, superficies, taskQueues, terminales, threads, workspaceActivo, get adoptarComando() { return adoptarComando; }, get contestarALaTerminal() { return contestarALaTerminal; }, get pendientesDe() { return pendientesDe; }, get reanudarCola() { return reanudarCola; }, get reponerGates() { return reponerGates; } });
  const { abrirConComando, adoptarComando, composerMachine, contestarALaTerminal, detener, ejecutarComando, enviarDeLaCola, mandarCola, mandarElegido, razonDeLaCola, teclearAlComando } = createShellCommand({ DEFAULT_PERMISSION_MODE_EVENT, activeView, agent, agents, busy, carpetasDeTerminal, claveAbierta, cola, comandosDeLaCola, composer, conversationScope, deLaTarea, draftBases, draftMachine, draftOptions, effort, enCache, engineCanDispatch, esperando, grupos, hablandoCon, handoff, handoffAt, injecting, lanzados, loadingWorkspace, machineOf, machines, marcarQuieta, marcarViva, mayDispatch, model, modo, nacenConComando, pendingStarts, ponerTerminal, project, projectCatalog, quitarDeLaCola, refreshFolder, releerCola, refreshSessions, retirarNaciendo, sesiones, sessionId, setArrancando, setInjecting, setPermissionError, setPorContestar, setTerminales, settleTurn, settlingTurns, soltarTerminal, stopping, taskQueues, terminales, threads, vivas, workspaceActivo, workspaceContext, get adoptarNacida() { return adoptarNacida; }, get configDeLaSesion() { return configDeLaSesion; }, get detenerYEnviar() { return detenerYEnviar; }, get enviar() { return enviar; }, get lifecycleRevision() { return lifecycleRevision; }, set lifecycleRevision(v) { lifecycleRevision = v; }, get pintarNaciendo() { return pintarNaciendo; }, get pedirDespacho() { return pedirDespacho; } });

  const { abrirBorradorDeAgente, cerrarAjustes, openAgentProfile, enLaMaquinaDelGrupo, nuevaSesion, irAlBlanco } = createNewTask({ activeView, arrancando, composer, drafts, hablandoCon, pedirElCampo, project, proyectoDeNuevaTarea, restoreDraftConfiguration: () => restoreDraftConfiguration(), setCuentasTocadas, setFolder, setRunOn, setSettings, soltarCola: () => soltarCola(), soltarHilo, workspaceActivo });

  const openNativeDialog: typeof import("@tauri-apps/plugin-dialog").open = (...args) =>
    import("@tauri-apps/plugin-dialog").then((m) => m.open(...args));

  const { elegirCarpetaDelWorkspace, releerProyectos, renombrarProyecto, abrirProyecto, adjuntarAlProyecto, quitarDelProyecto, carpetaEditable, ubicarProyecto, borrarProyecto, elegirProyecto, soltarCola, abrirSesion, loadThread, hablarConEncargado } = createContextSource({ abrirBorradorDeAgente, activeView, adjuntas, aplicar, cola, composer, deLaTarea, drafts, engineCanDispatch, excludedSourceIds, hilos, leerTarea, loadResult, nuevaSesion, open: openNativeDialog, project, projectCatalog, proyectoAbierto, refreshFolder, refreshSessions, releerCola, sessionId, setError, setFolder, setMentionSources, setProjectReadError, setVentana, sourceIds, taskQueues, threads, workspaceActivo, workspaceContext, get restoreDraftConfiguration() { return restoreDraftConfiguration; }, get restoreSessionConfiguration() { return restoreSessionConfiguration; } });

  const { setTraspasoPendiente, traspasoPendiente } = createDraftSend({ claveAbierta, sessionId });

  const { abrirEnlace, abrirPorRel, abrirRuta, adjuntarFuente, archivoBorrado, archivoMovido, arrastrando, arrastrarTarea, cambiarRama, cursor, deleteTarget, deleteTask, deletedTaskMembers, dirtyTaskFiles, editorDeletionLocked, etaparSesion, exportarChat, fijarSesion, forkDesde, materialTarget, moverSesion, quitarFuente, reatarVistaPrevia, renombrarSesion, setDeleteTarget, setDeletingEditors, taskDrag, taskMaterialOptions, tituloArrastrado } = createTabDrag({ abrirBorradorDeAgente, abrirSesion, activeView, archivosDeTarea, claveAbierta, contextConfirmed, deLaTarea, draftOptions, drafts, filaDe, folder, irAlBlanco, llaveDeBorrador, nuevaSesion, opcionesDeLaTarea, project, projectCatalog, projectList, proyectoAbierto, readRevision, refreshSessions, sessionId, setError, setRetoques, setTaskSources, setTaskSourcesError, soltarHilo, sources, threads, viewerDrawer, workspaceActivo, workspaceContext, get maquinaDeLaVentana() { return maquinaDeLaVentana; }, get olvidarTarea() { return olvidarTarea; }, retirarNaciendo, setSesiones });

  const { adoptarNacida, chooseEffort, configDeLaSesion, confirmarTraspaso, effortDelTurno, elegirModelo, elegirModo, pintarNaciendo, restoreDraftConfiguration, restoreSessionConfiguration, saveDraftConfiguration, situacionDeTraspaso } = createHandover({ activeView, agent, avisar, borrador, busy, claveAbierta, composer, deLaTarea, draftMachine, drafts, esChatDeAgente, filaDe, machines, model, modo, notifyProfiles, onModeUnconfirmed: (sesion) => addComposerBanner(sesion, { id: "mode_unconfirmed", kind: "mode_unconfirmed" }), opcionesDeLaTarea, permissions, project, reatarVistaPrevia, responderPermiso, sessionId, setDraftBases, setError, setNaciendo, setTraspasoPendiente, threads, traspasoPendiente, traspasos, vivas, workspaceActivo });
  let gateSeq = 0;

  const { requestFreeRouterPass, awaitsPass } = createPlatformFreeRouterHydration({ workspaceActivo, machines });
  /** Solo falta el pase del Router: mandar lo pide y lo espera. Una tarea abierta con otro agente sigue necesitando su cuenta. */
  const awaitsFreeRouter = () => awaitsPass(composerMachine()) && !composer.superficies()?.some((s) => s.usable) && (!sessionId() || isFreeRouterModel(model()));
  const resolveProviderOnWake = createProviderOnWake({
    usable: () => composer.superficies()?.some((s) => s.usable) === true,
    confirmed: composer.surfacesConfirmed,
    wake: () => capabilities().wakeMachines?.(),
    resolve: composer.resolveAfterWake,
    requestFreeRouterPass,
  });
  const { enviar, pendientesDe } = createSend({ activeView, adoptarNacida, advanceTurn, agents, apagadas, attachmentsFor, catalogos, claveAbierta, conversationScope, deLaTarea, draftBases, draftOptions, drafts, requestFreeRouterPass, ensureWorkspaceProjectOnMachine: (projectId, options) => { const wp = workspaceProjects.byId(projectId); return wp ? ensureWorkspaceProjectOnMachine(wp, options) : Promise.resolve(false); }, excludedSourceIds, filaDe, finishedTurns, firmas, grupos, hablandoCon, handoff, leerTarea, loadResult, machineWaits, machines, marcarQuieta, marcarViva, modelosEnVivo, onProjectSessionCreated: (projectId, createdSessionId, folderId) => workspaceProjects.bindSession(projectId, createdSessionId, folderId), onTurnAttachmentsCleared: balanceRecovery.clearSentAttachments, onTurnAttachmentsSent: balanceRecovery.recordSentAttachments, opcionesDeLaTarea, pendingStarts, pintarNaciendo, project, reconcileActiveTurns, refetchMachines, refreshSessions, resolveProviderOnWake, retirarNaciendo, sessionId, setArrancando, setError, settleTurn, sourceIds, taskQueues, taskSources, threads, traspasos, vivas, workspaceActivo, workspaceContext, get carryModule() { return carryModule; }, get lifecycleRevision() { return lifecycleRevision; }, set lifecycleRevision(v) { lifecycleRevision = v; } });

  const { abrirLlevarCarpeta, abrirTraer, cancelarPregunta, carryModule, despuesDeTraer, esRemota, hojaDeLlevar, mandar, maquinaDeLaVentana, permissionReads, reponerGates, responder, setHojaDeLlevar, traer } = createSendGates({ importCarry, abrirConComando, agent, archivos, attachmentsFor, borrador, busy, claveAbierta, cola, configDeLaSesion, deLaTarea, drafts, effortDelTurno, ejecutarComando, engineCanDispatch, enviar, filaDe, input, leerTarea, machineName, machines, model, modo, msgs, nuevaSesion, opcionesDeLaTarea, pendientesDe, preguntarAlMargen, project, projectList, queueBusy, runOn, sessionId, setArchivos, setAviso, setError, setInput, setPermissions, setRunOn, sideCommand, soltarPreguntas, threads, vivas, workspaceActivo, workspaceContext, get encolar() { return encolar; }, get encolarYSoltar() { return encolarYSoltar; }, get gateSeq() { return gateSeq; }, set gateSeq(v) { gateSeq = v; } });

  const { cambiarModeloYReenviar, detenerYEnviar, editarEncolado, encolar, encolarYSoltar, mandarAhora, mandarTexto, pedirDespacho, quitarEncolado, reanudarCola, reintentar } = createSendNow({ agent, attachmentsFor, claveAbierta, cola, conversationScope, deLaTarea, drafts, effortDelTurno, elegirModelo, enFondo, engineCanDispatch, enviar, filaDe, handoff, handoffAt, hilos, injecting, mandar, model, modo, msgs, project, queueBusy, resumeQueue, sessionId, setAviso, setDesdeDeTurno, setError, setInjecting, setSinSteer, setSteerUnconfirmed, sinSteer, superficies, taskQueues, threads, workspaceActivo });

  const { SelectorDeProyecto, botonDeArchivos, botonDelArbol, consumo, delegatedPanels, guardarLectura, lecturas, muestra, olvidarTarea, proyectoDeLaVista, searchSurfaces, setDelegatedPanels, setSearchSurfaces, setThreadSearchTargets, threadSearchTargets, vistaDe } = (createPanelDeChat<Usage, DelegatedPanelModel>)({ createUsage, EmptyContext, MachinePicker, ProjectPicker, actividadDeProyectos, agent, agents, archivosDeTarea, busy, carpetaDelProyecto, composerProjects, contextConfirmed, contextRoot, cuentasTocadas, elegidosAqui, elegirCarpetaDelWorkspace, elegirProyecto, llaveDeBorrador, materialError, ocultarDelSelector, ocultosAqui, project, projectList, proyectoAbierto, recargarMaterial, recordarEleccion, setAnadiendoCarpeta, setDraftBases, setReadRevision, setSettings, soltarPreguntas, sources, tareasActivas, taskSourcesError, workspaceActivo });
  const { estadoDePanelDeChat } = createPanelDeChatState({ DEFAULT_PROFILE, abrirSesion, activeView, almacenDePreguntas, archivosDeTarea, attention, carpetaDelProyecto, cola, colaDe, composerProjects, createTaskWork, deLaTarea, deleteTask, esChatDeAgente, esperando, etaparSesion, fijarSesion, filaDe, fondoDelAgente, hablandoCon, hablarConEncargado, hilos, lecturas, llaveDeBorrador, machineOf, moverSesion, opcionesDeLaTarea, origenes, permissions, preguntadas, project, projectList, renombrarSesion, senderTaskId, sesiones, sesionesConEstado, sessionId, setDelegatedPanels, setFondoDelAgente, situacionDeTraspaso, tareaDelRiel, vistaDe, vivas, watchHandlerStatus, watchProfiles, workspaceActivo, draftMachine, rememberedRunOn });
  const { perfilDePanelDeChat, ubicacionDePanelDeChat, ubicacionEnCaja } = createPanelDeChatParts({ AgentProfile, TaskLocation, createFreeRouterConsent, folderIcon, abrirPantalla, abrirSesion, agent, apagadas, archivosDeTarea, busy, catalogos, composer, draftMachine, effort, estadoDePanelDeChat, filaDe, machineName, machineWakes, machines, onEditWorkspaceProject: (wp) => setEditingProjectId(wp.id), paginaDeAgente, rememberedRunOn, saveDraftConfiguration, sessionId, superficies, workspaceActivo, workspaceProjectFor });
  const inlineDeps = { agent, configDeLaSesion, conversationScope, createTurnRetry, drafts, effort, enviar, filaDe, handoff, hilos, injecting, loadThread, marcarQuieta, model, reponerGates, setAviso, settlingTurns, taskQueues, threads, traspasos, vivas, workspaceContext };
  const { PanelDeChat } = createPanelDeChatCell({ awaitsFreeRouter, workspaceProjectFor, CarryOriginLabel, CarryProgress, createFreeRouterConsent, renderAvatar, renderPdf, AgentPageTasks, BaseBranchPicker, RecentAgentChats, ResumeTask, SelectorDeProyecto, TaskFilesRow, abrirPorRel, abrirSesion, abrirTraer, adjuntarFuente, agent, agents, agregarArchivos, alMargen, anchoDeArchivos, anchoDelArbol, archivos, archivosDeTarea, arrancando, avisarDeLosArboles, borrador, bringHereLabel, busy, cambiarModeloYReenviar, cambiarRama, canBringHere, cancelarPregunta, cargandoHilo, cargarAntiguos, carpetasDeTerminal, carryModule, carryOrigin, catalogos, cerrarAlMargen, chooseEffort, claveAbierta, cliCommands, cola, compacta, composer, composerBanners, conAntiguos, conRecientes, contexto, conversationScope, createdTasks, deleteTask, desdeDeTurno, detener, detenerYEnviar, dismissComposerBanner, displayName, supportsDocumentAttachments, draftBases, draftMachine, draftMachineOn, drafts, editarEncolado, effort, elegirModelo, elegirModo, enFondo, enviarDeLaCola, esRemota, esperaMaquinaEn, esperando, estadoAntiguos, estadoDePanelDeChat, etaparSesion, filaDe, forkDesde, guardarLectura, handoff, handoffAt, injecting, input, machineOf, mandar, mandarCola, mandarTexto, materialPendiente, materialTarget, mentionSources, miniaturaDeAdjunto, model, models, modo, modos, moverSesion, navigateMentionHistory, opcionesDeAdjunto, pasarAlHilo, savePastedAttachment, perfilDePanelDeChat, permissionError, permissions, placeCandidates, porContestar, previewDeAdjunto, project, projectList, quitarEncolado, quitarFuente, razonDeLaCola, recipientCandidates, refreshFolder, refreshTaskCandidates, reintentar, reintento, renombrarSesion, responder, responderPermiso, respondiendoPermiso, rosterDelProyecto, saveDraftConfiguration, senderTaskId, sesionesConEstado, sessionId, setAnchoDeArchivos, setAnchoDelArbol, setArchivos, setDraftBases, setError, setInput, setSettings, setThreadSearchTargets, sideCommand, skills, steerUnconfirmed, superficie, tareaDelRiel, taskCandidates, taskMaterialOptions, taskQueues, taskSources, teclearAlComando, terminales, threadTitle, threads, traer, ubicacionDePanelDeChat, ubicacionEnCaja, ventana, vivas, supportsLargeAttachments, uploadLargeAttachment, inlineDeps });
  const { toolbarForTask, toolbarForDraft, panelButtonForTask, panelButtonForDraft } = createTaskToolbar({ agent, alta, archivosDeTarea, botonDeArchivos, botonDelArbol, carpetaDelProyecto, consumo, delegatedPanels, filaDe, llaveDeBorrador, model, muestra, project, setSearchSurfaces, settings, threadSearchTargets, workspaceActivo });

  const { imagenDeVentana, veloDeVentana } = createWindowBackground({ fondoDelAgente, machineOf, workspaceActivo });
  const resolvedExtensions = createResolvedExtensions(workspaceActivo);
  const inventoryInstalled = () => {
    const ext = resolvedExtensions();
    if (!ext.ready || ext.source === "degraded") return true;
    return ext.installedIds.includes(INVENTORY_EXTENSION_ID);
  };
  const [messagingUnread, setMessagingUnread] = createSignal(0);
  const [pluginBridgeBadges, setPluginBridgeBadges] = createSignal<Record<string, number>>({});
  createEffect(
    on(
      () => resolvedExtensions().orgId,
      () => {
        setMessagingUnread(0);
        setPluginBridgeBadges({});
      },
      { defer: true },
    ),
  );
  const onPluginBadge = (update: { key: string; extensionId?: string; url?: string; count: number }) => {
    setPluginBridgeBadges((prev) => (prev[update.key] === update.count ? prev : { ...prev, [update.key]: update.count }));
    if (update.extensionId === "ai.danil.messaging" || (update.url && originOf(update.url) === "https://messaging.danil.ai")) {
      setMessagingUnread(update.count);
    }
  };

  // Una sola instancia por ventana: cabecera y puente comparten la lectura de plan para visualización.
  const channelsPlan = createChannelsPlanState(workspaceActivo);
  // «Pregúntale al agente» desde el Navegador: lo escrito va a la caja de la tarea abierta, sin enviarse.
  const askAgent = (text: string) => {
    const current = input();
    setInput(current.trim() ? `${current.trimEnd()}\n${text}` : text);
    pedirElCampo();
  };
  const { CeldasDeContenido } = createCeldasDeContenido({ PanelDeChat, abrirSesion, activeView, askAgent, adjuntarAlProyecto, agent, agents, anchoDeArchivos, anchoDelArbol, archivosDeTarea, carpetaDelProyecto, carpetaEditable, channelsPlan, claveAbierta, compacta, consumo, deleteTask, draftBases, etaparSesion, fijarSesion, hablarConEncargado, inventoryInstalled, llaveDeBorrador, materialPedido, modelosParaAgentes, moverSesion, nuevaSesion, onPluginBadge, permissions, project, projectList, proyectoDeLaVista, quitarDelProyecto, renombrarSesion, sesionesConEstado, sessionId, setMaterialPedido, setSettings, sources, vivas, workspaceActivo });

  const { CeldasDeTareas } = createCeldasDeTareas({ PanelDeChat, activeView, askAgent, agent, anchoDeArchivos, anchoDelArbol, archivoBorrado, archivoMovido, archivosDeTarea, arrastrando, compacta, consumo, cursor, delegatedPanels, editorDeletionLocked, exportarChat, linksOf: (id) => (threadSearchTargets().get(id)?.messages() ?? []).flatMap((message) => linksInText(message.text)), searchSurfaces, setSettings, tituloArrastrado, workspaceActivo, filaDe, vivas });

  const { Conversacion } = createConversacion({ CeldasDeContenido, CeldasDeTareas, activeView, panelButtonForDraft, panelButtonForTask, toolbarForDraft, toolbarForTask });

  const { proyectosDelRiel, sesionesDelRiel } = createRailSessions({ permissions, projectList, remoteChildScope, sesiones, sesionesConEstado, vivas, workspaceProjects: workspaceProjects.projects });
  const syncProjectMachine = (machineId: string | null | undefined) => {
    const ws = workspaceActivo();
    if (!ws || !machineId) return;
    const chosen = machines().find((m) => m.id === machineId);
    if (!chosen || !runsWorkspace(chosen)) return;
    setRunOn(ws, chosen.active ? null : chosen.id);
  };
  const { openWorkspaceProject, newTaskInWorkspaceProject, createAndOpenWorkspaceProject, saveEditedWorkspaceProject, archiveWorkspaceProject } = createWorkspaceProjectsActions({ workspaceProjects, activeView, sesiones, projectList, taskSources, drafts, abrirSesion, restoreDraftConfiguration, setFolder, soltarCola, syncProjectMachine });

  const { ColumnasDePrincipal } = createColumnasDePrincipal({ Conversacion, abrirLlevarCarpeta, abrirProyecto, abrirSesion, abrirTraer, activeView, alta, arrastrando, arrastrarTarea, attention, borrarProyecto, buscando, catalogReady, channelsPlan, clonEnCurso, deleteTask, editingWorkspaceProject, enCache, enLaMaquinaDelGrupo, etaparSesion, fijarSesion, hablandoCon, hablarConEncargado, messagingUnread, modelosParaAgentes, moverSesion, nuevaSesion, onArchiveWorkspaceProject: (id) => { if (editingProjectId() === id) setEditingProjectId(null); return archiveWorkspaceProject(id); }, onCloseEditWorkspaceProject: () => setEditingProjectId(null), onConfigureWorkspaceProject: (id) => setEditingProjectId(id), onCreateWorkspaceProject: createAndOpenWorkspaceProject, onNewTaskInWorkspaceProject: newTaskInWorkspaceProject, onSelectWorkspaceProject: openWorkspaceProject, onUpdateWorkspaceProject: saveEditedWorkspaceProject, openAgentProfile, permissions, pluginBridgeBadges, project, projectList, proyectoAbierto, proyectosDelRiel, renombrarProyecto, renombrarSesion, resolvedExtensions, selectedWorkspaceProject: () => activeWorkspaceProject()?.id ?? null, sesiones, sesionesDelRiel, sessionId, sessionsRetrying, setAlta, setAnadiendoCarpeta, setBuscando, setInput, setSettings, settings, shellCacheWorkspace: shellCache?.workspace ?? null, sidebar, taskDrag, ubicarProyecto, viewerDrawer, vivas, workspaceActivo, agent, agents, consumo, loadingWorkspace, setInicioDeCarpeta, workspaceActual, workspaceProjects: workspaceProjects.projects, workspaceProjectsLoading: workspaceProjects.loading });

  const { Principal } = createPrincipal({ ColumnasDePrincipal, abrirSesion, activityNotice, agentesEnUso, agents, anadiendoCarpeta, archivos, attention, aviso, carryModule, cerrarAjustes, claveAbierta, confirmarTraspaso, connectionError, deleteTarget, deletedTaskMembers, despuesDeTraer, dirtyTaskFiles, draftProjectError, errorVisible, filaDe, hojaDeLlevar, imagenDeVentana, inicioDeCarpeta, mandar, modelosParaAgentes, nuevaSesion, openAgentProfile, openMessagingChannels: () => activeView.openPlugin(channelsPlugin()), openMessagingConnectors: () => activeView.openPlugin(connectorsPlugin()), project, projectCatalog, projectReadError, proyectoAbierto, recargarMaterial, retryStartupRead, sessionId, setActivityNotice, setAnadiendoCarpeta, setAviso, setClonEnCurso, setDeleteTarget, setDeletingEditors, setDraftProjectError, setError, setHojaDeLlevar, setInicioDeCarpeta, setSettings, setProjectReadError, setReadRevision, setStartupReadError, setTraspasoPendiente, settings, startupReadError, traer, traspasoPendiente, veloDeVentana, workspaceActivo });

  // **La ventana que no puede abrir estos datos no pinta la app,
  // la sustituye.** Un aviso encima dejaría debajo una app usable sobre la
  // carpeta que se acaba de negar a tocar. Ver `PantallaDeBloqueo`.
  return (
    <Show when={bloqueo()} fallback={<Principal />}>
      {(b) => <PantallaDeBloqueo frase={b()} />}
    </Show>
  );
}
