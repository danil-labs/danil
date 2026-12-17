import type { PluginRailItem } from "../../../platform-client/src/extensions.ts";
import { groupCardOptions, providerMark } from "../../../ui/src/lib/tasks/index.ts";
import ChevronRight from "lucide-solid/icons/chevron-right";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { createMemo, type JSX, type Setter, Show } from "solid-js";
import { destinoEnVuelo } from "../../../ui/src/lib/drag";
import { t } from "../../../ui/src/lib/i18n";
import { carpetaDeTrabajo, carpetaFaltanteEnDisco, type Project } from "../../../ui/src/lib/model";
import { cn } from "../../../ui/src/lib/utils";
import { MarcaAgente } from "../../../ui/src/icons";
import { type ClonEnCurso, faseDeClon } from "../../../features/projects/src/screens/add-workdir-model";
import { AgentAvatar } from "../../../features/projects/src/screens/AgentAvatar";
import type { ModelChoices } from "../../../features/projects/src/screens/NewAgent";
import type { CreateFreeRouterConsent } from "../../../ui/src/lib/freeRouterConsent.ts";
import Sessions, { type SessionRow } from "../../../features/projects/src/screens/Sessions";
import type { Etapa } from "../../../features/projects/src/screens/TaskStage";
import { groupKey, groupLabel, type SidebarGroup } from "../../../ui/src/lib/sidebarView";
import ChatGroupHeader from "./ChatGroupHeader";
import type { TareasDelRiel } from "./sidebar-groups";
import type { AddWorkdirMode } from "../../../ui/src/lib/workdirKind";
import type { CreateWorkspaceProjectInput, WorkspaceProjectItem } from "./ProjectsSection";
import FolderGroupHeader from "./FolderGroupHeader";
import { Spinner } from "../../../ui/src/Spinner";
import { Pressable } from "../../../ui/src/Pressable";

export type { SessionRow };

/**
 * El rasgo que enciende la cabecera sobre la que se soltaría la tarea que va en
 * la mano. Solo agrupando por carpeta hay cabeceras que reciben tareas.
 */
const RECIBE_LA_TAREA = ["ring-2", "ring-primary"];

/** Clave de plegado en `historial.cerrados`: no vacía para «Chat» y compatible con ids previos. */
const CHAT_COLLAPSE_KEY = "folder:";
const collapseKey = (key: string, machine?: string) =>
  key === "" ? CHAT_COLLAPSE_KEY : machine ? `${key}@${machine}` : key;

