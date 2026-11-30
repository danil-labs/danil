
import { open } from "@tauri-apps/plugin-dialog";
import { createCeldasDeContenido } from "./conversation-content";
import { createCeldasDeTareas } from "./conversation-tasks";
import { createConversacion } from "./conversation";
import { createTaskToolbar } from "./task-toolbar";
import { createServiceListeners } from "./service-listeners";
import { createTabDrag } from "./tab-drag";
import { createWindows } from "./windows";
import { createPanelsGeometry } from "./panels-geometry";
import { createColumnasDePrincipal } from "./principal-columns";
import { createPrincipal } from "./principal";
import { createWindowBackground } from "./window-background";
import { createSpacesState } from "./spaces-state";
import { AgentProfile, CarryOriginLabel, CarryProgress,       MachinePicker,      TaskLocation } from "./lazy-screens";
import {
  
  
  
  
  
  createSignal,
  
  
  
  
  
  
  
  
  Show,
  
  
} from "solid-js";
import { noteMcpSignIn } from "../../../features/settings/src/screens/McpSignInNotice";
import { modoInicial, modoRecordado, recordarModo } from "../../../features/chat/src/model/modes";
import { createComposerStore } from "../../../features/composer/src";
import { createCloneFolder, createDeskStrip, createNewTask, createSpaceOps, createRailSessions, createWorkspaceSession } from "../../../features/projects/src";
import { createThreadsStore } from "../../../features/chat/src/index.ts";
import { createWorkspaceStore } from "../../../features/workspace/src";
import { createContextSource } from "../../../features/workspaces/src";


import { avisarDeLosArboles } from "../../../features/code/src/queries/refresh";
import TaskFilesRow, {  } from "../../../features/code/src/screens/TaskFilesRow";
import AgentPageTasks from "../../../features/projects/src/screens/AgentPageTasks";

import { createFreeRouterConsent, folderIcon, importCarry, renderAvatar,  renderPdf } from "./chatSlots";
import { bringHereLabel, canBringHere, carryOrigin, machineName, machineOf, machines, machineWakes, refetchMachines, rememberedRunOn, remoteChildScope, runOn, senderTaskId, setRunOn } from "../../../features/machines/src/queries/store";
import { createdTasks } from "../../../features/projects/src/model/agentPageFilters";
import BaseBranchPicker from "../../../features/projects/src/screens/BaseBranchPicker";
import { watchHandlerStatus, watchHandlerStatuses } from "../../../features/projects/src/queries/handlerPresence";
import { EmptyContext, ProjectPicker } from "../../../features/projects/src/screens/Projects";
import { DEFAULT_PROFILE, displayName, notifyProfiles, watchProfiles } from "../../../features/projects/src/queries/profiles";
import RecentAgentChats from "../../../features/projects/src/screens/RecentAgentChats";
import {  threadTitle } from "../../../features/projects/src/screens/Sessions";
import TabStrip, {  } from "../../../features/projects/src/screens/Tabs";
import { createTaskWork, ResumeTask } from "../../../features/projects/src/screens/TaskHistory";
import { esChatDeAgente } from "../../../features/projects/src/model/taskTree";
import {
  DEFAULT_PERMISSION_MODE_EVENT,
} from "../../../features/settings/src/screens/DefaultPermissions";


