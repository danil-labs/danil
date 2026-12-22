import { carpetaDeTrabajo } from "../../../../ui/src/lib/model";
import { type Project } from "../../../../ui/src/lib/model.ts";
import { listen } from "../../../../host/src/serviceEvents.ts";
import { accionDeAtajo, type AccionDeAtajo } from "../../../../ui/src/lib/shortcuts";
import type { TaskTool } from "../../../../ui/src/lib/taskTools";
import { capabilities } from "../../../../host/src/platform";
import { type ActivityEvent } from "../../../../engine-client/src/index.ts";
import { createEffect, createSignal, on, onCleanup, onMount, type Accessor, type Setter } from "solid-js";
import type { CreateSidebarPort, InicioDeCarpeta, SearchFilter } from "./types.ts";
import type { createTaskFiles } from "../../../../ui/src/lib/taskFiles.ts";

export type ThreadSideDeps = {
  createSidebar: CreateSidebarPort;
  alta: Accessor<boolean>;
  archivosDeTarea: ReturnType<typeof createTaskFiles>;
  llaveDeBorrador: (proyecto: string | undefined) => string;
  nuevaSesion: (enProyecto?: string) => void;
  project: Accessor<string>;
  projectList: Accessor<Project[]>;
  sessionId: Accessor<string | null>;
  setBuscando: Setter<SearchFilter | null>;
  workspaceActivo: Accessor<string | null>;
};

export function createThreadSide(deps: ThreadSideDeps) {
  const { createSidebar, alta, archivosDeTarea, llaveDeBorrador, nuevaSesion, project, projectList, sessionId, setBuscando, workspaceActivo } = deps;
  const sidebar = createSidebar();
  const carpetaDelProyecto = () =>
    carpetaDeTrabajo(projectList().find((p) => p.id === project()) ?? {});
  // Los archivos viven dentro de la tarea (`archivosDeTarea`); sin tarea no hay nada que enseñar.
  const panelKey = () => sessionId() ?? (carpetaDelProyecto() ? llaveDeBorrador(project()) : "");
  const alternarElArbol = () => {
    const id = panelKey();
    if (id) archivosDeTarea.toggle(id);
  };
  const HERRAMIENTA: Partial<Record<AccionDeAtajo, TaskTool>> = {
    panelSubtasks: "subtasks",
    panelChanges: "changes",
    panelFiles: "files",
    panelTerminal: "terminal",
    panelBrowser: "browser",
  };

  onMount(() => {
    const alTeclear = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey)) return;
      if (settings() !== null || alta()) return;
      const accion = accionDeAtajo(e);
      if (!accion) return;
      e.preventDefault();
      if (accion === "newTask") nuevaSesion();
      else if (accion === "sidebar") sidebar.alternar();
      else if (accion === "search") setBuscando((b) => (b === null ? "all" : null));
      else if (accion === "workTree") alternarElArbol();
      else {
        const tool = HERRAMIENTA[accion];
        const id = panelKey();
        if (tool && id) archivosDeTarea.showTool(id, tool);
      }
    };
    window.addEventListener("keydown", alTeclear);
    onCleanup(() => window.removeEventListener("keydown", alTeclear));
  });

  // `null` = cerrada. Una cadena es además con qué destino abrirla.
  const [settings, setSettings] = createSignal<string | null>(capabilities().initialSettings ?? null);
  const [activityNotice, setActivityNotice] = createSignal<ActivityEvent | null>(null);
  onMount(() => {
    const states = new Map<string, ActivityEvent["state"]>();
    const events = listen<ActivityEvent>("activity", event => {
      const row = event.payload;
      if (row?.workspace !== workspaceActivo() || typeof row.id !== "string" || typeof row.title !== "string" || !["running", "success", "failure", "interrupted"].includes(row.state)) return;
      const key = JSON.stringify([row.workspace, row.machine, row.id]);
      if (states.get(key) === row.state) return;
      states.set(key, row.state);
      if (states.size > 256) states.delete(states.keys().next().value!);
      if (row.state === "failure" || row.state === "interrupted") setActivityNotice(row);
    });
    onCleanup(() => { void events.then(off => off()); });
  });
  createEffect(on(workspaceActivo, () => setActivityNotice(null)));

  const [anadiendoCarpeta, setAnadiendoCarpeta] = createSignal(false);
  const [inicioDeCarpeta, setInicioDeCarpeta] = createSignal<InicioDeCarpeta | null>(null);
  return { activityNotice, anadiendoCarpeta, carpetaDelProyecto, inicioDeCarpeta, setActivityNotice, setAnadiendoCarpeta, setInicioDeCarpeta, setSettings, settings, sidebar };
}