export type SidebarProps = {
  projects: Project[];
  /** Por id de proyecto, no por nombre: un proyecto se renombra. */
  sessions: Record<string, SessionRow[]>;
  /** Si ya respondieron todas las carpetas consultadas del workspace (sin filtrar por espacio). */
  sessionsReady?: boolean;
  current: string | null;
  /** Las tareas que están contestando ahora mismo. */
  vivas: string[];
  /** Las tareas paradas esperando que apruebes una acción. */
  aprobando: string[];
  collapsed: boolean;
  onToggle: () => void;
  onPick: (project: string, id: string) => void;
  draggedTask?: string | null;
  dragFolder?: string | null;
  onDrag?: (project: string, row: SessionRow, event: PointerEvent) => void;
  onNew: () => void;
  /** Abre el diálogo para añadir una carpeta al espacio actual. */
  onAddProject?: () => void;
  onRenombrarProyecto: (id: string, name: string) => Promise<void> | void;
  onUbicarProyecto?: (id: string, defaultPath?: string | null) => Promise<void> | void;
  onBorrarProyecto: (id: string) => Promise<void> | void;
  /** Abre «Añadir un proyecto»; `inicio` salta a uno de sus caminos. */
  /** El clon que corre ahora mismo, si lo hay. Ver `projects/AddWorkdir.tsx`. */
  clon: ClonEnCurso | null;
  /** Devuelve el diálogo del clon, con su progreso y su cancelación. */
  onAbrirClon: () => void;
  /** Qué proyecto se está mirando en el panel principal, si alguno. */
  proyectoAbierto: string | null;
  /** La carpeta de «Nueva tarea» cuando eso es lo que se mira: su cabecera va marcada. */
  carpetaDelBorrador?: string | null;
  /**
   * Abre el proyecto en el panel principal: sus tareas y su contexto fijo.
   * `machine`, la del grupo partido por máquina (`""` es esta): lo que se empiece ahí corre en ella.
   */
  onAbrirProyecto: (id: string, machine?: string) => void;
  /** Lo que se ofrece como modelo por defecto al crear un agente. */
  modelos: ModelChoices;
  createFreeRouterConsent: CreateFreeRouterConsent;
  /**
   * Empezar una tarea dentro de ese proyecto, sin pasar por su vista. `""` es sin carpeta.
   * `machine`, la del grupo partido por máquina (`""` es esta): la tarea se lanza en ella.
   */
  onNuevaTareaEn: (id: string, machine?: string) => void;
  onDelete: (project: string, id: string, members?: number) => Promise<boolean | void> | boolean | void;
  onMove: (project: string, id: string, to: string) => void;
  onEtapa: (project: string, id: string, etapa: Etapa | null) => void;
  onRenombrar: (project: string, id: string, title: string) => Promise<boolean | void> | boolean | void;
  onPin?: (project: string, id: string, pinned: boolean) => void | Promise<void>;
  onSettings: (panel?: string) => void;
  /** Abre el chat con un agente de esa carpeta, como su fila de antes. */
  onHablarCon: (project: string, name: string) => void;
  onAgentProfile: (project: string, name: string) => void;
  /** Dónde se guarda la vista del riel: una por workspace (`sidebarViewKey`). */
  viewKey: string;
  /** El workspace abierto (id del motor): sus agentes de la cuenta completan los que la máquina aún no lista. */
  workspace?: string | null;
  cachedTasks?: boolean;
  /** Verdadero mientras se cambia de workspace sin caché y llegan proyectos, espacios y tareas. */
  loadingWorkspace?: boolean;
  /** «Traer a esta Mac» en el menú de una tarea de otra máquina; solo en el escritorio. */
  onBringHere?: (project: string, id: string) => void;
  /** «Llevar a otra máquina…» en el menú de una carpeta de git. */
  onCarryFolder?: (project: string, machine?: string) => void;
  workspaceName?: string | null;
  /** Etiqueta de la organización activa y su plan («Tu cuenta personal (Free)» o «Organización X (Plan)»). */
  organizationLabel?: string | null;
  sidebarExtra?: JSX.Element;
  searchOpen?: boolean;
  onSearch?: () => void;
  onAddWorkdir?: (mode: AddWorkdirMode) => void;
  /** Secciones del riel ocultas dinámicamente (p. ej. Plugins cuando la org no tiene entradas de riel). */
  hiddenSections?: readonly string[];
  pluginRailItems?: readonly PluginRailItem[];
  isPluginRailActive?: (item: PluginRailItem) => boolean;
  pluginRailBadge?: (item: PluginRailItem) => number;
  onOpenPluginRailItem?: (item: PluginRailItem) => void;
  selectedInboxAgentId?: string | null;
  onOpenInboxAgent?: (agentId: string, name: string) => void;
  workspaceProjects?: WorkspaceProjectItem[];
  workspaceProjectsLoading?: boolean;
  selectedWorkspaceProject?: string | null;
  onSelectWorkspaceProject?: (id: string) => void;
  onNewTaskInWorkspaceProject?: (id: string) => void;
  onCreateWorkspaceProject?: (input: CreateWorkspaceProjectInput) => void | Promise<void>;
  onUpdateWorkspaceProject?: (id: string, input: CreateWorkspaceProjectInput) => void | Promise<void>;
  onConfigureWorkspaceProject?: (id: string) => void;
  onArchiveWorkspaceProject?: (id: string) => void | Promise<void>;
  editingWorkspaceProject?: WorkspaceProjectItem | null;
  onCloseEditWorkspaceProject?: () => void;
  activeCoreView?: "terminal" | "browser" | null;
  onOpenTerminal?: () => void;
  onOpenBrowser?: () => void;
};

