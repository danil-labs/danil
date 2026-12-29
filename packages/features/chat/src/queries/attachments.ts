
import { lista } from "../../../../ui/src/lib/format";
import { afterIdle, yieldToBrowser } from "../../../../ui/src/lib/idle";
import { t } from "../../../../ui/src/lib/i18n";
import { type Source } from "../../../../ui/src/lib/model";
import { type Frase } from "../../../../ui/src/lib/prose.ts";
import { NotMovable, attachmentsOn } from "./remoteAttachments";
import { shellCacheMatches } from "../../../../session/src/shellCache";
import { type ShellSnapshot } from "../../../../session/src/shellCache.ts";
import { displayWorkspaceContext } from "../../../../session/src/workspace-context.ts";
import { resolveRestorableLastTask } from "../../../../session/src/lastTask.ts";
import { displayWorkspaceSnapshot, callEngine, requestedWorkspaceSnapshot, workspaceSnapshotContext } from "../../../../engine-client/src/client.ts";
import { capabilities, isNoMachines } from "../../../../host/src/platform";
import { windowMachineOptions } from "../../../../host/src/machine.ts";
import { prosaDe } from "../../../../ui/src/Failure";
import { batch, createSignal, type Accessor, type Setter } from "solid-js";
import { createWorkspaceLoading } from "./workspace-loading.ts";
import { createLargeAttachments } from "./largeAttachments.ts";
import { createSameWorkspace } from "./same-workspace.ts";
import type { ComposerPort, ContextSourcePort, DraftsPort, MachinesPort, ProjectsPort, ScopedReadErrorSetter, SessionRow, Startup, WorkspaceContextPort, createThreadsStore } from "./types.ts";
import type { ActiveViewStore } from "../../../../ui/src/lib/activeView.ts";
import type { sessionRefresh } from "../../../../session/src/sessionRefresh.ts";
import type { createResync } from "./resync.ts";
import type { createThreadStream } from "./thread-stream.ts";
import type { Preview } from "../../../../ui/src/lib/preview.ts";


/** Lo que el bloque usaba del cuerpo de App. */
export type AttachmentsDeps = {
  abrirSesion: (proyecto: string, id: string, propagateError?: boolean) => Promise<void>;
  activeView: ActiveViewStore;
  adjuntosEn: Map<string, string>;
  asleep: (error: unknown) => boolean;
  composer: ComposerPort;
  confirmContext: (token: Parameters<WorkspaceContextPort["confirmContext"]>[0], root: string | null, listed: Source[]) => void;
  deLaTarea: (id: string | null | undefined) => { headers: { "x-danil-machine": string; }; } | undefined;
  documentosEn: (options: { headers: Record<string, string>; } | undefined) => boolean;
  draftOptions: () => { headers: { "x-danil-machine": string; }; } | undefined;
  drafts: DraftsPort;
  enCache: Accessor<boolean>;
  enMaquina: (machine: string | undefined) => { headers: { "x-danil-machine": string; }; } | undefined;
  finishedTurns: ReturnType<typeof createThreadStream>["finishedTurns"];
  pendingStarts: ReturnType<typeof createThreadStream>["pendingStarts"];
  setArrancando: ReturnType<typeof createThreadStream>["setArrancando"];
  grupos: Accessor<string[]>;
  guardarCache: { save(snapshot: ShellSnapshot): void; flush: () => void; cancel(): void; };
  handoff: ReturnType<typeof createThreadStream>["handoff"];
  lifecycleRevision: number;
  machineName: (id: string, local?: boolean) => string;
  machines: MachinesPort;
  pegadasEn: Map<string, string>;
  projectCatalog: ProjectsPort;
  reconcileActiveTurns: ReturnType<typeof createResync>["reconcileActiveTurns"];
  refetchMachines: () => Promise<void | never[]>;
  refreshSessions: (proyectos: string[]) => Promise<void>;
  sesiones: Accessor<Record<string, SessionRow[]>>;
  sessionId: Accessor<string | null>;
  sessionLists: ReturnType<typeof sessionRefresh>;
  setAlta: Setter<boolean>;
  setAviso: Setter<{ texto: string; boton?: string; ir?: () => void; } | null>;
  setBloqueo: Setter<Frase | null>;
  setCuentasTocadas: Setter<number>;
  setDesdeDeTurno: ReturnType<typeof createThreadStream>["setDesdeDeTurno"];
  setDraftBases: Setter<Record<string, string>>;
  setEnCache: Setter<boolean>;
  setError: Setter<string | null>;
  setFolder: ReturnType<typeof createThreadStream>["setFolder"];
  setMaterialError: Setter<string | null>;
  setProjectReadError: ScopedReadErrorSetter;
  setSesiones: Setter<Record<string, SessionRow[]>>;
  setSettlingTurns: ReturnType<typeof createThreadStream>["setSettlingTurns"];
  setSources: Setter<Source[]>;
  setStartupReadError: ScopedReadErrorSetter;
  setTaskSourcesError: Setter<string | null>;
  setVentana: ReturnType<typeof createThreadStream>["setVentana"];
  setVivas: ReturnType<typeof createThreadStream>["setVivas"];
  shellCache: ShellSnapshot | null;
  soltarCola: ContextSourcePort["soltarCola"];
  taskQueues: ReturnType<typeof createThreadStream>["taskQueues"];
  threads: ReturnType<typeof createThreadsStore>;
  workspaceActivo: Accessor<string | null>;
  workspaceContext: WorkspaceContextPort;
};

