import { t } from "../../../../ui/src/lib/i18n";
import { type Agent, type Project, type Source } from "../../../../ui/src/lib/model.ts";
import { isTaskToolActive, type TaskSideMode } from "../../../../ui/src/lib/taskFiles";
import { BotonConAtajo } from "../../../../ui/src/Shortcut";
import { type Lectura } from "../model/threadWindow";
import { type VistaDeLaConversacion, vistaNueva } from "./Chat";
import { type SearchSurface, type ThreadSearchTarget } from "./ThreadSearch";
import PanelRight from "lucide-solid/icons/panel-right";
import { Show, Suspense, createSignal, type Accessor, type JSX, type Setter } from "solid-js";
import type { ContextSourcePort, CreateUsagePort, MachinePickerPort, PickedAt, ProjectPickerPort } from "../queries/types.ts";
import type { createTaskFiles } from "../../../../ui/src/lib/taskFiles.ts";
import type { createAttachments } from "../queries/attachments.ts";
import type { createThreadSide } from "../queries/thread-side.ts";
import type { createThreadStream } from "../queries/thread-stream.ts";

export type PanelDeChatDeps<Usage> = {
  createUsage: CreateUsagePort<Usage>;
  EmptyContext: (props: { onPickFolder: () => void; onConnect: () => void }) => JSX.Element;
  MachinePicker: MachinePickerPort;
  ProjectPicker: ProjectPickerPort;
  actividadDeProyectos: Accessor<Record<string, number>>;
  agent: Accessor<string>;
  model?: Accessor<string | null>;
  agents: Accessor<Agent[]>;
  archivosDeTarea: ReturnType<typeof createTaskFiles>;
  busy: ReturnType<typeof createThreadStream>["busy"];
  carpetaDelProyecto: ReturnType<typeof createThreadSide>["carpetaDelProyecto"];
  composerProjects: Accessor<Project[]>;
  contextConfirmed: Accessor<boolean>;
  contextRoot: Accessor<string | null>;
  cuentasTocadas: Accessor<number>;
  elegidosAqui: () => PickedAt;
  elegirCarpetaDelWorkspace: ContextSourcePort["elegirCarpetaDelWorkspace"];
  elegirProyecto: ContextSourcePort["elegirProyecto"];
  llaveDeBorrador: (proyecto: string | undefined) => string;
  materialError: Accessor<string | null>;
  ocultarDelSelector: (id: string, ocultar: boolean) => void;
  ocultosAqui: Accessor<Set<string>>;
  project: Accessor<string>;
  projectList: Accessor<Project[]>;
  proyectoAbierto: Accessor<string | null>;
  recargarMaterial: ReturnType<typeof createAttachments>["recargarMaterial"];
  recordarEleccion: (id: string) => void;
  setAnadiendoCarpeta: ReturnType<typeof createThreadSide>["setAnadiendoCarpeta"];
  setDraftBases: Setter<Record<string, string>>;
  setReadRevision: Setter<number>;
  setSettings: ReturnType<typeof createThreadSide>["setSettings"];
  soltarPreguntas: ReturnType<typeof createThreadStream>["soltarPreguntas"];
  sources: Accessor<Source[]>;
  tareasActivas: Accessor<Record<string, number>>;
  taskSourcesError: Accessor<string | null>;
  workspaceActivo: Accessor<string | null>;
};

