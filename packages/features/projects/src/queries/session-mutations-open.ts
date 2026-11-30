import type { Accessor, Setter } from "solid-js";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { prosaDe } from "../../../../ui/src/Failure.tsx";
import { t } from "../../../../ui/src/lib/i18n.ts";
import { carpetasDelEscritorio, type Space } from "../../../../ui/src/lib/spaces.ts";
import type { TaskArtifact } from "../../../../ui/src/lib/taskFiles.ts";
import type { ArbolEnTarea, Project, Source } from "../../../../ui/src/lib/model.ts";
import type { ChatExportado, DraftsStore, PanelsStore, TabsStore, TaskFilesStore, ViewerDrawerStore } from "../../../../ui/src/lib/project-block-types.ts";
import type { SessionRow } from "../screens/Sessions.tsx";

export type SessionMutationsOpenDeps = { abrirBorradorDeAgente: (enProyecto: string, name: string) => void; abrirSesion: (proyecto: string, id: string, activar?: string, propagateError?: boolean) => Promise<void>; activeSpace: Accessor<Space | null>; adjuntarFuente: (id: string) => Promise<void>; arbolesDe: (project: string, session: string) => Promise<ArbolEnTarea[]>; archivosDeTarea: TaskFilesStore; cerrarPestana: (id: string) => void; contiene: (carpeta: string, absoluta: string) => boolean; deLaTarea: (id: string | null | undefined) => { headers: { "x-terminus-machine": string } } | undefined; drafts: DraftsStore; esDeCodigo: (kind: string) => boolean; filaDe: (id: string) => SessionRow | undefined; folder: Accessor<string | null>; llaveDeBorrador: (proyecto: string | undefined) => string; machineOf: (id: string | null | undefined) => { headers: { "x-terminus-machine": string } } | undefined; maquinaDeLaVentana: () => string; materialTarget: () => string; nuevaSesion: (enProyecto?: string) => void; paneles: PanelsStore; pestanas: TabsStore; project: Accessor<string>; projectList: Accessor<Project[]>; quitarFuente: (id: string) => Promise<void>; sesiones: Accessor<Record<string, SessionRow[]>>; sessionId: Accessor<string | null>; setError: Setter<string | null>; setRunOn: (workspace: string | null, id: string | null) => void; taskMaterialOptions: () => { headers: Record<string, string> } | undefined; ubicar: (arboles: readonly ArbolEnTarea[], absoluta: string) => { arbol: ArbolEnTarea; rel: string } | null; viewerDrawer: ViewerDrawerStore; workspaceActivo: Accessor<string | null>; };

