import { createEffect, on, onCleanup, type Accessor } from "solid-js";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { windowMachineOptions } from "../../../../host/src/machine.ts";
import { prosaDe } from "../../../../ui/src/Failure.tsx";
import { claveDeBorrador } from "../../../../ui/src/lib/taskDraft.ts";
import { chipModel as modeloDeSubtarea } from "../../../../ui/src/lib/tasks/surfaces.ts";
import type { ModoDePermiso, Project, Source } from "../../../../ui/src/lib/model.ts";
import type { ActiveViewStore, createComposerStore, createDraftsStore, createThreadsStore, Machine, Session } from "../../../../ui/src/lib/project-block-types.ts";
import type { WorkspaceStore } from "../screens/workspace-session.ts";
import type { SessionRow } from "../screens/Sessions.tsx";

const enMaquina = (machine: string | undefined) => (machine ? { headers: { "x-danil-machine": machine } } : undefined);

export type DeskStripDeps = {
  activeView: ActiveViewStore;
  attachmentMachineByPath: Map<string, string>;
  composerMachine: Accessor<string | null>;
  connected: Accessor<boolean>;
  createComposerStore: typeof createComposerStore;
  createDraftsStore: typeof createDraftsStore;
  createThreadsStore: typeof createThreadsStore;
  deLaTarea: (id: string | null | undefined) => { headers: { "x-danil-machine": string } } | undefined;
  grupos: Accessor<string[]>;
  hablandoCon: Accessor<{ project: string; name: string } | null>;
  irAlBlanco: (enProyecto?: string, agent?: string | null) => void;
  liveThreads: Set<string>;
  machines: Accessor<Machine[]>;
  modoInicial: (modos: ModoDePermiso[], recordado: string) => string;
  modoRecordado: () => string;
  recordarModo: (id: string) => void;
  naciendo: Accessor<{ project: string; row: SessionRow }[]>;
  olvidarTarea: (session: string) => void;
  pastedMachineByPath: Map<string, string>;
  /** Threads shown outside the open tab (split cells, delegated subtasks, pending permissions): the threads store never releases them. */
  protectedSessions?: () => Iterable<string>;
  project: Accessor<string>;
  projectList: Accessor<Project[]>;
  refreshSessions: (proyectos: string[]) => Promise<void>;
  serviceStream: { paged: () => boolean };
  sesiones: Accessor<Record<string, SessionRow[]>>;
  sessionId: Accessor<string | null>;
  taskSources: Accessor<Source[] | null>;
  vivas: Accessor<string[]>;
  withLastAnswer: <T>(machine: string | null, key: string, call: () => Promise<T>, scope?: string | null) => Promise<T>;
  peekLastAnswer?: <T>(machine: string | null, key: string, scope?: string | null) => T | undefined;
  workspaceActivo: Accessor<string | null>;
  workspaceContext: WorkspaceStore;
  workspaceMode: Accessor<string | null>;
};