/** Movido tal cual de packages/shell/src/app/App.tsx (líneas 1724–2004, tarea 2.5). Lo que usaba del cuerpo de App llega por `deps`. */
export function createAttachments(deps: AttachmentsDeps) {
  const { activeView, adjuntosEn, asleep, composer, confirmContext, deLaTarea, documentosEn, draftOptions, drafts, enCache, enMaquina, finishedTurns, grupos, guardarCache, handoff, machineName, machines, pegadasEn, projectCatalog, refetchMachines, refreshSessions, sesiones, sessionId, sessionLists, pendingStarts, setAlta, setArrancando, setAviso, setBloqueo, setCuentasTocadas, setDesdeDeTurno, setDraftBases, setEnCache, setError, setFolder, setMaterialError, setProjectReadError, setSesiones, setSettlingTurns, setSources, setStartupReadError, setTaskSourcesError, setVentana, setVivas, shellCache, taskQueues, threads, workspaceActivo, workspaceContext } = deps;
  const abrirSesion: AttachmentsDeps["abrirSesion"] = (...a: Parameters<AttachmentsDeps["abrirSesion"]>) => deps.abrirSesion(...a);
  const reconcileActiveTurns: AttachmentsDeps["reconcileActiveTurns"] = (...a: Parameters<AttachmentsDeps["reconcileActiveTurns"]>) => deps.reconcileActiveTurns(...a);
  const soltarCola: AttachmentsDeps["soltarCola"] = (...a: Parameters<AttachmentsDeps["soltarCola"]>) => deps.soltarCola(...a);
  /**
   * Los adjuntos con las rutas de la máquina donde corre el turno. Un archivo
   * soltado o elegido se prepara en el motor de la ventana; una imagen pegada,
   * en la máquina del turno (`pegarImagen`). Lo que no está ya allá viaja
   * antes de mandar (`lib/remoteAttachments.ts`).
   */
  async function attachmentsFor(paths: string[], options: { headers: Record<string, string> } | undefined, proyecto: string): Promise<string[]> {
    const machine = options?.headers["x-danil-machine"];
    const local = (id: string | undefined) => !id || !!machines().find((x) => x.id === id)?.local;
    const alla = (path: string) => adjuntosEn.get(path) === machine || (local(adjuntosEn.get(path)) && local(machine));
    const documentos = documentosEn(options);
    const origen = (path: string) => enMaquina(adjuntosEn.get(path)) ?? windowMachineOptions();
    // Lo que se leyó de la cola de otra máquina ya trae rutas de allá: tras reabrir la ventana nadie lo recuerda.
    if (machine && !local(machine)) {
      const esta = (path: string, donde: typeof options) => callEngine<number>("file_size", { path }, donde).then(() => true, () => false);
      await Promise.all(paths.filter((path) => !adjuntosEn.has(path)).map(async (path) => {
        const aqui = windowMachineOptions();
        if (!(aqui && await esta(path, aqui)) && await esta(path, options)) adjuntosEn.set(path, machine);
      }));
    }
    try {
      const listas = await attachmentsOn(paths, alla, {
        documentos,
        read: (path) => callEngine<Preview>("preview_file", { path, rel: path }, origen(path)),
        save: (mime, datos, nombre) => {
          if (documentos) return callEngine<string>("guardar_adjunto", { mime, nombre: nombre ?? null, datos }, options);
          return callEngine<string>("guardar_imagen_pegada", { mime, datos }, options);
        },
        prepare: (saved) => callEngine<string[]>("prepare_attachments", { project: proyecto, paths: saved }, options),
        // Lo que no cabe en bytes va por partes si las dos máquinas saben (`attachment_url_v1`).
        large: grandesEn(options) ? (path) => llevarGrande(path, origen(path), options) : undefined,
      });
      if (machine) for (const path of listas) adjuntosEn.set(path, machine);
      return listas;
    } catch (e) {
      if (!(e instanceof NotMovable)) throw e;
      throw { what: t("chat.attachments.remote_unsupported", { names: lista(e.names), machine: machineName(machine ?? "local") }), detail: "remote_unsupported" };
    }
  }

  /** Los bytes ya están en la ventana: van directo a la máquina del turno, sin pasar por la miniatura de 4 MB. */
  async function pegarImagen(mime: string, datos: string, nombre?: string, targetSession?: string | null): Promise<string> {
    const abierta = targetSession !== undefined ? targetSession : sessionId();
    const opciones = abierta ? deLaTarea(abierta) : draftOptions();
    const ruta = documentosEn(opciones)
      ? await callEngine<string>("guardar_adjunto", { mime, nombre: nombre ?? null, datos }, opciones)
      : await callEngine<string>("guardar_imagen_pegada", { mime, datos }, opciones);
    const machine = opciones?.headers["x-danil-machine"];
    if (machine) pegadasEn.set(ruta, machine);
    return ruta;
  }

  const { grandesEn, llevarGrande, subirGrande } = createLargeAttachments({ deLaTarea, draftOptions, machines, pegadasEn, sessionId, workspaceActivo });

  // La carpeta de trabajo de la tarea: se abre afuera desde la cabecera y la
  // columna, y resuelve lo que el hilo anuncia por su ruta relativa
  // (`abrirPorRel`).
  async function refreshFolder(p: string, id: string) {
    try {
      setFolder(await callEngine<string>("session_folder", { project: p, id }, deLaTarea(id)));
    } catch {
      setFolder(null);
    }
  }

  // Vuelve a leer el material del workspace sin tocar lo que hay abierto: es
  // la mitad de `aplicar` que no es una mudanza. Traer un repositorio cambia
  // lo que el workspace tiene, no en qué workspace estás. Aquí un fallo no
  // vacía las listas, al revés que en `aplicar`: allá lo que quedara en
  // pantalla sería de otro cliente, aquí es de este.
  let startupRetryRequest = 0;
  async function retryStartupRead() {
    const generation = workspaceContext.generation();
    const workspace = workspaceActivo();
    const request = ++startupRetryRequest;
    const readToken = setStartupReadError.begin();
    const current = () => request === startupRetryRequest && generation === workspaceContext.generation() && workspace === workspaceActivo();
    try {
      const startup = await callEngine<Startup>("workspaces_startup");
      if (!current()) return;
      if (startup.bloqueo) { setBloqueo(startup.bloqueo); return; }
      if (workspace === null) await aplicar(startup);
      else if (startup.active === workspace) setStartupReadError.setFor(readToken, null);
    } catch (cause) {
      if (current() && !asleep(cause) && !isNoMachines()) setStartupReadError.setFor(readToken, prosaDe(cause));
    }
  }

  async function recargarMaterial() {
    const request = workspaceContext.beginMaterial();
    const workspace = workspaceActivo();
    if (!workspace) return;
    setMaterialError(null);
    if (isNoMachines()) {
      setProjectReadError(null);
      setSources([]);
      return;
    }
    const projectToken = setProjectReadError.begin();
    try {
      const arranque = await callEngine<Startup>("list_workspaces");
      if (!workspaceContext.currentMaterial(request)) return;
      const current = arranque.workspaces.find((w: { id: string }) => w.id === workspace);
      if (!current) throw { what: t("projects.context.unavailable"), detail: "context_unavailable" };
      const root = current.context_root;
      const [, fuentes] = await Promise.all([
        projectCatalog.changed().then(rows => {
          if (workspaceContext.currentMaterial(request)) {
            setProjectReadError.setFor(projectToken, null);
            setCatalogReady(true);
          }
          return rows;
        }),
        callEngine<Source[]>("list_sources"),
      ]);
      if (!workspaceContext.currentMaterial(request)) return;

      setSources(fuentes);
      confirmContext(request, root, fuentes);
    } catch (e) {
      if (!workspaceContext.currentMaterial(request) || asleep(e) || isNoMachines()) return;
      setMaterialError(prosaDe(e));
    }
  }

  // Deja la pantalla como la de este workspace, y solo la de este.

  // Cambiar de workspace no filtra una lista: cambia la carpeta en disco.
  // Lo que hay puesto —sesión, conversación, artefactos, consumo, cola,
  // material pendiente— es de otro cliente y no puede quedarse ni un
  // render: lo que se quede escribe en el cliente equivocado y sin verse.

  // La cola: el efecto que la guarda resuelve la carpeta por el workspace
  // activo, y una `colaDe` que nombre una tarea del anterior escribe un
  // `.cola.json` en `<workspace nuevo>/sessions/<tarea del viejo>/` —una
  // carpeta sin `session.json`, que `list_live_sessions` salta sin error.

  // El material pendiente (`sourceIds`): los chips desaparecen solos
  // —`conFuente` los cruza contra las fuentes del workspace nuevo—, pero
  // los ids seguirían viajando en el `send_message` siguiente, y
  // `projects::reach` se salta el que no conoce en silencio.

  // Los archivos del borrador, incluida la conversación exportada al
  // continuar una tarea en otra: es una ruta absoluta del workspace
  // anterior, y mandarla copia su contenido a la carpeta de la tarea
  // nueva.

  // Los tres van en `borradores` y se vacían todos. No vale para «cambió el
  // material»: traer un repositorio a mitad de una tarea por aquí cierra la
  // conversación y deja la anterior abandonada, sin error y sin aviso. Para
  // eso está `recargarMaterial`.

  let altaMostrada = false;
  const workspaceLoading = createWorkspaceLoading(() => workspaceContext.generation());
  const loadingWorkspace = workspaceLoading.loadingWorkspace;
  const [catalogReady, setCatalogReady] = createSignal(false);
  const mismo = createSameWorkspace({ composer, grupos, recargarMaterial, refetchMachines, refreshSessions, workspaceContext, reconcileActiveTurns: () => reconcileActiveTurns() });
  async function aplicar(a: Startup) {
    if (!requestedWorkspaceSnapshot(a)) return;
    const activo = a.workspaces.find((w: { id: string }) => w.id === a.active);
    // El mismo workspace (`classifyApply`: refresh/none) se relee sin mudar (`same-workspace.ts`).
    const startup = { ...a, context: workspaceSnapshotContext(a) };
    // Desk: la organización que llega al workspace abierto lo relee; la última tarea se guardó bajo ella.
    const llegaContexto = Boolean(capabilities().nativeWindow && startup.context && !displayWorkspaceContext());
    const kind = workspaceContext.classify(startup, { contextArrives: capabilities().nativeWindow });
    if (kind !== "switch") {
      const generation = workspaceContext.generation();
      const relectura = mismo.reaplicar(a, startup, kind);
      return llegaContexto ? relectura.then(() => { if (generation === workspaceContext.generation()) restaurarUltima(a.active); }) : relectura;
    }
    guardarCache.flush();
    // El alta se ofrece una vez. Con una sesión válida puede terminar sin
    // seleccionar un workspace, y el siguiente repaso deja abierto el riel.
    if (a.active === null && capabilities().localSetup && !altaMostrada) {
      altaMostrada = true;
      setAlta(true);
    }
    const transition = workspaceContext.beginTransition(startup);
  // La lengua es del workspace, y cambia al cambiar de cliente: eso es lo que
  // se pidió, no un efecto secundario. `null` hereda la de la máquina.
  // El tema de terminal sigue al workspace por lo mismo: es cómo se distingue
  // en qué cliente se está sin leer el nombre.
    mismo.mudanza(activo);
    threads.saveWorkspace(transition.previous);
    const generation = workspaceContext.generation();
    let desdeCache = false;
    batch(() => {
      displayWorkspaceSnapshot(a);
      sessionLists.reset();
      taskQueues.workspaceChanged();
      handoff.reset();
      workspaceContext.activate(transition);
      // «Ejecutar en» dice qué tiene cada máquina del workspace abierto: con otro, se relee.
      void refetchMachines();
      setDraftBases({});
      // El mismo workspace que la caché: sus filas se quedan hasta que lleguen las de verdad.
      desdeCache = enCache() && shellCacheMatches(shellCache, a.active);
      projectCatalog.workspaceChanged(desdeCache);
      setCatalogReady(desdeCache);
      if (!desdeCache) setEnCache(false);
      workspaceLoading.begin(desdeCache, a.active);
      setAviso(null);
      activeView.reset("");
      threads.activateWorkspace(a.active);
      setDesdeDeTurno({});
      drafts.reset();
      setVivas([]);
      setSettlingTurns([]);
      finishedTurns.clear();
      // El primer turno que salía en el otro workspace ya no libera esta ventana: su borrador quedaba «pensando».
      setArrancando(false);
      pendingStarts.clear();
      deps.lifecycleRevision++;
      setFolder(null);
      setVentana(null);
      if (!desdeCache) setSesiones({});
      soltarCola();
      drafts.replaceAttached([]);
      // Y las cuentas, que también son de este workspace: la franja de consumo las
      // lee una vez y se quedaría enseñando las del cliente anterior —nombre,
      // correo y cuánto le queda— sin que nada avise.
      setCuentasTocadas((n) => n + 1);
      // Con qué se puede trabajar es del workspace por lo mismo: la
      // credencial y el consentimiento cuelgan de él; el menú del otro
      // cliente ofrecería lo que este no tiene conectado.
      void composer.refreshSurfaces(true);
      setError(null);
      setMaterialError(null);
      setTaskSourcesError(null);
      setProjectReadError(null);
      setStartupReadError(null);
    });
    // Sin workspace no se pregunta por lo que cuelga de él: preguntarlo
    // devolvía «Todavía no hay ningún workspace», pintado como error rojo
    // encima del primer arranque —la app avisando de que falta lo que esa
    // misma pantalla está pidiendo.
    if (a.active === null) {
      setSources([]);
      workspaceLoading.finish(generation);
      return;
    }
    try {
      let cargaSesiones: Promise<void> | null = null;
      if (isNoMachines()) {
        setSources([]);
        setMaterialError(null);
        setProjectReadError(null);
      } else {
        // Con las carpetas de la caché, sus tareas se leen a la vez que la lista de carpetas.
        const primeras = desdeCache ? refreshSessions(grupos()) : null;
        try {
          // Las carpetas primero; las fuentes (el material para adjuntar) no las pinta el arranque: salen en
          // reposo (7b.5) y no retienen ni la lista de carpetas ni la lectura de tareas.
          // Las fuentes que no llegan (su máquina apagada, sin copia) dejan las de antes y no tumban las carpetas.
          void afterIdle().then(() => {
            if (generation !== workspaceContext.generation()) return null;
            return callEngine<Source[]>("list_sources").catch(() => null);
          }).then((fuentes) => {
            if (generation !== workspaceContext.generation() || !workspaceContext.currentMaterial(transition)) return;
            if (fuentes) {
              setSources(fuentes);
              confirmContext(transition, activo?.context_root ?? null, fuentes);
            } else if (!isNoMachines()) setMaterialError(t("projects.context.unavailable"));
          }).catch((e) => {
            // La raíz de contexto que no aparece entre las fuentes: lo mismo que cuando las fuentes salían con las carpetas.
            if (generation !== workspaceContext.generation() || !workspaceContext.currentMaterial(transition)) return;
            if (!asleep(e) && !isNoMachines()) {
              setSources([]);
              setMaterialError(prosaDe(e));
            }
          });
          await projectCatalog.refresh().then((rows) => {
            if (generation === workspaceContext.generation()) setCatalogReady(true);
            return rows;
          });
          if (generation !== workspaceContext.generation()) return;
        } catch (e) {
          if (generation !== workspaceContext.generation() || !workspaceContext.currentMaterial(transition)) return;
          // Una máquina dormida no es un fallo, pero el arranque sigue: sin salir
          // de la caché, la ventana se queda inerte con la foto de la vez anterior
          // y no restaura pestañas ni se entera de cuando la máquina enciende.
          if (!asleep(e) && !isNoMachines()) {
            setSources([]);
            setMaterialError(prosaDe(e));
          }
        }
        if (primeras) {
          // Si cambiaron las carpetas, `grupos` relee también las nuevas; esta lectura ya vale para las de siempre.
          await primeras;
          if (generation !== workspaceContext.generation()) return;
          setEnCache(false);
        } else {
          cargaSesiones = refreshSessions(grupos()).catch(() => undefined);
        }
      }
      if (cargaSesiones) {
        await cargaSesiones;
        if (generation !== workspaceContext.generation()) return;
      }
      workspaceLoading.finish(generation);
      // Terminar la carga pinta la barra lateral entera; reabrir la última tarea
      // monta la conversación y el compositor. En la misma tarea suman la tarea
      // larga del arranque: se cede el hilo entre las dos y el riel sale antes.
      await yieldToBrowser();
      if (generation !== workspaceContext.generation()) return;
      restaurarUltima(a.active);
      if (!isNoMachines()) await reconcileActiveTurns();
    } finally {
      workspaceLoading.finish(generation);
    }
  }
  // Reopen the last active task of this workspace when it still exists;
  // missing or archived tasks clear the stale entry and stay on the draft.
  function restaurarUltima(active: string | null) {
    if (isNoMachines() || !("" in sesiones())) return;
    const currentView = activeView.view();
    const untouchedDraft = currentView.kind === "draft" && !activeView.provisionalId() && !activeView.talkingTo() && sessionId() === null;
    if (!untouchedDraft) return;
    const restorable = resolveRestorableLastTask(active, sesiones());
    if (restorable) void abrirSesion(restorable.project, restorable.id);
  }
  return { aplicar, attachmentsFor, catalogReady, grandesEn, loadingWorkspace, pegarImagen, recargarMaterial, refreshFolder, retryStartupRead, subirGrande };
}