export function createPanelDeChat<Usage, Delegated>(deps: PanelDeChatDeps<Usage>) {
  const { createUsage, MachinePicker, ProjectPicker, actividadDeProyectos, agent, model, agents, archivosDeTarea, busy, carpetaDelProyecto, composerProjects, cuentasTocadas, elegidosAqui, elegirProyecto, llaveDeBorrador, ocultarDelSelector, ocultosAqui, project, projectList, proyectoAbierto, recordarEleccion, setAnadiendoCarpeta, setDraftBases, soltarPreguntas, sources, tareasActivas, workspaceActivo } = deps;

  /** El proyecto que ocupa el panel principal, ya resuelto. */
  const proyectoDeLaVista = () =>
    projectList().find((p) => p.id === proyectoAbierto()) ?? null;

  const lecturas = new Map<string, Lectura>();
  const vistas = new Map<string, VistaDeLaConversacion>();
  const vistaDe = (session: string) => {
    const hay = vistas.get(session);
    if (hay) return hay;
    const nueva = vistaNueva();
    vistas.set(session, nueva);
    return nueva;
  };
  const guardarLectura = (session: string | null, lectura: Lectura | null) => {
    if (!session) return;
    if (lectura) lecturas.set(session, lectura);
    else lecturas.delete(session);
  };
  function olvidarTarea(session: string) {
    const soltar = () => {
      lecturas.delete(session);
      vistas.delete(session);
    };
    soltar();
    queueMicrotask(soltar);
    soltarPreguntas(session);
  }

  /**
   * Con qué proyecto se trabaja, debajo de la caja y no en la cabecera.
   * En un chat de Workspace Project (`projectMode`), oculta los selectores de
   * carpeta y rama base y deja únicamente el selector de máquina.
   */
  const SelectorDeProyecto = (props: { branch?: JSX.Element; locked?: boolean; nueva?: boolean; projectMode?: boolean }) => (
    <Show
      when={!props.projectMode}
      fallback={
        <Show when={props.nueva && !props.locked}>
          <div class="flex w-full max-w-[740px] flex-wrap items-center gap-x-1 gap-y-1 px-1.5 py-0.5" data-project-machine-picker="">
            <Suspense fallback={null}>
              <MachinePicker
                workspace={workspaceActivo()}
                project={projectList().find((p) => p.id === project())}
                onChange={() => setDraftBases({})}
              />
            </Suspense>
          </div>
        </Show>
      }
    >
      <div class="grid w-full max-w-[740px] gap-1" data-project-picker="">
        <ProjectPicker
          branch={props.branch}
          locked={props.locked}
          projects={props.nueva ? composerProjects() : projectList()}
          project={project()}
          sources={sources()}
          activity={actividadDeProyectos()}
          picked={elegidosAqui()}
          hidden={ocultosAqui()}
          onShow={(id) => ocultarDelSelector(id, false)}
          taskCounts={tareasActivas()}
          onPick={(id) => {
            recordarEleccion(id);
            elegirProyecto(id);
          }}
          onNuevoProyecto={() => setAnadiendoCarpeta(true)}
          machine={
            <Show when={props.nueva && !props.locked}>
              <Suspense fallback={null}>
                <MachinePicker
                  workspace={workspaceActivo()}
                  project={projectList().find((p) => p.id === project())}
                  onChange={() => {
                    setDraftBases({});
                    elegirProyecto("");
                  }}
                />
              </Suspense>
            </Show>
          }
        />
      </div>
    </Show>
  );

  const [threadSearchTargets, setThreadSearchTargets] = createSignal(new Map<string, ThreadSearchTarget>());
  const [searchSurfaces, setSearchSurfaces] = createSignal(new Map<string, SearchSurface>());
  const [delegatedPanels, setDelegatedPanels] = createSignal(new Map<string, () => Delegated>());
  // La franja pinta su foto guardada y lee las cuentas pasado el arranque (7b.5).
  const consumo = createUsage({ agents, agent, model, busy, reload: cuentasTocadas, workspace: workspaceActivo, bootDeferMs: 2_000 });

  const muestra = (id: string, mode: TaskSideMode) => {
    const panel = archivosDeTarea.panel(id);
    return !!id && isTaskToolActive(panel, mode);
  };
  /** El botón del panel de la tarea (rectángulo dividido): abre o cierra el panel con pestañas. */
  const botonDeArchivos = (sesion: () => string) => (
    <BotonConAtajo
      variant={muestra(sesion(), "files") ? "secondary" : "ghost"}
      size="icon"
      class="relative size-[30px] shrink-0 text-neutral-500"
      onClick={() => archivosDeTarea.present(sesion(), "files")}
      aria-pressed={muestra(sesion(), "files")}
      aria-label={t("code.tools.panel")}
      accion="workTree"
      etiqueta={t("code.tools.panel")}
    >
      <PanelRight size={16} />
    </BotonConAtajo>
  );
  const botonDelArbol = () => {
    const llave = () => (carpetaDelProyecto() ? llaveDeBorrador(project()) : "");
    return (
      <BotonConAtajo
        variant={muestra(llave(), "files") ? "secondary" : "ghost"}
        size="icon"
        class="relative size-[30px] shrink-0 text-neutral-500"
        disabled={!llave()}
        onClick={() => archivosDeTarea.present(llave(), "files")}
        aria-pressed={muestra(llave(), "files")}
        aria-label={t("code.tools.panel")}
        accion="workTree"
        etiqueta={llave() ? t("code.tools.panel") : t("shell.work_tree.no_session")}
      >
        <PanelRight size={16} />
      </BotonConAtajo>
    );
  };
  return { SelectorDeProyecto, botonDeArchivos, botonDelArbol, consumo, delegatedPanels, guardarLectura, lecturas, muestra, olvidarTarea, proyectoDeLaVista, searchSurfaces, setDelegatedPanels, setSearchSurfaces, setThreadSearchTargets, threadSearchTargets, vistaDe };
}