export function createDeskStrip(deps: DeskStripDeps) {
  const irAlBlanco = (...a: Parameters<DeskStripDeps["irAlBlanco"]>) => deps.irAlBlanco(...a);
  const olvidarTarea = (...a: Parameters<DeskStripDeps["olvidarTarea"]>) => deps.olvidarTarea(...a);
  const refreshSessions = (...a: Parameters<DeskStripDeps["refreshSessions"]>) => deps.refreshSessions(...a);
  const composerMachine = () => deps.composerMachine(), vivas = () => deps.vivas();
  const serviceStream = { paged: () => deps.serviceStream.paged() };
  const liveThreads = { has: (key: string) => deps.liveThreads.has(key) } as Set<string>;

  const { activeView, attachmentMachineByPath, connected, createComposerStore, createDraftsStore, deLaTarea, grupos, hablandoCon, machines, modoInicial, modoRecordado, recordarModo, naciendo, pastedMachineByPath, peekLastAnswer, project, projectList, sesiones, sessionId, taskSources, withLastAnswer, workspaceActivo, workspaceContext, workspaceMode, createThreadsStore } = deps;

  /** Las tareas activas o recientes en el LRU: la lista viva las trae aunque estén archivadas. */
  const sesionesAbiertas = activeView.recentTaskIds;

  /** Los agentes de las tareas abiertas: Configuración abre desplegados sus proveedores. */
  const agentesEnUso = () => {
    const abiertas = new Set(sesionesAbiertas());
    const agentes = new Set<string>();
    for (const filas of Object.values(sesiones())) {
      for (const fila of filas) if (abiertas.has(fila.id)) agentes.add(fila.provider);
    }
    return [...agentes];
  };

  // Qué tareas viajaron en la última lectura de cada grupo: la que se abrió
  // después aún no tiene fila, y eso no dice que la tarea ya no exista.
  const pedidas = new Map<string, Set<string>>();
  const sinPedir = (id: string) => grupos().some((g) => !pedidas.get(g)?.has(id));
  const enLista = (id: string) =>
    naciendo().some((n) => n.row.id === id) ||
    Object.values(sesiones()).some((filas) => filas.some((r) => r.id === id));
  const esperandoFila = new Set<string>();
  function pedirFilasQueFaltan() {
    const faltan = sesionesAbiertas().filter((id) => !enLista(id) && sinPedir(id) && !esperandoFila.has(id));
    if (faltan.length === 0) return;
    for (const id of faltan) esperandoFila.add(id);
    void refreshSessions(grupos());
  }
  createEffect(
    on(
      sesionesAbiertas,
      () => {
        if (grupos().every((grupo) => grupo in sesiones())) pedirFilasQueFaltan();
      },
      { defer: true },
    ),
  );

  // Cuando el LRU suelta una tarea que no está contestando, libera su hilo y lecturas.
  // En una mudanza de workspace (`activeView.reset`), `threads.saveWorkspace`/`activateWorkspace`
  // ya gestionan qué hilos viven: soltar aquí borraría un hilo recién restaurado del workspace nuevo.
  let recentWorkspaceGeneration = workspaceContext.generation();
  createEffect(
    on(
      activeView.recentTasks,
      (actuales, previas) => {
        const generation = workspaceContext.generation();
        const switchedWorkspace = generation !== recentWorkspaceGeneration;
        recentWorkspaceGeneration = generation;
        if (!previas?.length) return;
        const presentes = new Set(actuales.map((entry) => entry.id));
        for (const entry of previas) {
          if (presentes.has(entry.id) || entry.id === sessionId()) continue;
          olvidarTarea(entry.id);
          if (!switchedWorkspace && !vivas().includes(entry.id)) soltarHilo(entry.id);
        }
      },
      { defer: true },
    ),
  );

  // Podar antes de cargar todos los grupos sacaría tareas válidas al arrancar.
  // Archivar o borrar la tarea activa deja la conversación en blanco.
  let vivasVistas = new Set<string>();
  createEffect(
    on([sesiones, grupos], ([lista, g]) => {
      if (!g.every((grupo) => grupo in lista)) return;
      const activaAntes = sessionId();
      const fuera: string[] = [];
      for (const id of sesionesAbiertas()) {
        const actual = activeView.taskProject(id);
        let encontrada: SessionRow | undefined = actual !== undefined ? lista[actual]?.find((r) => r.id === id) : undefined;
        let proyectoEncontrado: string | undefined = encontrada ? actual : undefined;
        if (!encontrada) {
          for (const [grupo, filas] of Object.entries(lista)) {
            const fila = filas.find((r) => r.id === id);
            if (fila) {
              encontrada = fila;
              proyectoEncontrado = grupo;
              break;
            }
          }
        }
        if (encontrada) {
          if (encontrada.archived === true && vivasVistas.has(id)) {
            fuera.push(id);
          } else if (proyectoEncontrado !== undefined && proyectoEncontrado !== actual) {
            activeView.moveTask(id, proyectoEncontrado);
          }
        } else if (!sinPedir(id) && !naciendo().some((n) => n.row.id === id)) {
          fuera.push(id);
        }
      }
      vivasVistas = new Set(
        Object.values(lista)
          .flat()
          .filter((r) => r.archived !== true)
          .map((r) => r.id),
      );
      pedirFilasQueFaltan();
      if (fuera.length > 0) {
        activeView.forgetTasks(fuera);
        for (const id of fuera) {
          soltarHilo(id);
          drafts.drop(id);
          olvidarTarea(id);
        }
        if (activaAntes !== null && fuera.includes(activaAntes)) {
          irAlBlanco(project());
        }
      }
    }),
  );

  const claveDelHilo = () => sessionId() ?? "";
  const claveAbierta = () => claveDeBorrador(sessionId(), project(), hablandoCon()?.project === project() ? hablandoCon()?.name : null);
  const drafts = createDraftsStore({
    key: claveAbierta, workspace: workspaceActivo, generation: workspaceContext.generation,
    project, projects: projectList, sources: taskSources,
    // Cada ruta se prepara donde está: lo pegado, en la máquina del turno; lo soltado o elegido, en esta computadora.
    prepareAttachments: async (paths, project) => {
      const workspace = workspaceActivo();
      const destination = deLaTarea(sessionId())?.headers["x-danil-machine"] ?? composerMachine();
      const remote = !!destination && machines().find((row) => row.id === destination)?.local !== true;
      const prepare = async (machine: string | undefined, group: string[]) => {
        const routed = enMaquina(machine) ?? windowMachineOptions();
        const options = { headers: { ...routed?.headers, ...(workspace ? { "x-danil-workspace": workspace } : {}) } };
        try {
          const prepared = await callEngine<string[]>("prepare_attachments", { project, paths: group }, options);
          if (machine) for (const path of prepared) attachmentMachineByPath.set(path, machine);
          return prepared;
        } catch (error) {
          // Sin workspace en esta computadora no hay dónde guardar la copia: sale desde donde está al mandar.
          if (machine || !routed || !remote) throw error;
          return group;
        }
      };
      const machinesOf = [...new Set(paths.map((path) => pastedMachineByPath.get(path)))];
      const groups = new Map(await Promise.all(machinesOf.map(async (machine) =>
        [machine, await prepare(machine, paths.filter((path) => pastedMachineByPath.get(path) === machine))] as const)));
      return paths.map((path) => groups.get(pastedMachineByPath.get(path))!.shift()!);
    },
  });
  onCleanup(drafts.dispose);
  const borrador = drafts.current;
  const input = drafts.input;
  const setInput = drafts.changeText;
  const navigateMentionHistory = drafts.history;
  const sourceIds = drafts.sourceIds;
  const excludedSourceIds = drafts.excludedSourceIds;
  const archivos = drafts.files;
  const setArchivos = drafts.replaceFiles;
  const agregarArchivos = drafts.addFiles;
  const adjuntas = drafts.attached;
  const materialPendiente = drafts.pendingMaterial;
  const contexto = drafts.context;

  const composer = createComposerStore({
    invoke: callEngine, withLastAnswer, peekLastAnswer,
    scope: { workspace: workspaceActivo, machine: () => composerMachine(),
      machineOn: () => {
        const targetId = composerMachine();
        const target = targetId ? machines().find((row) => row.id === targetId) : machines().find((row) => row.active) ?? machines()[0];
        return target?.on;
      },
      machineWakes: () => {
        const targetId = composerMachine();
        const target = targetId ? machines().find((row) => row.id === targetId) : machines().find((row) => row.active) ?? machines()[0];
        return Boolean(target && !target.on && target.wakes && target.connection !== "suspended");
      },
      connected, session: () => sessionId() },
    workspaceMode, draftConfiguration: () => borrador().configuration, modoInicial, modoRecordado, recordarModo,
  });
  const { agents, agent, superficies, superficie, catalogos, models, modelosParaAgentes,
    model, effort, modo, modos, skills, cliCommands, sideCommand } = composer;
  onCleanup(composer.dispose);
  const threads = createThreadsStore({
    scope: { workspace: workspaceActivo, generation: workspaceContext.generation, paged: () => serviceStream.paged() },
    activeSession: sessionId, project, invoke: callEngine, route: deLaTarea, liveThreads: () => liveThreads,
    machineOn: (machine) => machines().find((row) => row.id === machine)?.on,
    protectedSessions: () => deps.protectedSessions?.() ?? [],
  });
  onCleanup(threads.dispose);
  const hilos = threads.rows, hiloAbierto = threads.current, msgs = threads.messages, cargandoHilo = threads.loading;
  const origenes = threads.origins, apagadas = threads.offline, machineWaits = threads.machineWaits, traspasos = threads.handovers;
  const conAntiguos = threads.olderAvailable, conRecientes = threads.recentAvailable, estadoAntiguos = threads.olderStatus, colaSuelta = threads.recentTail;
  const leerTarea = threads.read, cargarAntiguos = threads.older, soltarHilo = threads.drop;
  function avisar(sesion: string) {
    return (e: unknown) => threads.appendLive(sesion, [{ role: "system", text: prosaDe(e), meta: "aviso" }]);
  }
  function loadResult(id: string, session: Session, clear: boolean, generation: number) {
    if (!threads.acceptSession(id, session, clear, generation)) return;
    drafts.invalidateProvider(id, session.provider);
    if (id === sessionId() && (session.subagent || session.parent)) composer.useProfile({ model: modeloDeSubtarea(session), effort: session.effort });
  }
  return { sesionesAbiertas, agentesEnUso, pedidas, esperandoFila, claveDelHilo, claveAbierta, drafts, borrador, input, setInput, navigateMentionHistory, sourceIds, excludedSourceIds, archivos, setArchivos, agregarArchivos, adjuntas, materialPendiente, contexto, composer, agents, agent, superficies, superficie, catalogos, models, modelosParaAgentes, model, effort, modo, modos, skills, cliCommands, sideCommand, threads, hilos, hiloAbierto, msgs, cargandoHilo, origenes, apagadas, machineWaits, traspasos, conAntiguos, conRecientes, estadoAntiguos, colaSuelta, leerTarea, cargarAntiguos, soltarHilo, avisar, loadResult };
}