/** Las filas del riel: los tramos de tareas, su rótulo, el clon en curso y cada grupo. */
export function createFilas(
  props: SidebarProps,
  tareas: TareasDelRiel,
  riel: {
    setDesplegado: Setter<boolean>;
    setCreatingAgentIn: Setter<{ id: string; name: string } | null>;
    agentName?: (name: string) => string;
    iconOf?: (name: string) => string | null;
  },
) {
  const { cerrados, setCerrados, alternarGrupo, carpetaDe, nombreDe, relacionadas, nombreDeMaquina } = tareas;
  const { setDesplegado, setCreatingAgentIn } = riel;

  /**
   * A qué proyectos puede irse una tarea que hoy está en `de`.
   *
   * **Sacarla de todos no está aquí**, aunque el backend lo trate como un
   * destino más (`to` vacío): en el menú es una acción y no un sitio, y
   * mezclarla con los nombres de proyecto la hacía leerse como uno.
   */
  const destinos = (de: string) =>
    props.projects
      .filter((p) => p.id !== de && !carpetaFaltanteEnDisco(p))
      .map((p) => ({ id: p.id, name: p.name }));

  /**
   * Un tramo de la lista: las tareas de varias carpetas en una sola lista.
   *
   * **Es un componente y no una variable con JSX.** La lista se pinta en dos
   * sitios —expandida y en el desplegable—; una variable contendría un solo
   * nodo del DOM y colocarlo dos veces lo movería del primero al segundo.
   */
  const Historial = (p: { filas: SessionRow[]; sinCarpeta?: boolean; sinMaquina?: boolean }) => (
    <Sessions sidebar gitManaged
      draggedTask={props.draggedTask}
      hideFolder={p.sinCarpeta}
      hideMachine={p.sinMaquina}
      sessions={p.filas}
      relatedSessions={relacionadas()}
      groupByAuthor={false}
      current={props.current}
      vivas={props.vivas}
      aprobando={props.aprobando}
      de=""
      projectOf={(row) => carpetaDe(row.id)}
      destinos={[]}
      destinosDe={(row) => destinos(carpetaDe(row.id))}
      carpetaDe={(row) => nombreDe(carpetaDe(row.id))}
      onDrag={props.onDrag ? (row, event) => props.onDrag?.(carpetaDe(row.id), row, event) : undefined}
      onPick={(s) => {
        props.onPick(carpetaDe(s), s);
        setDesplegado(false);
      }}
      onDelete={(s, members) => props.onDelete(carpetaDe(s), s, members)}
      onEtapa={(s, etapa) => props.onEtapa(carpetaDe(s), s, etapa)}
      onRenombrar={(s, title) => props.onRenombrar(carpetaDe(s), s, title)}
      onPin={props.onPin ? (s, pinned) => props.onPin?.(carpetaDe(s), s, pinned) : undefined}
      onBringHere={props.onBringHere ? (s) => props.onBringHere?.(carpetaDe(s), s) : undefined}
      onMove={(s, to) => {
        // El grupo de destino se abre: una tarea que se mueve a una carpeta
        // plegada desaparece de la pantalla, y eso se lee como que se borró.
        const destino = collapseKey(to);
        setCerrados(cerrados().filter((x) => x !== destino));
        props.onMove(carpetaDe(s), s, to);
      }}
    />
  );

  /** El rótulo de un tramo. */
  const Rotulo = (p: { children: JSX.Element; tono?: "need"; accion?: JSX.Element }) => {
    // En un memo: con `class` como único atributo vivo, Solid lo reescribe en cada
    // cambio del grupo aunque valga lo mismo (`tests/perf/open-task-cost.mjs`).
    const clase = createMemo(() => cn(
      "group flex h-7 min-w-0 items-center gap-1.5 px-2 pt-1 text-caption font-medium",
      p.accion && "pr-0",
      p.tono === "need" ? "text-warning" : "text-neutral-500",
    ));
    return (
      <div class={clase()}>
        {p.children}
        <span class="ml-auto" />
        {p.accion}
      </div>
    );
  };

  /**
   * La carpeta que se está clonando, encima de la lista.
   *
   * No se puede abrir ni recibe tareas: no hay proyecto hasta que `git clone`
   * termina. Pulsarla devuelve el diálogo, que es donde viven el progreso y la
   * cancelación. Sin esta fila, un clon de varios minutos no deja rastro en la
   * lista y se relanza creyendo que no pasó nada.
   */
  const FilaDeClon = (pp: { clon: ClonEnCurso }) => (
    <Pressable
      class="grid min-w-0 grid-cols-[22px_minmax(0,1fr)] items-center gap-0.5 rounded-sm px-2 py-1 text-left outline-none hover:bg-surface-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      onClick={() => props.onAbrirClon()}
    >
      <Show
        when={!pp.clon.failed}
        fallback={
          <TriangleAlert
            size={14}
            class="justify-self-center text-error-strong"
            aria-hidden="true"
          />
        }
      >
        <Spinner size={14} class="justify-self-center text-neutral-500" />
      </Show>
      <span class="grid min-w-0">
        <span class="truncate text-ui font-medium text-neutral-500">
          {pp.clon.name || t("shell.sidebar.clone_unnamed")}
        </span>
        <span class="truncate text-caption text-neutral-500">
          {pp.clon.failed
            ? t("projects.add.clone_failed")
            : `${t("projects.add.cloning")} ${faseDeClon(pp.clon.phase)}${
                pp.clon.percent == null
                  ? ""
                  : ` · ${t("projects.add.percent", { percent: pp.clon.percent })}`
              }`}
        </span>
      </span>
    </Pressable>
  );

  const Grupo = (p: { grupo: SidebarGroup<SessionRow> }) => {
    const g = () => p.grupo;
    const plegado = () => g().kind === "folder" ? collapseKey(g().key, g().machine) : groupKey(g());
    const titulo = () => groupLabel(g(), (id) => nombreDe(id) ?? id, nombreDeMaquina, riel.agentName);
    const proyecto = () => g().kind === "folder" ? props.projects.find((x) => x.id === g().key) : undefined;
    const esChat = () => g().kind === "folder" && g().key === "";
    const plegable = () => g().kind === "folder" ? (Boolean(proyecto()) || esChat()) : g().kind !== "section";
    const abierto = () => !plegable() || !cerrados().includes(plegado());
    const necesita = () => g().kind === "status" && ["approving", "asked", "failed"].includes(g().key);
    const marcaProveedor = () => g().kind === "provider" && g().key ? providerMark(g().key) : null;
    return (
      <Show when={g().tasks.length > 0 || proyecto() || esChat()}>
        <section
          class="motion-safe:animate-fade-in"
          data-sidebar-section={g().kind === "section" ? g().key : undefined}
          data-sidebar-group={g().kind === "section" ? undefined : g().key}
          data-sidebar-group-kind={g().kind === "section" ? undefined : g().kind}
          aria-label={titulo()}
        >
          <Show
            when={proyecto()}
            fallback={
              <Show
                when={esChat()}
                fallback={
                  <Show when={g().kind !== "section"}>
                    <div
                      data-destino={g().kind === "folder" ? "" : undefined}
                      class={cn("rounded-sm", g().kind === "folder" && (props.dragFolder ?? destinoEnVuelo()) === "" && RECIBE_LA_TAREA)}
                    >
                      <Show
                        when={plegable()}
                        fallback={
                          <Rotulo tono={necesita() ? "need" : undefined}>
                            <span class="min-w-0 truncate">{titulo()}</span>
                          </Rotulo>
                        }
                      >
                        <Pressable
                          class={cn(
                            "group flex h-7 w-full min-w-0 items-center gap-1.5 rounded-sm px-2 pt-1 text-left text-caption font-medium outline-none hover:bg-surface-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                            necesita() ? "text-warning" : "text-neutral-500",
                          )}
                          aria-expanded={abierto()}
                          aria-label={
                            abierto()
                              ? t("shell.sidebar.collapse_group", { name: titulo() })
                              : t("shell.sidebar.expand_group", { name: titulo() })
                          }
                          onClick={() => alternarGrupo(plegado())}
                        >
                          <ChevronRight
                            size={12}
                            aria-hidden="true"
                            class={cn("shrink-0 transition-transform", abierto() && "rotate-90")}
                          />
                          <Show when={g().kind === "agent" && g().key}>
                            <AgentAvatar name={g().key} icon={riel.iconOf?.(g().key)} status="asleep" size={14} />
                          </Show>
                          <Show when={marcaProveedor()}>
                            {(marca) => <MarcaAgente id={marca()} size={13} />}
                          </Show>
                          <span class="min-w-0 truncate">{titulo()}</span>
                        </Pressable>
                      </Show>
                    </div>
                  </Show>
                }
              >
                <ChatGroupHeader
                  dragFolder={props.dragFolder}
                  rotulo={titulo()}
                  abierto={abierto()}
                  tareas={g().tasks}
                  vivas={props.vivas}
                  aprobando={props.aprobando}
                  onToggle={() => alternarGrupo(plegado())}
                  onNuevaTarea={() => { props.onNuevaTareaEn(""); setDesplegado(false); }}
                />
              </Show>
            }
          >
            {(proj) => (
              <FolderGroupHeader
                dragFolder={props.dragFolder}
                p={proj()}
                rotulo={g().machine === undefined ? undefined : titulo()}
                maquina={g().machine}
                abierto={abierto()}
                tareas={g().tasks}
                vivas={props.vivas}
                aprobando={props.aprobando}
                proyectoAbierto={props.proyectoAbierto ?? props.carpetaDelBorrador ?? null}
                onToggle={() => alternarGrupo(plegado())}
                onAbrir={() => { props.onAbrirProyecto(proj().id, g().machine); setDesplegado(false); }}
                onRenombrar={(name) => props.onRenombrarProyecto(proj().id, name)}
                onUbicar={props.onUbicarProyecto ? () => props.onUbicarProyecto?.(proj().id, carpetaDeTrabajo(proj())) : undefined}
                onBorrar={() => props.onBorrarProyecto(proj().id)}
                onNuevaTarea={() => props.onNuevaTareaEn(proj().id, g().machine)}
                onNuevoAgente={() => setCreatingAgentIn({ id: proj().id, name: proj().name })}
                onLlevar={props.onCarryFolder && proj().kind === "git" ? () => props.onCarryFolder?.(proj().id, g().machine) : undefined}
              />
            )}
          </Show>
          <Show when={abierto()}>
            <Show
              when={g().tasks.length > 0}
              fallback={<p class="m-0 py-0.5 pl-7 text-caption text-neutral-500" data-folder-empty="">{t("shell.sidebar.folder_empty")}</p>}
            >
              <Historial filas={g().tasks} sinCarpeta={groupCardOptions(g()).hideFolder} sinMaquina={groupCardOptions(g()).hideMachine} />
            </Show>
          </Show>
        </section>
      </Show>
    );
  };


  return { FilaDeClon, Grupo };
}
