/**
 * De dónde salen las máquinas de la persona, inyectado por la cuenta: `MachinesProvider` no
 * sabe si habla con el plano de control de Danil Machines (portador de la cuenta, iOS y
 * Android) o con el borde `/v1` (cookie, el teléfono en la web). Sin React Native.
 */
import type { AccountWorkspace, Answer, Computer } from "../../../../packages/platform-client/src/api.ts";
import type { GithubSource } from "../../../../packages/platform-client/src/github.ts";
import type { WorkspaceAgentsSend } from "../../../../packages/platform-client/src/workspace-agents.ts";
import type { EdgeControlPlane, EdgeWorkspace } from "./edge.ts";
import type {
  CreateWorkspaceProjectInput,
  UpdateWorkspaceProjectInput,
  WorkspaceProject,
} from "./workspaceProjects.ts";
import type { RelayAuth, Waker } from "./hosts.ts";
import type { UploadSend } from "../../../../packages/platform-client/src/uploads.ts";

export type ControlPlane = {
  computers(): Promise<Answer<Computer[]>>;
  /** El registro de workspaces de la cuenta; `null` si este plano de control no lo dice. */
  workspaces(): Promise<Answer<AccountWorkspace[] | EdgeWorkspace[]> | null>;
  /** Lista de Proyectos del workspace (`/v1/workspaces/:id/projects`); `null` si aún no existe o falla. */
  workspaceProjects?: (accountWorkspaceId: string) => Promise<WorkspaceProject[] | null>;
  /** Crea un Proyecto en el borde (`/v1/workspaces/:id/projects`); `null` si aún no existe o falla. */
  createWorkspaceProject?: (
    accountWorkspaceId: string,
    input: CreateWorkspaceProjectInput,
  ) => Promise<WorkspaceProject | null>;
  /** Actualiza un Proyecto en el borde (`PATCH /v1/workspaces/:id/projects/:projectId`); `null` si falla. */
  updateWorkspaceProject?: (
    accountWorkspaceId: string,
    projectId: string,
    patch: UpdateWorkspaceProjectInput,
  ) => Promise<WorkspaceProject | null>;
  /** Archiva un Proyecto en el borde (`DELETE /v1/workspaces/:id/projects/:projectId`); `false` si falla. */
  archiveWorkspaceProject?: (accountWorkspaceId: string, projectId: string) => Promise<boolean>;
  /** Vincula una tarea a un Proyecto en el borde (`PUT /v1/workspaces/:id/projects/tasks/:taskRef`). */
  assignWorkspaceProjectTask?: (
    accountWorkspaceId: string,
    taskRef: string,
    projectId: string | null,
  ) => Promise<boolean>;
  /** Lee el logo de un workspace desde el borde (`/v1/workspaces/:id/logo`). */
  workspaceLogo?: (logoUrl: string) => Promise<Blob | null>;
  /** Las subidas multiparte de archivos de tareas por el borde; solo en la web. */
  uploadSend?: UploadSend;
  /** El saldo y el veredicto de Danil Credits de la organización activa; `null` si no se sabe. */
  creditsAccess?: EdgeControlPlane["creditsAccess"];
  /** El repo `.agents/` de cada workspace por el borde (paquetes de agentes); solo el borde lo tiene. */
  workspaceAgents?: WorkspaceAgentsSend;
  wake: Waker;
  /**
   * La máquina de una tarea de otra organización de la persona, resuelta bajo demanda (`task-machine.ts`); `null` si
   * no es suya (falla cerrado). Solo el borde la tiene.
   */
  taskMachine?: (machine: string, workspace: string) => Promise<import("./task-machine.ts").TaskMachine | null>;
  /** Los contextos de cada conjunto de sesiones leído: una fijación de un contexto que salió se suelta al momento. */
  onSessionContexts?: (listener: (contexts: string[]) => void) => () => void;
  /** Con qué abre la flota cada sesión de relay: portador o ticket. */
  relay: RelayAuth;
  /**
   * Los servicios del plano de control de Danil Machines que piden el portador (avisos push,
   * memoria, directorio). El borde aún no los publica: sin ellos, sus pantallas no se ofrecen.
   */
  bearerServices: boolean;
  /**
   * El catálogo del borde es la lista que se puede ver: cada máquina queda ligada solo a los
   * workspaces que pueden correr en ella. Un plano de control anterior no lo hace.
   */
  limitToRegistry: boolean;
  /** Cambia cuando cambia el contexto: la flota vuelve a leer con ese contexto. */
  scope: string | null;
  /** Fuente de `/v1/credentials/github*` acotada a la organización del workspace activo. */
  githubSource?: (orgId?: string | null) => GithubSource;
  /** Las rutas del Router IA gratis (`/v1/workspaces/:id/free-router`) con la sesión del teléfono; solo el borde las tiene. */
  freeRouter?: EdgeControlPlane["freeRouter"];
  /** Los túneles de puertos por el borde (`port_tunnel_v1`); sin ellos, un `localhost` del chat se abre como antes. */
  tunnels?: EdgeControlPlane["tunnels"];
};

/** El borde: la máquina y los workspaces de la organización, el canal con ticket. */
export function edgeMachinesPlane(edge: EdgeControlPlane, scope: string | null = null): ControlPlane {
  return {
    computers: () => edge.computers(),
    workspaces: () => edge.workspaces(),
    workspaceProjects: (accountWorkspaceId) => edge.workspaceProjects(accountWorkspaceId),
    createWorkspaceProject: (accountWorkspaceId, input) => edge.createWorkspaceProject(accountWorkspaceId, input),
    updateWorkspaceProject: (accountWorkspaceId, projectId, patch) =>
      edge.updateWorkspaceProject(accountWorkspaceId, projectId, patch),
    archiveWorkspaceProject: (accountWorkspaceId, projectId) =>
      edge.archiveWorkspaceProject(accountWorkspaceId, projectId),
    assignWorkspaceProjectTask: (accountWorkspaceId, taskRef, projectId) =>
      edge.assignWorkspaceProjectTask(accountWorkspaceId, taskRef, projectId),
    workspaceLogo: (logoUrl) => edge.workspaceLogo(logoUrl),
    uploadSend: edge.uploadSend,
    creditsAccess: edge.creditsAccess,
    workspaceAgents: edge.agents,
    wake: (computer, context) => edge.wakeWithAdmission(computer, context),
    relay: { endpoint: edge.relayOrigin, admit: (computer, context) => edge.admit(computer, context) },
    taskMachine: (machine, workspace) => edge.taskMachine(machine, workspace),
    onSessionContexts: (listener) => edge.onSessionContexts(listener),
    bearerServices: false,
    limitToRegistry: true,
    scope,
    githubSource: (orgId) => edge.githubSource(orgId),
    tunnels: edge.tunnels,
    freeRouter: edge.freeRouter,
  };
}