export function createSessionMutationOpen(deps: SessionMutationsOpenDeps) {
  const maquinaDeLaVentana = () => deps.maquinaDeLaVentana();
  const adjuntarFuente = (id: string) => deps.adjuntarFuente(id);
  const quitarFuente = (id: string) => deps.quitarFuente(id);
  const materialTarget = () => deps.materialTarget();
  const taskMaterialOptions = () => deps.taskMaterialOptions();

  const { abrirBorradorDeAgente, abrirSesion, activeSpace, arbolesDe, archivosDeTarea, cerrarPestana, contiene, deLaTarea, drafts, esDeCodigo, filaDe, folder, llaveDeBorrador, machineOf, nuevaSesion, paneles, pestanas, project, projectList, sesiones, sessionId, setError, setRunOn, ubicar, viewerDrawer, workspaceActivo } = deps;

  /**
   * Cambiar la rama de una fuente sustituyéndola: su identidad incluye la
   * rama (`context::repo_identity`), otra rama es otra fuente. La nueva entra
   * antes de que salga la anterior: un fallo de `add_repo_url` deja las dos,
   * y se ve.
   */
  const cambiarRama = async (fuente: Source, rama: string) => {
    if (fuente.kind !== "git" || fuente.branch === rama) return;
    const target = materialTarget();
    if (sessionId() && !taskMaterialOptions()) throw { what: t("projects.context.task_unavailable") };
    const machine = sessionId() ? filaDe(sessionId()!)?.machine : null;
    const options = machine ? { headers: { "x-terminus-machine": machine } } : taskMaterialOptions();
    const nueva = await callEngine<{ id: string }>("add_repo_url", {
      cloneUrl: fuente.location,
      branch: rama,
    }, options);
    if (target !== materialTarget()) throw { what: t("projects.context.target_changed") };
    await adjuntarFuente(nueva.id);
    if (target !== materialTarget()) throw { what: t("projects.context.target_changed") };
    await quitarFuente(fuente.id);
    window.dispatchEvent(new CustomEvent("harness:sources"));
  };

  /** Abre un artefacto en el panel lateral de la tarea (ArtifactDrawer). */
  function abrirArtefacto(
    rel: string,
    path: string,
    kind: TaskArtifact["kind"] = "output",
    codigo = false,
  ) {
    const id = sessionId();
    if (!id) return;
    archivosDeTarea.openArtifact(id, {
      project: project(),
      session: id,
      rel,
      path,
      kind,
      ...(codigo ? { codigo } : {}),
    });
  }

  /**
   * Un archivo por su ruta absoluta. Dentro de un repositorio de la tarea abre
   * en su árbol, donde se escribe; fuera de todo árbol, en una tarea de código
   * se lee en la vista de código y en una documental como documento.
   */
  async function abrirRuta(path: string, rel = path.replaceAll("\\", "/")) {
    const id = sessionId();
    if (!id) return;
    const arboles = await arbolesDe(project(), id).catch(() => []);
    // Abrir después del await en otra tarea pondría esta ruta, editable, en el repositorio de aquella.
    if (sessionId() !== id) return;
    const dentro = ubicar(arboles, path);
    if (dentro && esDeCodigo(dentro.arbol.kind)) {
      return abrirArchivo(dentro.arbol.key, dentro.rel, false);
    }
    const f = folder();
    const enLaTarea = Boolean(dentro) || (f !== null && contiene(f, path));
    abrirArtefacto(
      rel,
      path,
      enLaTarea ? "output" : "external",
      !dentro && arboles.some((a) => esDeCodigo(a.kind)),
    );
  }

  /** Un archivo del árbol de código en el panel de archivos de la tarea o borrador. */
  function abrirArchivo(arbol: string, ruta: string, cambiado: boolean) {
    const key = sessionId() || llaveDeBorrador(project());
    if (!key) return;
    archivosDeTarea.open(key, { tree: arbol, path: ruta, changes: cambiado });
  }

  function archivoMovido(session: string, arbol: string, desde: string, hasta: string) {
    archivosDeTarea.renamed(session, arbol, desde, hasta);
    paneles.renameTabs(pestanas.renameFiles(session, arbol, desde, hasta));
  }

  function archivoBorrado(session: string, arbol: string, ruta: string) {
    archivosDeTarea.removed(session, arbol, ruta);
    const fuera = pestanas
      .open()
      .filter(
        (p) =>
          p.clase === "archivo" &&
          p.session === session &&
          p.arbol === arbol &&
          (p.ruta === ruta || p.ruta.startsWith(`${ruta}/`)),
      );
    for (const p of fuera) cerrarPestana(p.id);
  }

  /**
   * Los archivos que se miraban antes del primer turno pasan a la tarea que ese
   * turno creó. La clave del árbol no se adivina: se pide al motor.
   */
  async function reatarVistaPrevia(proyecto: string, session: string) {
    const draftKey = llaveDeBorrador(proyecto);
    const draftTabs = draftKey ? archivosDeTarea.panel(draftKey).tabs.length > 0 : false;
    const sueltas = pestanas
      .open()
      .some((p) => p.clase === "archivo" && p.session === "" && p.project === proyecto);
    if (!draftTabs && !sueltas) return;
    try {
      const arboles = await callEngine<ArbolEnTarea[]>("list_task_trees", {
        project: proyecto,
        session,
      }, deLaTarea(session));
      const arbol = arboles[0]?.key;
      if (!arbol) return;
      if (draftTabs) archivosDeTarea.attachPreview(draftKey, session, arbol);
      if (sueltas) paneles.renameTabs(pestanas.attachPreviewFiles(proyecto, session, arbol));
    } catch {
      // Sin clave de árbol las vistas previas se quedan en el commit del que nació la copia.
    }
  }

  /** Abre un enlace en el panel de visores junto a la conversación, o en el navegador del sistema. */
  async function abrirEnlace(url: string) {
    const activeViewer = viewerDrawer.activeItem();
    if (activeViewer?.kind === "site") {
      if (activeViewer.browser) {
        abrirNavegador(url);
        return;
      }
      viewerDrawer.openSite({ url, project: activeViewer.project, session: activeViewer.session, browser: false });
      return;
    }
    const sid = sessionId();
    if (sid) {
      viewerDrawer.openSite({ url, project: project(), session: sid, browser: false });
      return;
    }
    await callEngine("open_external", { target: url }).catch(() => {});
  }

  /** Abre un navegador libre en el panel lateral de visores. */
  function abrirNavegador(url = "") {
    viewerDrawer.openBrowser(url);
  }

  /**
   * Las carpetas que ofrece el «+» de la tira: las del riel de este espacio.
   * Se calcula aquí y no con `proyectosDelRiel`, que se declara después de
   * la cabecera que lo usa.
   */
  const carpetasDelMas = () =>
    carpetasDelEscritorio(projectList(), activeSpace(), sesiones()).map((p) => ({
      id: p.id,
      name: p.name,
    }));

  async function abrirSitio(url: string, proyecto: string, session: string) {
    if (session) await abrirSesion(proyecto, session);
    viewerDrawer.openSite({ url, project: proyecto, session, browser: false });
  }

  /**
   * Abrir lo que el hilo anunció, por su ruta. La absoluta se arma con la
   * carpeta de hoy y no se guarda en la transcripción: la carpeta de datos
   * se mueve, y una ruta escrita envejece sin avisar. Sin carpeta se abre
   * la columna en vez de un error.
   */
  function abrirPorRel(rel: string) {
    const f = folder();
    if (!f) {
      return;
    }
    // El separador es el de la carpeta: `rel` viaja con barras normales.
    const sep = f.includes("\\") ? "\\" : "/";
    void abrirRuta(f + sep + rel.split("/").join(sep), rel);
  }

  /** El árbol recuenta por `harness:copia`, como al guardar un archivo desde su pestaña. */
  async function exportarChat(id: string, proyecto: string) {
    try {
      const salida = await callEngine<ChatExportado>("export_chat", { project: proyecto, id }, deLaTarea(id));
      abrirArtefacto(salida.rel, salida.path);
      window.dispatchEvent(new CustomEvent("harness:copia"));
    } catch (e) {
      setError(prosaDe(e));
    }
  }

  async function forkDesde(turno: string, mode: "full" | "focused", encargado: string | null) {
    const workspace = workspaceActivo();
    const id = sessionId();
    const proyecto = project();
    if (!id) return;
    const context = await callEngine<{
      path: string; last_prompt: string; last_reply: string;
      sources: string[]; excluded_sources: string[];
    }>("prepare_session_continuation", { project: proyecto, id, turno }, deLaTarea(id))
      .catch((e) => { throw prosaDe(e); });
    if (workspace !== workspaceActivo() || id !== sessionId() || proyecto !== project()) return;
    const prompt = mode === "full"
      ? t("chat.continuation.full_prompt", { path: context.path })
      : t("chat.continuation.focused_prompt", {
          path: context.path, prompt: context.last_prompt, reply: context.last_reply,
        });
    const machine = machineOf(id)?.headers["x-terminus-machine"] ?? maquinaDeLaVentana();
    setRunOn(workspace, machine);
    // Con agente, el borrador es el suyo, como al pulsar su fila en el riel:
    // la tarea nace con él y con el proveedor y modelo de su perfil.
    if (encargado) abrirBorradorDeAgente(proyecto, encargado);
    else nuevaSesion(proyecto);
    drafts.continueFrom(prompt, context.path, context.sources, context.excluded_sources);
  }
  return { cambiarRama, abrirRuta, archivoMovido, archivoBorrado, reatarVistaPrevia, abrirEnlace, abrirNavegador, carpetasDelMas, abrirSitio, abrirPorRel, exportarChat, forkDesde, };
}
