import { aplicarLenguaDeWorkspace, t } from "../../../ui/src/lib/i18n";
import { type OpenTaskLinkDetail } from "../../../ui/src/lib/chat/links";
import { capabilities } from "../../../host/src/platform.ts";
import { hasNativeComputerUse, type KillSwitchFiredEvent, type KillSwitchStatus } from "../../../host/src/computerUse.ts";
import { listen } from "../../../host/src/serviceEvents.ts";
import type { CuaRuntimeState } from "../../../engine-client/src/computerUse.ts";
import { getComputerUseStore } from "../../../session/src/computer-use.ts";
import { openTaskLink, resolveTaskLinkTarget } from "./task-link.ts";
import { type ActiveViewStore } from "../../../ui/src/lib/activeView.ts";
import { type TaskFiles } from "../../../ui/src/lib/taskFiles.ts";
import { type UsageRecord, ventanaDe } from "../../../ui/src/lib/usage";
import { type Ventana } from "../../../ui/src/lib/usage.ts";
import { callShellEngine } from "../../../session/src/shell-queries.ts";
import { mountLoopbackLoginBridge } from "../../../engine-client/src/loopbackLogin.ts";
import { type createChatEvents as T_createChatEvents } from "../../../features/chat/src";
import { type ChatEvent, type PreguntaEvent, type SessionEvent } from "../../../features/chat/src/model/transcript";
import { type Session } from "../../../features/chat/src/model/transcript.ts";
import { avisarDeLosArboles } from "../../../features/code/src/queries/refresh";
import { asleep } from "../../../features/machines/src/queries/lastAnswer";
import { type createDeskStrip as T_createDeskStrip, type createWorkspaceSession as T_createWorkspaceSession } from "../../../features/projects/src";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions.tsx";
import { type WorkspaceStore } from "../../../features/projects/src/screens/workspace-session.ts";
import { type Startup } from "../../../features/settings/src/queries/workspaces-store";
import { prosaDe } from "../../../ui/src/Failure";
import { onCleanup, onMount, type Accessor, type Setter } from "solid-js";


/** Lo que el bloque usaba del cuerpo de App. */
export type ServiceListenersDeps = {
  abrirEnlace: (url: string) => Promise<void>;
  abrirRuta: (path: string, rel?: string) => Promise<void>;
  abrirSesion: (proyecto: string, id: string, propagateError?: boolean) => Promise<void>;
  activeView: ActiveViewStore;
  agent: Accessor<string>;
  alEventoDeChat: ReturnType<typeof T_createChatEvents>["alEventoDeChat"];
  aplicar: (a: Startup) => Promise<void>;
  archivosDeTarea: TaskFiles;
  carpetasDeTarea: (session: string, project?: string | null) => string[];
  composer: ReturnType<typeof T_createDeskStrip>["composer"];
  esDeLaAbierta: (session: string) => boolean;
  esDelWorkspaceAbierto: (ws?: string) => boolean;
  filaDe: (id: string) => SessionRow | undefined;
  grupos: Accessor<string[]>;
  input: () => string;
  leerTarea: (project: string, id: string, before?: number | null | undefined) => Promise<Session>;
  llaveDeBorrador: (project: string) => string;
  loadResult: (id: string, session: Session, clear: boolean, generation: number) => void;
  project: Accessor<string>;
  projectCatalog: ReturnType<typeof T_createWorkspaceSession>["projectCatalog"];
  reconcileSoon: () => void;
  refreshSessions: (proyectos: string[]) => Promise<void>;
  refreshSessionsOnEvent: (proyectos: string[]) => Promise<void>;
  refreshTaskCandidates: () => Promise<void>;
  releerTrasHueco: () => void;
  senderTaskId: (machine: string, task: string) => string;
  serviceListenersReady: Promise<unknown>;
  sesiones: Accessor<Record<string, SessionRow[]>>;
  sessionId: Accessor<string | null>;
  setCuentasTocadas: Setter<number>;
  setError: Setter<string | null>;
  setProjectReadError: ReturnType<typeof T_createWorkspaceSession>["setProjectReadError"];
  setStartupReadError: ReturnType<typeof T_createWorkspaceSession>["setStartupReadError"];
  setVentana: Setter<Ventana>;
  threads: ReturnType<typeof T_createDeskStrip>["threads"];
  vivas: Accessor<string[]>;
  workspaceActivo: Accessor<string | null>;
  workspaceContext: WorkspaceStore;
};