import { listaBasta, reconciliar } from "../../../features/settings/src/model/early-startup";
import { createAttention, topState } from "../shell/attention";
import {   soltarVistasHuerfanas } from "../../../features/code/src/queries/typst";
import { createConversationHandoff } from "../../../features/conversation-handoff/src";
import { createDraftsStore } from "../../../features/drafts/src";
import { asleep, withLastAnswer } from "../../../features/machines/src/queries/lastAnswer";
import { unconfirmedOpen } from "../../../features/machines/src/model/unconfirmedOpen";
import { createBatchDelivery, createServiceStream } from "../../../features/service-stream/src";
import PantallaDeBloqueo from "../shell/LockScreen";
import { createSidebar } from "../shell/Sidebar";
import { openMessagingOnEmbedMount, registerBuiltInRailPlugins } from "../shell/rail-plugins";
import { createUsage, type Usage } from "../shell/usage";
import { type DelegatedPanelModel } from "../../../features/projects/src/screens/DelegatedTasks";
import { createPanelDeChatState } from "./panel-de-chat-state.ts";
import { createPanelDeChatParts } from "./panel-de-chat-parts.tsx";
import { createPanelDeChatCell } from "./panel-de-chat-cell.tsx";
import { createEngineQueue, createTaskQueues } from "../../../features/task-queues/src";
import { connected } from "../../../session/src/engineConnection.ts";
import { pedirElCampo } from "../../../ui/src/lib/focus";
import {
  
  proyectoDeNuevaTarea,
} from "../../../ui/src/lib/taskDraft";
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
  const { fondoDelAgente, setFondoDelAgente, workspaceContext, contextRoot, contextConfirmed, workspaceMode, workspaceActivo, confirmContext, attention, draftBases, setDraftBases, hablandoCon, setHablandoCon, projectCatalog, projectList, sources, setSources, draftMachine, draftOptions, composerProjects, materialError, setMaterialError, taskSourcesError, setTaskSourcesError, draftProjectError, setDraftProjectError, projectReadError, setProjectReadError, startupReadError, setStartupReadError, connectionError, setConnectionError, readRevision, setReadRevision, draftMachineOn, taskSources, setTaskSources, setError, errorVisible, bloqueo, setBloqueo, grupos, project, setProject, sesiones: rawSesiones, setSesiones, actividadDeProyectos, elegidosAqui, recordarEleccion, tareasActivas, ocultosAqui, ocultarDelSelector, naciendo, setNaciendo, retoques, setRetoques, retirarNaciendo, sessionId, setSessionId, materialPedido, setMaterialPedido, proyectoAbierto, setProyectoAbierto, pestanas, archivosDeTarea, llaveDeBorrador, anchoDeArchivos, setAnchoDeArchivos, anchoDelArbol, setAnchoDelArbol, } = createWorkspaceSession({ asleep, createAttention, createWorkspaceStore, machineName, machines, runOn });

  const { activeSpace, bordeDeLaBarra, buscando, enCache, escritorio, guardarCache, idsDeContenido, medirBordeDeLaBarra, multipleSpaces, pestanaActiva, sesiones, setBuscando, setEnCache, setEscritorio, setSpaces, shellCache, spaceCatalog, spaceOrder, spaces, workspaceActual } = createSpacesState({ bloqueo, pestanas, projectCatalog, projectList, proyectoAbierto, sesiones: rawSesiones, setError, setSesiones, workspaceActivo, onCatalogSync: () => void reloadSpaces() });

  let cabeceraDeConversacion: HTMLDivElement | undefined;
  let controlesIzquierdos: HTMLDivElement | undefined;
  let controlesDerechos: HTMLDivElement | undefined;
  const { adjuntosEn, altosEnPantalla, anchosEnPantalla, celdaDe, cerrarBorrador, compacta, deLaTarea, enBorrador, enMaquina, estiloDeLaCelda, filaDe, filasEnPantalla, llevaTiraInterior, opcionesDeLaTarea, paginaDeAgente, paneles, pegadasEn, pestanaDelanteEn, pestanasDe, pestanasEnPantalla, reservaDerechaDeTiras, reservaIzquierdaDeTiras, setAntesDelBorrador, sitiosEnBlanco, tapadoPorElProyecto, tareaDelRiel, ventanas, vueltaDelBorrador } = createPanelsGeometry({ hablandoCon, naciendo, pestanas, sesiones, sessionId, get activarPestana() { return activarPestana; }, get cabeceraDeConversacion() { return cabeceraDeConversacion; }, set cabeceraDeConversacion(v) { cabeceraDeConversacion = v; }, get controlesDerechos() { return controlesDerechos; }, set controlesDerechos(v) { controlesDerechos = v; }, get controlesIzquierdos() { return controlesIzquierdos; }, set controlesIzquierdos(v) { controlesIzquierdos = v; }, get proyectoDeLaVista() { return proyectoDeLaVista; } });
  const { tareasEnVentanas, proyectoDePestana, sesionesConPestana, agentesEnUso, pedidas, esperandoFila, cambiarEscritorio, carpetaDelEscritorio, asentarEscritorio, reloadSpaces, senalDe, claveDelHilo, claveAbierta, drafts, borrador, input, setInput, navigateMentionHistory, sourceIds, excludedSourceIds, archivos, setArchivos, agregarArchivos, adjuntas, materialPendiente, contexto, composer, agents, agent, superficies, superficie, catalogos, models, modelosParaAgentes, model, effort, modo, modos, skills, cliCommands, sideCommand, threads, hilos, hiloAbierto, msgs, cargandoHilo, origenes, apagadas, machineWaits, traspasos, conAntiguos, conRecientes, estadoAntiguos, colaSuelta, leerTarea, cargarAntiguos, soltarHilo, avisar, loadResult, soltarPestanaGuardada } = createDeskStrip({ abrirSesion: (proyecto, id, activar, propagateError) => abrirSesion(proyecto, id, activar, propagateError), activarPestana: (p) => activarPestana(p), activeSpace, adjuntosEn, attention, composerMachine: () => composerMachine(), connected, createComposerStore, createDraftsStore, createThreadsStore, deLaTarea: (id) => deLaTarea(id), escritorio, filaDe: (id) => filaDe(id), grupos, hablandoCon, irAlBlanco: (enProyecto) => irAlBlanco(enProyecto), get liveThreads() { return liveThreads; }, loadWindowThreads: (skip) => loadWindowThreads(skip), machines, modoInicial, modoRecordado, recordarModo, naciendo, olvidarPestana: (session) => olvidarPestana(session), paneles, pegadasEn, pestanaActiva, pestanas, project, projectList, refreshSessions: (proyectos) => refreshSessions(proyectos), get serviceStream() { return serviceStream; }, sesiones, sessionId, setEscritorio, setProyectoAbierto, setSpaces, spaces, taskSources, topState, vivas: () => vivas(), withLastAnswer, workspaceActivo, workspaceContext, workspaceMode, });
  const { aviso, setAviso, deletingSpace, setDeletingSpace, createSpace, renameSpace, removeFromActiveSpace, moveToSpace, spaceDeleted } = createSpaceOps({ abrirSesion: (proyecto, id, activar, propagateError) => abrirSesion(proyecto, id, activar, propagateError), activeSpace, cambiarEscritorio, catalog: spaceCatalog, deLaTarea: (id) => deLaTarea(id), escritorio, grupos, machineOf: (id) => machineOf(id), refreshSessions: (proyectos) => refreshSessions(proyectos), reloadSpaces, setBuscando, setError, setSpaces, soltarPestanaGuardada, spaces, workspaceActivo });

  let lifecycleRevision = 0;
  const { advanceTurn, alMargen, almacenDePreguntas, arrancando, busy, carpetasDeTerminal, cerrarAlMargen, cola, colaDe, comandosDeLaCola, conversationScope, desdeDeTurno, detenidos, editando, enFondo, engineCanDispatch, esDeLaAbierta, esDelWorkspaceAbierto, esperaMaquinaEn, finishedTurns, folder, handoff, handoffAt, injecting, lanzados, liveThreadKey, liveThreads, marcarQuieta, marcarViva, mentionSources, nacenConComando, pasarAlHilo, pendingStarts, permissionError, permissions, placeCandidates, preguntarAlMargen, queueBusy, recipientCandidates, refreshTaskCandidates, reintento, releerCola, respondiendoPermiso, resumeQueue, retenidaPorElMotor, rosterDelProyecto, setArrancando, setCarpetasDeTerminal, setDesdeDeTurno, setEnFondo, setFolder, setInjecting, setMentionSources, setPermissionError, setPermissions, setPreguntasAMedias, setReintento, setRespondiendoPermiso, setSettlingTurns, setSinSteer, setTerminales, setVentana, setVivas, settlingTurns, sinSteer, soltarPreguntas, stopping, taskCandidates, taskQueues, terminales, turnClosed, turnRevisions, turnStarted, ventana, vivas } = createThreadStream({ apagadas, claveAbierta, createConversationHandoff, createEngineQueue, createTaskQueues, deLaTarea, filaDe, input, leerTarea, loadResult, machineName, machineOf, machineWaits, machineWakes, machines, opcionesDeLaTarea, pestanas, project, projectList, sesiones, sessionId, setInput, tareaDelRiel, threads, watchHandlerStatuses, watchProfiles, workspaceActivo, workspaceContext, get enviarFiltro() { return enviarFiltro; }, get lifecycleRevision() { return lifecycleRevision; }, set lifecycleRevision(v) { lifecycleRevision = v; }, get mandarElegido() { return mandarElegido; }, get reconcileActiveTurns() { return reconcileActiveTurns; } });
  const { abrirPantalla, abrirPlugin, activarPestana, cerrarPestanasYa, irAPestanaDe, irAVentanaVecina, mandarVentana, partirLaActiva, partirVentana, puedeSepararseDe, reabrirPestana } = createWindows({ carpetaDelEscritorio, drafts, filaDe, paginaDeAgente, paneles, pestanaActiva, pestanas, project, sessionId, setProyectoAbierto, soltarHilo, vivas, get abrirSesion() { return abrirSesion; }, get irAlBlanco() { return irAlBlanco; }, get olvidarPestana() { return olvidarPestana; } });
  registerBuiltInRailPlugins({
    openPlugin: (plugin) => {
      setHablandoCon(null);
      abrirPlugin(plugin);
    },
    activeTabId: pestanaActiva,
  });

  const { activityNotice, anadiendoCarpeta, carpetaDelProyecto, inicioDeCarpeta, setActivityNotice, setAnadiendoCarpeta, setInicioDeCarpeta, setSettings, settings, sidebar } = createThreadSide({ createSidebar, alta, archivosDeTarea, closeActiveTab: () => closeActiveTab(), irAPestanaDe, irAVentanaVecina, juntarLaActiva, llaveDeBorrador, nuevaSesion: (enProyecto) => nuevaSesion(enProyecto), partirLaActiva, project, projectList, reabrirPestana, sessionId, setBuscando, workspaceActivo });
  const { clonEnCurso, setClonEnCurso, cuentasTocadas, setCuentasTocadas, firmas, modelosEnVivo, esperando, preguntadas, sesionesConEstado, sessionLists, refreshSessions, carpetasDeTarea, refreshSessionsOnEvent, releerTrasHueco, previewDeAdjunto, miniaturaDeAdjunto, documentosEn, opcionesDeAdjunto, } = createCloneFolder({ attention, avisarDeLosArboles, claveDelHilo, colaSuelta, deLaTarea: (id) => deLaTarea(id), draftOptions, esperandoFila, grupos, hiloAbierto, hilos, leerTarea, loadResult, machines, msgs, naciendo, pedidas, pestanas, project, remoteChildScope, retoques, sesiones, sesionesConPestana, sessionId, setSesiones, unconfirmedOpen, vivas: () => vivas(), workspaceActivo, workspaceContext, });


  const { aplicar, attachmentsFor, grandesEn, loadingWorkspace, pegarImagen, recargarMaterial, refreshFolder, retryStartupRead, subirGrande } = createAttachments({ adjuntosEn, asentarEscritorio, asleep, composer, confirmContext, deLaTarea, documentosEn, draftOptions, drafts, enCache, enMaquina, escritorio, finishedTurns, grupos, guardarCache, handoff, hilos, machineName, machines, paneles, pegadasEn, pestanas, projectCatalog, refetchMachines, refreshSessions, sessionId, sessionLists, setAlta, setAviso, setBloqueo, setCuentasTocadas, setDesdeDeTurno, setDraftBases, setEnCache, setError, setEscritorio, setFolder, setMaterialError, setProject, setProjectReadError, setProyectoAbierto, setSesiones, setSessionId, setSettlingTurns, setSources, setSpaces, setStartupReadError, setTaskSourcesError, setVentana, setVivas, shellCache, taskQueues, threads, workspaceActivo, workspaceContext, get abrirSesion() { return abrirSesion; }, get lifecycleRevision() { return lifecycleRevision; }, set lifecycleRevision(v) { lifecycleRevision = v; }, get loadThread() { return loadThread; }, get loadWindowThreads() { return loadWindowThreads; }, get reconcileActiveTurns() { return reconcileActiveTurns; }, get soltarCola() { return soltarCola; } });

  openMessagingOnEmbedMount({
    openPlugin: (plugin) => { setHablandoCon(null); abrirPlugin(plugin); },
    workspaceReady: () => Boolean(workspaceActivo()) && !loadingWorkspace(),
  });

  const { applyPushed, settleTurn } = createAttachmentsMount({ advanceTurn, agent, aplicar, asleep, bloqueo, closeActiveTab: () => closeActiveTab(), composer, conversationScope, createBatchDelivery, enCache, finishedTurns, grupos, handoff, hilos, leerTarea, listaBasta, loadResult, marcarQuieta, pestanas, project, projectCatalog, recargarMaterial, reconciliar, refreshSessions, sessionId, setBloqueo, setEnCache, setEnFondo, setPermissions, setSesiones, setSettings, setSettlingTurns, setStartupReadError, soltarHilo, tareaDelRiel, taskQueues, threads, turnRevisions, vivas, workspaceContext, get mandarElegido() { return mandarElegido; }, get releerProyectos() { return releerProyectos; }, get releerUna() { return releerUna; }, get soltarTerminal() { return soltarTerminal; } });
  let serviceListenersReady: Promise<unknown> = Promise.resolve();
  const { enviarFiltro, reconcileActiveTurns, reconcileSoon, releerUna, serviceStream } = createResync({ applyPushed, asleep, conversationScope, createServiceStream, esDeLaAbierta, handoff, leerTarea, liveThreads, loadResult, machines, marcarViva, pendingStarts, pestanas, project, recargarMaterial, releerTrasHueco, sesionesConPestana, sessionId, setConnectionError, setDesdeDeTurno, setEnFondo, setError, setPermissions, settleTurn, settlingTurns, soltarVistasHuerfanas, subtasks: archivosDeTarea.activeSubtasks, tareaDelRiel, terminales, threads, vivas, workspaceActivo, workspaceContext, get lifecycleRevision() { return lifecycleRevision; }, set lifecycleRevision(v) { lifecycleRevision = v; }, get ponerTerminal() { return ponerTerminal; }, get reponerGates() { return reponerGates; }, get serviceListenersReady() { return serviceListenersReady; }, set serviceListenersReady(v) { serviceListenersReady = v; } });

  const { alEventoDeChat } = createChatEvents({ advanceTurn, agent, avisarDeLosArboles, carpetasDeTarea, cola, composer, conversationScope, editando, enFondo, enviarFiltro, esDelWorkspaceAbierto, filaDe, finishedTurns, firmas, handoff, liveThreadKey, liveThreads, marcarViva, modelosEnVivo, noteMcpSignIn, pendingStarts, permissions, refreshSessionsOnEvent, reintento, releerCola, releerUna, sessionId, setEnFondo, setPermissionError, setPermissions, setReintento, setSettlingTurns, settleTurn, threads, turnClosed, turnStarted, workspaceActivo, get alComando() { return alComando; }, get gateSeq() { return gateSeq; }, set gateSeq(v) { gateSeq = v; }, get mandarAhora() { return mandarAhora; }, get permissionReads() { return permissionReads; }, get reponerGates() { return reponerGates; } });

  createServiceListeners({ agent, alEventoDeChat, aplicar, carpetasDeTarea, composer, esDeLaAbierta, esDelWorkspaceAbierto, filaDe, grupos, input, leerTarea, loadResult, pestanas, project, projectCatalog, reconcileSoon, refreshSessions, refreshSessionsOnEvent, refreshTaskCandidates, releerTrasHueco, reloadSpaces, sessionId, setCuentasTocadas, setError, setProjectReadError, setStartupReadError, setVentana, threads, vivas, workspaceActivo, workspaceContext, get abrirEnlace() { return abrirEnlace; }, get abrirRuta() { return abrirRuta; }, get abrirSesion() { return abrirSesion; }, get mandarTexto() { return mandarTexto; }, get serviceListenersReady() { return serviceListenersReady; }, set serviceListenersReady(v) { serviceListenersReady = v; } });

  const { alComando, ponerTerminal, porContestar, quitarDeLaCola, responderPermiso, setPorContestar, soltarTerminal } = createResyncCommands({ advanceTurn, cola, comandosDeLaCola, detenidos, engineCanDispatch, finishedTurns, lanzados, marcarViva, opcionesDeLaTarea, pendingStarts, retenidaPorElMotor, sessionId, setCarpetasDeTerminal, setPermissionError, setPermissions, setRespondiendoPermiso, setSettlingTurns, setTerminales, settleTurn, superficies, taskQueues, terminales, threads, workspaceActivo, get adoptarComando() { return adoptarComando; }, get contestarALaTerminal() { return contestarALaTerminal; }, get pendientesDe() { return pendientesDe; }, get reanudarCola() { return reanudarCola; }, get reponerGates() { return reponerGates; } });
  const { abrirConComando, adoptarComando, composerMachine, contestarALaTerminal, detener, ejecutarComando, enviarDeLaCola, mandarCola, mandarElegido, razonDeLaCola, teclearAlComando } = createShellCommand({ DEFAULT_PERMISSION_MODE_EVENT, agent, agents, busy, carpetasDeTerminal, claveAbierta, cola, comandosDeLaCola, composer, conversationScope, deLaTarea, draftBases, draftMachine, draftOptions, effort, enCache, engineCanDispatch, escritorio, esperando, grupos, hablandoCon, handoff, handoffAt, injecting, lanzados, machineOf, machines, marcarQuieta, marcarViva, model, modo, nacenConComando, pendingStarts, pestanas, ponerTerminal, project, projectCatalog, quitarDeLaCola, refreshFolder, refreshSessions, retenidaPorElMotor, retirarNaciendo, sesiones, sessionId, setArrancando, setHablandoCon, setInjecting, setPermissionError, setPorContestar, setSessionId, setTerminales, settleTurn, settlingTurns, soltarTerminal, stopping, taskQueues, taskSpaceCreate: spaceCatalog.taskCreation, terminales, threads, vivas, workspaceActivo, workspaceContext, get adoptarNacida() { return adoptarNacida; }, get configDeLaSesion() { return configDeLaSesion; }, get detenerYEnviar() { return detenerYEnviar; }, get enviar() { return enviar; }, get lifecycleRevision() { return lifecycleRevision; }, set lifecycleRevision(v) { lifecycleRevision = v; }, get olvidarPestana() { return olvidarPestana; }, get pintarNaciendo() { return pintarNaciendo; }, get reanudarCola() { return reanudarCola; } });

  const { abrirBorradorDeAgente, requestedProfile, setRequestedProfile, cerrarAjustes, openAgentProfile, enLaMaquinaDelGrupo, nuevaSesion, irAlBlanco, closeActiveTab, cerrarPestana, cerrarPestanas, cierreSinGuardar, setCierreSinGuardar, } = createNewTask({ alta, arrancando, carpetaDelEscritorio, cerrarBorrador, cerrarPestanasYa, composer, drafts, enBorrador, hablandoCon, hablarConEncargado: (enProyecto, name) => hablarConEncargado(enProyecto, name), paneles, pedirElCampo, pestanaActiva, pestanas, project, proyectoDeNuevaTarea, restoreDraftConfiguration: () => restoreDraftConfiguration(), setAntesDelBorrador, setCuentasTocadas, setFolder, setHablandoCon, setProject, setProyectoAbierto, setRunOn, setSessionId, setSettings, settings, soltarCola: () => soltarCola(), soltarHilo, workspaceActivo, });

  const { elegirCarpetaDelWorkspace, releerProyectos, renombrarProyecto, abrirProyecto, adjuntarAlProyecto, quitarDelProyecto, carpetaEditable, borrarProyecto, elegirProyecto, soltarCola, abrirSesion, loadThread, loadWindowThreads, hablarConEncargado } = createContextSource({ abrirBorradorDeAgente, adjuntas, aplicar, cambiarEscritorio, cola, composer, deLaTarea, drafts, engineCanDispatch, escritorio, excludedSourceIds, filaDe, hilos, leerTarea, loadResult, nuevaSesion, open, paneles, pestanas, project, projectCatalog, proyectoAbierto, refreshFolder, refreshSessions, releerCola, reloadSpaces, sessionId, setError, setFolder, setHablandoCon, setMentionSources, setProject, setProjectReadError, setProyectoAbierto, setSessionId, setVentana, sourceIds, spaces, taskQueues, threads, workspaceActivo, workspaceContext, get restoreDraftConfiguration() { return restoreDraftConfiguration; }, get restoreSessionConfiguration() { return restoreSessionConfiguration; } });

  const { resolverCierre, setTraspasoPendiente, traspasoPendiente } = createDraftSend({ activarPestana, cerrarPestanasYa, cierreSinGuardar, claveAbierta, pestanas, sessionId, setCierreSinGuardar });


  /** Recoge la ventana activa en la de al lado. Es el atajo de deshacer. */
  function juntarLaActiva() {
    if (!paneles.join()) return;
    const id = paneles.activeTabAt(paneles.activeSite());
    const p = id ? pestanas.open().find((x) => x.id === id) : null;
    if (p) void activarPestana(p);
  }

  const { abrirEnlace, abrirPorRel, abrirRuta, abrirSitio, adjuntarFuente, archivoBorrado, archivoMovido, arrastrando, arrastrarPestana, arrastrarTarea, botonDeNuevaPestana, cambiarRama, cursor, deleteTarget, deleteTask, deletedTaskMembers, dirtyTaskFiles, donde, dropSide, editorDeletionLocked, etaparSesion, exportarChat, fijarSesion, forkDesde, marcaDe, materialTarget, moverSesion, quitarFuente, reatarVistaPrevia, renombrarSesion, setDeleteTarget, setDeletingEditors, tabDrag, taskMaterialOptions, tituloDePestana } = createTabDrag({ abrirBorradorDeAgente, abrirSesion, activarPestana, activeSpace, archivosDeTarea, cerrarPestana, claveAbierta, contextConfirmed, deLaTarea, draftBases, draftOptions, drafts, escritorio, filaDe, folder, irAlBlanco, nuevaSesion, opcionesDeLaTarea, paneles, pestanas, pestanasEnPantalla, project, projectCatalog, projectList, proyectoAbierto, readRevision, refreshSessions, retirarNaciendo, sesiones, sessionId, setError, setProject, setProyectoAbierto, setRetoques, setSesiones, setTaskSources, setTaskSourcesError, soltarHilo, sources, threads, workspaceActivo, workspaceContext, get maquinaDeLaVentana() { return maquinaDeLaVentana; }, get olvidarPestana() { return olvidarPestana; } });

  const { adoptarNacida, chooseEffort, configDeLaSesion, confirmarTraspaso, effortDelTurno, elegirModelo, elegirModo, pintarNaciendo, restoreDraftConfiguration, restoreSessionConfiguration, saveDraftConfiguration, situacionDeTraspaso } = createHandover({ agent, avisar, borrador, busy, claveAbierta, composer, deLaTarea, draftMachine, drafts, esChatDeAgente, escritorio, filaDe, machines, model, modo, notifyProfiles, opcionesDeLaTarea, paneles, permissions, pestanas, project, reatarVistaPrevia, responderPermiso, sessionId, setDraftBases, setError, setNaciendo, setTraspasoPendiente, threads, traspasoPendiente, traspasos, vivas, workspaceActivo, get mudarPestana() { return mudarPestana; }, get olvidarPestana() { return olvidarPestana; } });
  let gateSeq = 0;

  const { enviar, pendientesDe } = createSend({ adoptarNacida, advanceTurn, agents, apagadas, attachmentsFor, catalogos, claveAbierta, conversationScope, deLaTarea, draftBases, draftOptions, drafts, excludedSourceIds, filaDe, finishedTurns, firmas, grupos, hablandoCon, handoff, leerTarea, loadResult, machineWaits, machines, marcarQuieta, marcarViva, modelosEnVivo, opcionesDeLaTarea, pendingStarts, pestanas, pintarNaciendo, paneles, project, reconcileActiveTurns, refetchMachines, refreshSessions, retirarNaciendo, sessionId, setArrancando, setError, setHablandoCon, setSessionId, settleTurn, sourceIds, taskQueues, taskSources, taskSpaceCreate: spaceCatalog.taskCreation, threads, traspasos, workspaceActivo, workspaceContext, get carryModule() { return carryModule; }, get lifecycleRevision() { return lifecycleRevision; }, set lifecycleRevision(v) { lifecycleRevision = v; }, get olvidarPestana() { return olvidarPestana; } });

  const { abrirLlevarCarpeta, abrirTraer, cancelarPregunta, carryModule, despuesDeTraer, esRemota, hojaDeLlevar, mandar, maquinaDeLaVentana, permissionReads, reponerGates, responder, setHojaDeLlevar, traer } = createSendGates({ importCarry, abrirConComando, agent, archivos, attachmentsFor, borrador, busy, claveAbierta, cola, configDeLaSesion, deLaTarea, drafts, effortDelTurno, ejecutarComando, engineCanDispatch, enviar, escritorio, filaDe, input, leerTarea, machineName, machines, model, modo, msgs, nuevaSesion, opcionesDeLaTarea, pendientesDe, preguntarAlMargen, project, projectList, queueBusy, runOn, sessionId, setArchivos, setAviso, setError, setInput, setPermissions, setRunOn, sideCommand, soltarPreguntas, threads, vivas, workspaceActivo, workspaceContext, get encolar() { return encolar; }, get encolarYSoltar() { return encolarYSoltar; }, get gateSeq() { return gateSeq; }, set gateSeq(v) { gateSeq = v; } });

  const { detenerYEnviar, editarEncolado, encolar, encolarYSoltar, mandarAhora, mandarTexto, quitarEncolado, reanudarCola, reintentar } = createSendNow({ agent, attachmentsFor, cola, conversationScope, deLaTarea, drafts, effortDelTurno, enFondo, engineCanDispatch, enviar, escritorio, filaDe, handoff, handoffAt, hilos, injecting, mandar, model, modo, msgs, project, queueBusy, resumeQueue, sessionId, setDesdeDeTurno, setError, setInjecting, setSinSteer, sinSteer, taskQueues, threads, workspaceActivo });

  const { SelectorDeProyecto, botonDeArchivos, botonDelArbol, consumo, delegatedPanels, guardarLectura, lecturas, montadas, mudarPestana, muestra, nombreDeSeparar, olvidarPestana, proyectoDeLaVista, searchSurfaces, setDelegatedPanels, setSearchSurfaces, setThreadSearchTargets, threadSearchTargets, tiraDeLaVentana, vistaDe } = (createPanelDeChat<Usage, DelegatedPanelModel>)({ createUsage, EmptyContext, MachinePicker, ProjectPicker, TabStrip, activarPestana, actividadDeProyectos, agent, model, agents, archivosDeTarea, arrastrarPestana, botonDeNuevaPestana, busy, cargandoHilo, carpetaDelProyecto, celdaDe, cerrarBorrador, cerrarPestana, cerrarPestanas, composerProjects, contextConfirmed, contextRoot, cuentasTocadas, elegidosAqui, elegirCarpetaDelWorkspace, elegirProyecto, enBorrador, filaDe, hilos, llaveDeBorrador, mandarVentana, marcaDe, materialError, ocultarDelSelector, ocultosAqui, paginaDeAgente, paneles, permissions, pestanaDelanteEn, pestanas, pestanasDe, preguntadas, project, projectList, proyectoAbierto, reabrirPestana, recargarMaterial, recordarEleccion, setAnadiendoCarpeta, setDraftBases, setPreguntasAMedias, setReadRevision, setSettings, soltarPreguntas, sources, tapadoPorElProyecto, tareasActivas, tareasEnVentanas, taskSourcesError, vivas, vueltaDelBorrador, workspaceActivo });
  const { estadoDePanelDeChat } = createPanelDeChatState({ DEFAULT_PROFILE, abrirSesion, almacenDePreguntas, archivosDeTarea, attention, carpetaDelProyecto, cola, colaDe, composerProjects, createTaskWork, deLaTarea, deleteTask, esChatDeAgente, esperando, etaparSesion, fijarSesion, filaDe, fondoDelAgente, hablandoCon, hablarConEncargado, hilos, lecturas, llaveDeBorrador, machineOf, moverSesion, opcionesDeLaTarea, origenes, permissions, preguntadas, project, projectList, renombrarSesion, requestedProfile, senderTaskId, sesiones, sesionesConEstado, sessionId, setDelegatedPanels, setFondoDelAgente, setRequestedProfile, situacionDeTraspaso, tareaDelRiel, vistaDe, vivas, watchHandlerStatus, watchProfiles, workspaceActivo });
  const { perfilDePanelDeChat, ubicacionDePanelDeChat } = createPanelDeChatParts({ AgentProfile, TaskLocation, createFreeRouterConsent, folderIcon, abrirPantalla, abrirSesion, agent, apagadas, archivosDeTarea, busy, catalogos, composer, draftMachine, effort, estadoDePanelDeChat, filaDe, machineName, machineWakes, machines, paginaDeAgente, rememberedRunOn, saveDraftConfiguration, sessionId, superficies, workspaceActivo });
  const inlineDeps = { agent, configDeLaSesion, conversationScope, drafts, effort, enviar, escritorio, filaDe, handoff, hilos, loadThread, marcarQuieta, model, modo, reponerGates, vivas, workspaceContext };
  const { PanelDeChat } = createPanelDeChatCell({ grandesEn, subirGrande, CarryOriginLabel, CarryProgress, createFreeRouterConsent, renderAvatar, renderPdf, AgentPageTasks, BaseBranchPicker, RecentAgentChats, ResumeTask, SelectorDeProyecto, TaskFilesRow, abrirPorRel, abrirSesion, abrirTraer, adjuntarFuente, agent, agents, agregarArchivos, alMargen, anchoDeArchivos, anchoDelArbol, archivos, archivosDeTarea, arrancando, avisarDeLosArboles, borrador, bringHereLabel, busy, cambiarRama, canBringHere, cancelarPregunta, cargandoHilo, cargarAntiguos, carpetasDeTerminal, carryModule, carryOrigin, catalogos, cerrarAlMargen, chooseEffort, claveAbierta, cliCommands, cola, compacta, composer, conAntiguos, conRecientes, contexto, conversationScope, createdTasks, deleteTask, desdeDeTurno, detener, detenerYEnviar, displayName, documentosEn, draftBases, draftMachine, draftMachineOn, drafts, editarEncolado, effort, elegirModelo, elegirModo, enFondo, enviarDeLaCola, esRemota, esperaMaquinaEn, esperando, estadoAntiguos, estadoDePanelDeChat, etaparSesion, filaDe, forkDesde, guardarLectura, handoff, handoffAt, inlineDeps, injecting, input, machineOf, mandar, mandarCola, mandarTexto, materialPendiente, materialTarget, mentionSources, miniaturaDeAdjunto, model, models, modo, modos, moverSesion, navigateMentionHistory, opcionesDeAdjunto, paneles, pasarAlHilo, pegarImagen, perfilDePanelDeChat, permissionError, permissions, placeCandidates, porContestar, previewDeAdjunto, project, projectList, quitarEncolado, quitarFuente, razonDeLaCola, recipientCandidates, refreshFolder, refreshTaskCandidates, reintentar, reintento, renombrarSesion, responder, responderPermiso, respondiendoPermiso, rosterDelProyecto, saveDraftConfiguration, senderTaskId, sesionesConEstado, sessionId, setAnchoDeArchivos, setAnchoDelArbol, setArchivos, setDraftBases, setError, setHablandoCon, setInput, setSettings, setThreadSearchTargets, sideCommand, skills, superficie, tareaDelRiel, taskCandidates, taskMaterialOptions, taskQueues, taskSources, teclearAlComando, terminales, threadTitle, threads, traer, ubicacionDePanelDeChat, ventana, vivas });

  const { imagenDeVentana, veloDeVentana } = createWindowBackground({ fondoDelAgente, machineOf, workspaceActivo });
  const { toolbarForTask, toolbarForDraft } = createTaskToolbar({ agent, alta, archivosDeTarea, botonDeArchivos, botonDelArbol, carpetaDelProyecto, consumo, delegatedPanels, filaDe, llaveDeBorrador, model, muestra, paginaDeAgente, paneles, project, setSearchSurfaces, settings, threadSearchTargets, workspaceActivo });

  const { CeldasDeContenido } = createCeldasDeContenido({ PanelDeChat, abrirSesion, adjuntarAlProyecto, agent, agents, anchoDeArchivos, anchoDelArbol, archivosDeTarea, carpetaDelProyecto, carpetaEditable, celdaDe, cerrarPestanasYa, claveAbierta, compacta, consumo, deleteTask, draftBases, editorDeletionLocked, estiloDeLaCelda, etaparSesion, fijarSesion, hablarConEncargado, idsDeContenido, llaveDeBorrador, llevaTiraInterior, mandarVentana, materialPedido, modelosParaAgentes, moverSesion, nuevaSesion, paneles, permissions, pestanas, project, projectList, proyectoDeLaVista, quitarDelProyecto, renombrarSesion, sesionesConEstado, sessionId, setMaterialPedido, setSettings, sitiosEnBlanco, sources, tapadoPorElProyecto, vivas, workspaceActivo });

  const { CeldasDeTareas } = createCeldasDeTareas({ PanelDeChat, abrirSesion, agent, anchoDeArchivos, anchoDelArbol, archivoBorrado, archivoMovido, archivosDeTarea, arrastrando, celdaDe, compacta, consumo, cursor, delegatedPanels, donde, dropSide, editorDeletionLocked, estiloDeLaCelda, exportarChat, filaDe, llevaTiraInterior, mandarVentana, montadas, paneles, proyectoDePestana, searchSurfaces, setSettings, tapadoPorElProyecto, tareasEnVentanas, tituloDePestana, vivas, workspaceActivo });

  const { Conversacion } = createConversacion({ CeldasDeContenido, CeldasDeTareas, activarPestana, altosEnPantalla, anchosEnPantalla, arrastrarPestana, botonDeNuevaPestana, cerrarBorrador, cerrarPestana, cerrarPestanas, enBorrador, estiloDeLaCelda, filaDe, filasEnPantalla, llevaTiraInterior, mandarVentana, marcaDe, nombreDeSeparar, paginaDeAgente, paneles, partirVentana, permissions, pestanaDelanteEn, pestanas, pestanasDe, preguntadas, puedeSepararseDe, reabrirPestana, reservaDerechaDeTiras, reservaIzquierdaDeTiras, tapadoPorElProyecto, toolbarForDraft, toolbarForTask, ventanas, vivas, vueltaDelBorrador, get cabeceraDeConversacion() { return cabeceraDeConversacion; }, set cabeceraDeConversacion(v) { cabeceraDeConversacion = v; }, get controlesDerechos() { return controlesDerechos; }, set controlesDerechos(v) { controlesDerechos = v; }, get controlesIzquierdos() { return controlesIzquierdos; }, set controlesIzquierdos(v) { controlesIzquierdos = v; } });

  const { proyectosDelRiel, sesionesDelRiel, opcionesDeMover } = createRailSessions({ activeSpace, escritorio, multipleSpaces, permissions, projectList, remoteChildScope, sesiones, sesionesConEstado, spaces, vivas, });


  const { ColumnasDePrincipal } = createColumnasDePrincipal({ Conversacion, abrirLlevarCarpeta, abrirProyecto, abrirSesion, abrirSitio, abrirTraer, activeSpace, agent, agents, alta, arrastrando, arrastrarTarea, attention, bordeDeLaBarra, borrarProyecto, buscando, busy, cambiarEscritorio, clonEnCurso, consumo, createSpace, deleteTask, enCache, enLaMaquinaDelGrupo, escritorio, etaparSesion, fijarSesion, hablandoCon, hablarConEncargado, loadingWorkspace, medirBordeDeLaBarra, modelosParaAgentes, moveToSpace, moverSesion, multipleSpaces, nuevaSesion, opcionesDeMover, openAgentProfile, permissions, pestanaActiva, project, projectList, proyectoAbierto, proyectosDelRiel, removeFromActiveSpace, renameSpace, renombrarProyecto, renombrarSesion, senalDe, sesiones, sesionesConPestana, sesionesDelRiel, sessionId, setAlta, setAnadiendoCarpeta, setBuscando, setDeletingSpace, setHablandoCon, setInput, setSettings, sidebar, spaceOrder, spaces, tabDrag, tiraDeLaVentana, vivas, workspaceActivo, workspaceActual });

  const { Principal } = createPrincipal({ ColumnasDePrincipal, abrirSesion, activityNotice, agentesEnUso, agents, anadiendoCarpeta, archivos, attention, aviso, carryModule, cerrarAjustes, cierreSinGuardar, claveAbierta, confirmarTraspaso, connectionError, deleteTarget, deletedTaskMembers, deletingSpace, despuesDeTraer, dirtyTaskFiles, draftProjectError, errorVisible, escritorio, filaDe, hojaDeLlevar, imagenDeVentana, inicioDeCarpeta, mandar, modelosParaAgentes, nuevaSesion, openAgentProfile, paneles, pestanas, project, projectCatalog, projectList, projectReadError, proyectoAbierto, recargarMaterial, refreshSessions, reloadSpaces, resolverCierre, retryStartupRead, sesiones, sessionId, setActivityNotice, setAnadiendoCarpeta, setAviso, setCierreSinGuardar, setClonEnCurso, setDeleteTarget, setDeletingEditors, setDeletingSpace, setDraftProjectError, setError, setHojaDeLlevar, setInicioDeCarpeta, setProjectReadError, setReadRevision, setStartupReadError, setTraspasoPendiente, settings, spaceCatalog, spaceDeleted, spaces, startupReadError, traer, traspasoPendiente, veloDeVentana, ventanas, workspaceActivo });

  // **La ventana que no puede abrir estos datos no pinta la app,
  // la sustituye.** Un aviso encima dejaría debajo una app usable sobre la
  // carpeta que se acaba de negar a tocar. Ver `PantallaDeBloqueo`.
  return (
    <Show when={bloqueo()} fallback={<Principal />}>
      {(b) => <PantallaDeBloqueo frase={b()} />}
    </Show>
  );
}
