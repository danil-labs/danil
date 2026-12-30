import { type Accessor } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { type SenderTask } from "../../../ui/src/lib/recipients";
import { type ViewerDrawerStore } from "../../../ui/src/lib/viewerDrawer.ts";
import { captureWorkspaceContext } from "../../../engine-client/src/client.ts";
import { machineName, machineOf, setTaskRowMachine } from "../../../features/machines/src/queries/store";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions.tsx";
import { createCompactViewport } from "../../../host/src/window";

export type TaskRoutingDeps = {
  naciendo: Accessor<{ project: string; row: SessionRow }[]>;
  sesiones: Accessor<Record<string, SessionRow[]>>;
  viewerDrawer: ViewerDrawerStore;
};

export function createTaskRouting(deps: TaskRoutingDeps) {
  const { naciendo, sesiones, viewerDrawer } = deps;
  const compacta = createCompactViewport();

  /** La fila del historial de una tarea, en el grupo que esté. */
  const filaDe = (id: string) => {
    for (const grupo of Object.values(sesiones())) {
      const fila = grupo.find((r) => r.id === id);
      if (fila) return fila;
    }
    return naciendo().find((n) => n.row.id === id)?.row;
  };

  setTaskRowMachine((id) => filaDe(id)?.machine);
  const deLaTarea = (id: string | null | undefined) => machineOf(id);

  /** La máquina de esa tarea o carpeta y su workspace, para lo que responde o actúa en ellas. */
  const opcionesDeLaTarea = (id: string | null | undefined, workspace: string | null | undefined) =>
    captureWorkspaceContext({ headers: { ...machineOf(id)?.headers, ...(workspace ? { "x-danil-workspace": workspace } : {}) } });

  const enMaquina = (machine: string | undefined) => (machine ? { headers: { "x-danil-machine": machine } } : undefined);

  // En qué máquina vive cada adjunto que no está en el motor de la ventana.
  const pastedMachineByPath = new Map<string, string>();
  const attachmentMachineByPath = new Map<string, string>();

  const tareaDelRiel = (id: string): SenderTask | null => {
    for (const [folder, filas] of Object.entries(sesiones())) {
      const fila = filas.find((r) => r.id === id);
      if (fila) return { folder, task: id, title: fila.title.trim() || id, provider: fila.provider };
    }
    return null;
  };

  /** La pantalla de una computadora, en el panel lateral junto a la conversación. */
  function abrirPantalla(machine: string) {
    viewerDrawer.openScreen(machine, t("screen.tab", { name: machineName(machine) }));
  }

  return { abrirPantalla, attachmentMachineByPath, compacta, deLaTarea, enMaquina, filaDe, opcionesDeLaTarea, pastedMachineByPath, tareaDelRiel };
}
