import Search from "lucide-solid/icons/search";
import { type Accessor, type JSX, type Setter } from "solid-js";
import { type TaskFiles, type TaskSideMode } from "../../../ui/src/lib/taskFiles.ts";
import { sharedLazy } from "../../../ui/src/lib/sharedLazy";
import { Button } from "../../../ui/src/Button";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions.tsx";
import { type DelegatedPanelModel, SubtasksTrigger, workingSubtasks } from "../../../features/projects/src/screens/DelegatedToolbar";
import type { SearchSurface, ThreadSearchTarget } from "../../../features/chat/src/screens/ThreadSearch";
import type { createUsage } from "../shell/usage";

const ThreadSearch = sharedLazy(
  async () => ({ default: (await import("../../../features/chat/src/screens/ThreadSearch")).ThreadSearch }),
  (props: { tools?: JSX.Element }) => (
    <div class="flex shrink-0 items-center gap-1">
      <Button type="button" variant="chrome" size="iconCompact" class="size-[30px] text-neutral-500 opacity-60" disabled aria-hidden="true">
        <Search size={14} aria-hidden="true" />
      </Button>
      {props.tools}
    </div>
  ),
);

export type TaskToolbarDeps = {
  agent: Accessor<string>;
  alta: Accessor<boolean>;
  archivosDeTarea: TaskFiles;
  botonDeArchivos: (sesion: () => string) => JSX.Element;
  botonDelArbol: () => JSX.Element;
  carpetaDelProyecto: () => string | null;
  consumo: ReturnType<typeof createUsage>;
  delegatedPanels: Accessor<Map<string, () => DelegatedPanelModel>>;
  filaDe: (id: string) => SessionRow | undefined;
  llaveDeBorrador: (proyecto: string | undefined) => string;
  model: Accessor<string | null>;
  muestra: (id: string, mode: TaskSideMode) => boolean;
  project: Accessor<string>;
  setSearchSurfaces: Setter<Map<string, SearchSurface>>;
  settings: Accessor<string | null>;
  threadSearchTargets: Accessor<Map<string, ThreadSearchTarget>>;
  workspaceActivo: Accessor<string | null>;
};

/**
 * Renders the task toolbar buttons: Search and Subtasks (with how many are working), plus the panel
 * button that opens or closes the tabbed task panel, which the shell keeps in the window's corner.
 * Provider usage lives in the left sidebar (`SidebarUsageBar`), never inside the task bar.
 */
export function createTaskToolbar(deps: TaskToolbarDeps) {
  const {
    alta, archivosDeTarea, botonDeArchivos, botonDelArbol, carpetaDelProyecto,
    delegatedPanels, llaveDeBorrador, muestra, project,
    setSearchSurfaces, settings, threadSearchTargets, workspaceActivo,
  } = deps;

  const setSurface = (id: string, surface: SearchSurface | null) => {
    setSearchSurfaces((previous) => {
      if (surface) return new Map(previous).set(id, surface);
      if (!previous.has(id)) return previous;
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  };

  const toolbarForTask = (session: () => string, visible: () => boolean) => {
    const target = () => threadSearchTargets().get(session());
    return (
      <ThreadSearch
        conversation={session()}
        active={visible() && settings() === null && !alta()}
        disabled={!session()}
        open={muestra(session(), "search")}
        messages={target()?.messages() ?? []}
        thread={() => target()?.thread()}
        onJump={(block) => target()?.jump(block)}
        onMove={(delta) => target()?.move(delta)}
        onToggle={() => { const id = session(); if (id) archivosDeTarea.present(id, "search"); }}
        onShow={() => { const id = session(); if (id && !muestra(id, "search")) archivosDeTarea.present(id, "search"); }}
        onClose={() => { const id = session(); if (id) archivosDeTarea.closePopover(id); }}
        onSurface={setSurface}
        tools={
          <>
            <SubtasksTrigger
              working={workingSubtasks(delegatedPanels().get(`${workspaceActivo()}/${session()}`)?.())}
              pressed={muestra(session(), "delegated")}
              onClick={() => { const id = session(); if (id) archivosDeTarea.present(id, "delegated"); }}
            />
          </>
        }
      />
    );
  };

  // Un borrador con carpeta guarda su panel con la llave del borrador, igual que el botón del panel.
  const llaveDelBorrador = () => (carpetaDelProyecto() ? llaveDeBorrador(project()) : "");
  const toolbarForDraft = (visible: () => boolean) => {
    return (
      <ThreadSearch
        conversation=""
        active={visible() && settings() === null && !alta()}
        disabled
        open={false}
        messages={[]}
        thread={() => undefined}
        onJump={() => {}}
        onMove={() => {}}
        onToggle={() => {}}
        onShow={() => {}}
        onClose={() => {}}
        onSurface={setSurface}
        tools={
          <>
            <SubtasksTrigger
              working={0}
              disabled={!llaveDelBorrador()}
              pressed={muestra(llaveDelBorrador(), "delegated")}
              onClick={() => { const id = llaveDelBorrador(); if (id) archivosDeTarea.present(id, "delegated"); }}
            />
          </>
        }
      />
    );
  };

  // The panel button is not in the bar: it lives in the window's corner (`conversation.tsx`), so it stays put
  // when the panel opens and lands at the end of the panel's tab row, where it closes the panel.
  const panelButtonForTask = (session: () => string) => botonDeArchivos(session);
  const panelButtonForDraft = () => botonDelArbol();

  return { toolbarForTask, toolbarForDraft, panelButtonForTask, panelButtonForDraft };
}
