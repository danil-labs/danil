import { batch, type Accessor, type Setter } from "solid-js";
import { callEngine } from "../../../../engine-client/src/client.ts";
import type { AgentProfile as AgentProfileData } from "../../../../ui/src/lib/model.ts";
import type { ActiveViewStore, ComposerStore, DraftsStore } from "../../../../ui/src/lib/project-block-types.ts";

export type NewTaskDeps = {
  activeView: ActiveViewStore;
  arrancando: Accessor<boolean>;
  carpetaDelEscritorio: (pedido: string) => string;
  composer: ComposerStore;
  drafts: DraftsStore;
  hablandoCon: Accessor<{ project: string; name: string } | null>;
  pedirElCampo: () => void;
  project: Accessor<string>;
  proyectoDeNuevaTarea: (pedido: string | undefined, activo: string) => string;
  restoreDraftConfiguration: () => void;
  setCuentasTocadas: Setter<number>;
  setFolder: Setter<string | null>;
  setRunOn: (workspace: string | null, id: string | null) => void;
  setSettings: Setter<string | null>;
  soltarCola: () => void;
  soltarHilo: (session: string) => void;
  workspaceActivo: Accessor<string | null>;
};

export function createNewTask(deps: NewTaskDeps) {
  const soltarCola = () => deps.soltarCola();
  const { activeView, arrancando, carpetaDelEscritorio, composer, drafts, hablandoCon, pedirElCampo, project, proyectoDeNuevaTarea, restoreDraftConfiguration, setCuentasTocadas, setFolder, setRunOn, setSettings, soltarHilo, workspaceActivo } = deps;

  function loadAgentProfilePreferences(enProyecto: string, name: string) {
    void callEngine<Record<string, AgentProfileData>>("list_agent_profiles", { project: enProyecto })
      .then((perfiles) => {
        const sigue = hablandoCon();
        if (sigue?.project !== enProyecto || sigue.name !== name) return;
        const perfil = perfiles[name];
        if (!perfil) return;
        composer.useProfile(perfil);
      })
      .catch(() => {});
  }

  /** Una tarea nueva con la carpeta y el agente ya elegidos. */
  function abrirBorradorDeAgente(enProyecto: string, name: string) {
    irAlBlanco(enProyecto, name);
    loadAgentProfilePreferences(enProyecto, name);
  }

  function cerrarAjustes() {
    setSettings(null);
    setCuentasTocadas((n) => n + 1);
    void composer.refreshSurfaces(false);
  }

  function openAgentProfile(enProyecto: string, name: string) {
    batch(() => {
      activeView.openBotProfile(enProyecto, name);
      restoreDraftConfiguration();
      composer.startNewDraft();
      setFolder(null);
      drafts.replaceAttached([]);
      soltarCola();
      if (!arrancando()) soltarHilo("");
    });
    loadAgentProfilePreferences(enProyecto, name);
  }

  /**
   * Una carpeta con tareas en varias máquinas se parte en un grupo por máquina
   * en el riel: lo que se empieza desde un grupo corre en la suya (`""` es esta).
   */
  function enLaMaquinaDelGrupo(machine: string | undefined) {
    if (machine !== undefined) setRunOn(workspaceActivo(), machine || null);
  }

  function nuevaSesion(enProyecto?: string) {
    window.dispatchEvent(new CustomEvent("harness:tarea-nueva"));
    irAlBlanco(proyectoDeNuevaTarea(enProyecto, carpetaDelEscritorio(project())), null);
  }

  /**
   * La conversación en blanco: lo que el panel enseña sin tarea abierta.
   */
  function irAlBlanco(enProyecto = project(), agent: string | null = null) {
    batch(() => {
      activeView.openDraft(enProyecto, agent);
      restoreDraftConfiguration();
      composer.startNewDraft();
      setFolder(null);
      drafts.replaceAttached([]);
      soltarCola();
      if (!arrancando()) soltarHilo("");
    });
    pedirElCampo();
  }

  return { abrirBorradorDeAgente, cerrarAjustes, openAgentProfile, enLaMaquinaDelGrupo, nuevaSesion, irAlBlanco };
}