/** Movido tal cual de packages/shell/src/app/App.tsx (líneas 484–718, tarea 2.5). Lo que usaba del cuerpo de App llega por `deps`. */
export function createServiceListeners(deps: ServiceListenersDeps) {
  const { activeView, agent, alEventoDeChat, aplicar, archivosDeTarea, carpetasDeTarea, composer, esDeLaAbierta, esDelWorkspaceAbierto, filaDe, grupos, input, leerTarea, llaveDeBorrador, loadResult, project, projectCatalog, reconcileSoon, refreshSessions, refreshSessionsOnEvent, refreshTaskCandidates, releerTrasHueco, senderTaskId, sesiones, sessionId, setCuentasTocadas, setError, setProjectReadError, setStartupReadError, setVentana, threads, vivas, workspaceActivo, workspaceContext } = deps;
  const abrirEnlace: ServiceListenersDeps["abrirEnlace"] = (...a: Parameters<ServiceListenersDeps["abrirEnlace"]>) => deps.abrirEnlace(...a);
  const abrirRuta: ServiceListenersDeps["abrirRuta"] = (...a: Parameters<ServiceListenersDeps["abrirRuta"]>) => deps.abrirRuta(...a);
  const abrirSesion: ServiceListenersDeps["abrirSesion"] = (...a: Parameters<ServiceListenersDeps["abrirSesion"]>) => deps.abrirSesion(...a);
  onMount(() => {
    const chat = listen<ChatEvent>("chat", alEventoDeChat);
    onCleanup(() => void chat.then((f) => f()));

  // El agente preguntó algo. Llega por su propio evento y no por el del chat:
  // es estructura —opciones que se eligen—, no texto que se pinta. El nombre
  // va en inglés y los campos no, sin ser una inconsistencia: el nombre del
  // evento es una ruta entre dos procesos y los campos son el vocabulario ya
  // persistido en `session.json`.
    const question = listen<PreguntaEvent>("question", (e) => {
      const { workspace, session, turno, preguntas, request_id } = e.payload;
      // Con qué agente se contesta: el de ESA tarea, que puede no ser la
      // abierta. El historial lo sabe por fila; el selector solo sabe el de la
      // que se mira.
      const conAgente = filaDe(session)?.provider ?? (session === sessionId() ? agent() : undefined);
      threads.question(session, { turno, preguntas, questionRequestId: request_id, agent: conAgente }, workspace ?? workspaceActivo());
    });
    onCleanup(() => void question.then((f) => f()));

    // El consumo llega como dato y se conserva por turno. No entra a `msgs`:
    // una línea de tokens es diagnóstico, no una intervención en la conversación.
    const usageEv = listen<UsageRecord>("usage", (e) => {
      const rec = e.payload;
      // `UsageRecord` trae su workspace desde que existe: cada línea del
      // registro tiene que saber de dónde salió aunque se lea suelta.
      if (!esDeLaAbierta(rec.session) || !esDelWorkspaceAbierto(rec.workspace))
        return;
      setVentana(ventanaDe([rec]));
      composer.refreshCommands(agent());
    });
    onCleanup(() => void usageEv.then((f) => f()));

    // Instalar un agente lo deja usable aquí, no solo en la pantalla
    // donde se instaló. Esta lista se leía una vez en `onMount`: quien
    // conectaba una cuenta desde Ajustes veía ahí su consumo, y en el
    // chat el mismo agente seguía diciendo «no está instalado», con el
    // campo muerto hasta cerrar y volver a abrir la app.
    const agentsEv = listen("providers", () => {
      void composer.refreshProviders();
      // Y qué se puede usar, que es lo que decide el menú. Conectar una cuenta
      // desde Configuración añade una entrada aquí; desinstalar un CLI se la
      // lleva. Sin esto había que cerrar la app para verlo.
      void composer.refreshSurfaces(false);
    });
    onCleanup(() => void agentsEv.then((f) => f()));

    // Un plugin instalado o activado trae skills: sin esto sus comandos no se
    // reconoce hasta el siguiente turno.
    const pluginsEv = listen("integrations-changed", () => composer.refreshCommands(agent()));
    onCleanup(() => void pluginsEv.then((f) => f()));

    // Cambió qué cuenta va a correr: cambió qué se puede usar.
    // `surfaces::sin_cuenta` pregunta por la cuenta activa, y la sonda de
    // estado la quita en cuanto una deja de responder
    // (`accounts::account_status`). Sin escuchar esto, el selector sigue
    // ofreciendo un agente que ya no puede correr, y el turno muere
    // contra el guarda con un muro de texto.
    const cuentaEv = listen("account", () => {
      void composer.refreshSurfaces(false);
      // El reloj de cupo cambia la activa sin pasar por Configuración: sin esto la franja enseña la agotada.
      setCuentasTocadas((n) => n + 1);
    });
    onCleanup(() => void cuentaEv.then((f) => f()));
    onCleanup(mountLoopbackLoginBridge());
    // Un `localhost` o `danil://preview` del chat se abre en el panel de archivos o por túnel (`port_tunnel_v1`).
    let tunnelsDisposed = false;
    let stopTunnels: (() => void) | undefined;
    void import("../shell/chat-tunnels")
      .then((m) => {
        if (tunnelsDisposed) return;
        stopTunnels = m.mountChatTunnels({
          sessionId,
          workspaceActivo,
          archivosDeTarea,
          panelKeyForSession: () => sessionId() ?? (project() ? llaveDeBorrador(project()) : null),
        });
      })
      .catch((error) => {
        console.warn("[chat-tunnels] no se pudo cargar el módulo de túneles", error);
      });
    onCleanup(() => {
      tunnelsDisposed = true;
      stopTunnels?.();
    });

    // La otra ventana escribió en esta carpeta de datos: hay que releer,
    // igual que el `done` de un turno propio, con dos diferencias. Rust
    // ya descartó el eco (`sync::arrancar` compara la firma); y un turno
    // vivo AQUÍ manda —si esta ventana contesta esa misma tarea, releer
    // con `vaciarVivo` borraría `vivo` a media respuesta.

    // Lo que la ventana no puede pintar. Ver `abrirEnlace`.
    const sitioPedido = listen<string>("sitio-pedido", (e) => {
      void abrirEnlace(e.payload);
    });
    onCleanup(() => void sitioPedido.then((f) => f()));
    const enlaceDelChat = (e: Event) => {
      void abrirEnlace((e as CustomEvent<string>).detail);
    };
    window.addEventListener("harness:abrir-sitio", enlaceDelChat);
    onCleanup(() => window.removeEventListener("harness:abrir-sitio", enlaceDelChat));
    const localFileLink = (e: Event) => {
      const path = (e as CustomEvent<string>).detail;
      if (typeof path === "string") void abrirRuta(path);
    };
    window.addEventListener("harness:open-file", localFileLink);
    onCleanup(() => window.removeEventListener("harness:open-file", localFileLink));
    const taskLink = (e: Event) => {
      const target = (e as CustomEvent<OpenTaskLinkDetail>).detail;
      void openTaskLink(target, {
        activeWorkspace: workspaceActivo,
        resolveTarget: (detail) => resolveTaskLinkTarget(detail, {
          sessionsByFolder: sesiones(),
          panelIdFor: senderTaskId,
          windowMachineId: !capabilities().nativeWindow ? (capabilities().windowMachine?.()?.id ?? null) : null,
        }),
        readTask: leerTarea,
        openSession: abrirSesion,
        onOtherWorkspace: () => setError(t("markdown.link.other_workspace")),
        onError: (error) => setError(prosaDe(error)),
      });
    };
    window.addEventListener("harness:open-task-link", taskLink);
    onCleanup(() => window.removeEventListener("harness:open-task-link", taskLink));
    // Con proyecto lo avisa un gesto de `Sessions.tsx`; sin él, `cli-changed`.
    const tasksChanged = (event: Event) => {
      const project = (event as CustomEvent<{ project?: string } | null>).detail?.project;
      void (project !== undefined ? refreshSessions([project]) : refreshSessionsOnEvent(grupos()));
    };
    window.addEventListener("harness:tasks-changed", tasksChanged);
    onCleanup(() => window.removeEventListener("harness:tasks-changed", tasksChanged));
    // Otra máquina de la cuenta trajo una rebanada distinta (`features/machines/router.ts`): se relee solo eso.
    const machineSlices = (event: Event) => {
      const changes = (event as CustomEvent<{ changes?: string[] } | null>).detail?.changes ?? [];
      if (changes.includes("sessions")) {
        void refreshSessionsOnEvent(grupos());
        reconcileSoon();
      }
      if (changes.includes("mentions") && input().includes("@")) void refreshTaskCandidates();
      if (changes.includes("projects")) {
        const readToken = setProjectReadError.begin();
        void projectCatalog.changed().then(() => {
          setProjectReadError.setFor(readToken, null);
        }).catch(() => {});
      }
    };
    window.addEventListener("harness:machine-slices", machineSlices);
    onCleanup(() => window.removeEventListener("harness:machine-slices", machineSlices));
    // La otra mitad de la elección del enlace (`ui/Markdown.tsx`): sale al
    // navegador de la persona por una puerta más estrecha que la de dentro.
    // Ver `sites::abrible_fuera`.
    const enlaceFuera = (e: Event) => {
      void callShellEngine("site_open_external", {
        url: (e as CustomEvent<string>).detail,
      }).catch(() => {});
    };
    window.addEventListener("harness:abrir-fuera", enlaceFuera);
    onCleanup(() => window.removeEventListener("harness:abrir-fuera", enlaceFuera));

    const cliChanged = listen<{ workspace: string | null; command: string }>("cli-changed", (e) => {
      window.dispatchEvent(new CustomEvent("harness:workspace-name"));
      if (!esDelWorkspaceAbierto(e.payload.workspace ?? undefined)) return;
      const workspace = workspaceActivo();
      const projectToken = setProjectReadError.begin();
      void projectCatalog.changed().then(() => {
        setProjectReadError.setFor(projectToken, null);
      }).catch((error) => { if (!asleep(error)) setProjectReadError.setFor(projectToken, prosaDe(error)); });
      void composer.refreshSurfaces(false);
      setCuentasTocadas((n) => n + 1);
      window.dispatchEvent(new CustomEvent("harness:tasks-changed"));
      // El mismo aviso que dan `NewAgent.tsx` y `AgentProfile.tsx`: sin él, lo
      // creado o cambiado desde el CLI no sale en el riel hasta cambiar de carpeta.
      if (e.payload.command === "handler.create" || e.payload.command === "handler.update") {
        window.dispatchEvent(new CustomEvent("harness:encargados"));
        window.dispatchEvent(new CustomEvent("harness:profiles"));
      }
      if (e.payload.command === "config.set") {
        const modeGeneration = workspaceContext.generation();
        const startupToken = setStartupReadError.begin();
        void callShellEngine<Startup>("list_workspaces").then((startup) => {
          if (workspace !== workspaceActivo()) return;
          const current = startup.workspaces.find((w) => w.id === workspace);
          aplicarLenguaDeWorkspace(current?.lengua ?? null);
          workspaceContext.modeChanged(workspace, current?.default_permission_mode ?? null, modeGeneration);
          setStartupReadError.setFor(startupToken, null);
        }).catch((error) => { if (!asleep(error)) setStartupReadError.setFor(startupToken, prosaDe(error)); });
      }
    });
    onCleanup(() => void cliChanged.then((stop) => stop()));
    const cliOpen = listen<{ workspace: string; folder: string; task: string; operation: string; by_agent?: boolean }>("cli-open-task", (e) => {
      void (async () => {
        if (e.payload.workspace !== workspaceActivo()) {
          // Un agente que abre una tarea de otro workspace no se lleva a la
          // persona del que está mirando: lo pidió ella para lo suyo.
          if (e.payload.by_agent) {
            await callShellEngine("cli_task_opened", { operation: e.payload.operation, error: "workspace_not_shown" });
            return;
          }
          await callShellEngine("set_active_workspace", { id: e.payload.workspace });
          await aplicar(await callShellEngine<Startup>("list_workspaces"));
        }
        await abrirSesion(e.payload.folder, e.payload.task, true);
        const opened = sessionId() === e.payload.task && project() === e.payload.folder;
        await callShellEngine("cli_task_opened", { operation: e.payload.operation, error: opened ? null : "open_superseded" });
      })().catch((error) => {
        setError(prosaDe(error));
        void callShellEngine("cli_task_opened", { operation: e.payload.operation, error: prosaDe(error) }).catch(() => {});
      });
    });
    onCleanup(() => void cliOpen.then((stop) => stop()));

    const sourcesEv = listen<{ workspace?: string | null; source?: string; commit?: string }>("sources-updated", (e) => {
      if (!esDelWorkspaceAbierto(e.payload?.workspace ?? undefined)) return;
      window.dispatchEvent(new CustomEvent("harness:sources"));
    });
    onCleanup(() => void sourcesEv.then((stop) => stop()));

    const sesionEv = listen<SessionEvent>("session", (e) => {
      const generation = workspaceContext.generation();
      const { session, project, workspace } = e.payload;
      if (!esDelWorkspaceAbierto(workspace)) return;
      // El historial primero, y para todos: una tarea que la otra ventana
      // acaba de crear no está en ningún hilo de esta. Releer solo la abierta
      // la dejaría invisible hasta cambiar de proyecto. Su carpeta basta: el
      // aviso la trae, y releerlas todas esperaba a la más lenta.
      void refreshSessionsOnEvent(carpetasDeTarea(session, project));
      reconcileSoon();
      // La otra instancia escribió esa tarea: su árbol también pudo moverse.
      // Mismo motivo que en el cierre de turno.
      avisarDeLosArboles(session);
      if (vivas().includes(session)) return;
      if (esDeLaAbierta(session)) {
        void leerTarea(project, session)
          .then((s) => loadResult(session, s, true, generation))
          .catch(() => {});
        return;
      }
      const recentProject = activeView.taskProject(session);
      if (recentProject !== undefined)
        void leerTarea(recentProject, session)
          .then((s) => loadResult(session, s, true, generation))
          .catch(() => {});
    });
    onCleanup(() => void sesionEv.then((f) => f()));
    // Los eventos de otra máquina llegan por el relay, no por `service_poll`:
    // un hueco ahí se llevó sus `session` y el sondeo de esta ventana no lo ve.
    const trasHueco = () => {
      releerTrasHueco();
      if (hasNativeComputerUse()) void getComputerUseStore().refresh({ includeReadiness: false });
    };
    window.addEventListener("harness:service-gap", trasHueco);
    onCleanup(() => window.removeEventListener("harness:service-gap", trasHueco));
    const cuaStateEv = listen<CuaRuntimeState>("cua_state_changed", (e) => {
      if (hasNativeComputerUse()) getComputerUseStore().applyRuntimeEvent(e.payload);
    });
    onCleanup(() => void cuaStateEv.then((f) => f()));
    const cuaKillSwitchEv = listen<KillSwitchFiredEvent>("cua-killswitch-fired", (e) => {
      if (hasNativeComputerUse()) getComputerUseStore().applyKillSwitchFired(e.payload);
    });
    onCleanup(() => void cuaKillSwitchEv.then((f) => f()));
    const cuaKillSwitchStatusEv = listen<KillSwitchStatus>("cua-killswitch-status", (e) => {
      if (hasNativeComputerUse()) getComputerUseStore().setKillSwitch(e.payload);
    });
    onCleanup(() => void cuaKillSwitchStatusEv.then((f) => f()));
    const cuaFocusEv = listen<{ taskId?: string }>("cua-focus-task", (e) => {
      if (!hasNativeComputerUse()) return;
      const taskId = e.payload?.taskId;
      if (!taskId) return;
      const row = filaDe(taskId);
      if (row) void abrirSesion(row.folder ?? "", taskId);
    });
    onCleanup(() => void cuaFocusEv.then((f) => f()));
    if (hasNativeComputerUse()) {
      void getComputerUseStore().refresh({ includeReadiness: false });
    }
    deps.serviceListenersReady = Promise.all([chat, question, usageEv, agentsEv, cuentaEv, cliChanged, cliOpen, sourcesEv, sesionEv, cuaStateEv, cuaKillSwitchEv, cuaKillSwitchStatusEv, cuaFocusEv]);
  });
}
