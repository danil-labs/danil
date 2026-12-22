// Las listas de la página de un agente: sus chats recientes y las tareas que creó.
import type { SessionRow } from "../../../features/projects/src/screens/Sessions";
import type { PanelDeChatCellDeps } from "./panel-de-chat-cell";

type Deps = Pick<PanelDeChatCellDeps, "AgentPageTasks" | "RecentAgentChats" | "abrirSesion" | "createdTasks" | "deleteTask" | "etaparSesion" | "moverSesion" | "permissions" | "projectList" | "renombrarSesion" | "sesionesConEstado" | "vivas">;

export function createAgentLists(deps: Deps) {
  const { AgentPageTasks, RecentAgentChats, abrirSesion, createdTasks, deleteTask, etaparSesion, moverSesion, permissions, projectList, renombrarSesion, sesionesConEstado, vivas } = deps;
  const folderName = (id: string) => projectList().find((item) => item.id === id)?.name;
  const moveTargets = (id: string) => projectList().filter((item) => item.id !== id).map((item) => ({ id: item.id, name: item.name }));
  /** Lo que ambas listas piden al riel: estado vivo y las acciones de una fila, en la carpeta de esa fila. */
  const rail = (de: () => string, folderOf: (id: string) => string) => ({
    get de() { return de(); },
    current: null,
    get vivas() { return vivas(); },
    get aprobando() { return permissions().map((item) => item.session); },
    get destinos() { return moveTargets(de()); },
    onDelete: (id: string, members?: number) => void deleteTask(folderOf(id), id, members),
    onMove: (id: string, destination: string) => void moverSesion(folderOf(id), id, destination),
    onEtapa: (id: string, stage: Parameters<typeof etaparSesion>[2]) => void etaparSesion(folderOf(id), id, stage),
    onRenombrar: (id: string, title: string) => void renombrarSesion(folderOf(id), id, title),
  });

  const recent = (de: () => string, agent: string) => (
    <RecentAgentChats
      project={de()}
      agent={agent}
      sessions={sesionesConEstado()[de()] ?? []}
      list={Object.assign(rail(de, de), { carpetaDe: () => folderName(de()) })}
      onPick={(id) => { void abrirSesion(de(), id); }}
    />
  );

  const created = (de: () => string, agent: string) => {
    const folderOf = (id: string) => Object.entries(sesionesConEstado()).find(([, rows]) => rows.some((row) => row.id === id))?.[0] ?? de();
    return (
      <AgentPageTasks
        context={`${de()}/${agent}`}
        tasks={createdTasks(Object.entries(sesionesConEstado()).flatMap(([folder, rows]) => rows.map((row) => ({ ...row, folder }))), agent, null, de())}
        list={Object.assign(rail(de, folderOf), {
          carpetaDe: (row: SessionRow) => folderName(folderOf(row.id)),
          projectOf: (row: SessionRow) => folderOf(row.id),
          destinosDe: (row: SessionRow) => moveTargets(folderOf(row.id)),
        })}
        onPick={(id) => { void abrirSesion(folderOf(id), id); }}
      />
    );
  };

  return { recent, created };
}
