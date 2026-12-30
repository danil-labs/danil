import type { Accessor, Setter } from "solid-js";
import type { ActiveViewStore } from "../../../../ui/src/lib/activeView.ts";
import type { Agent, Source } from "../../../../ui/src/lib/model.ts";
import type { CatalogosDeModelos } from "../../../../ui/src/lib/models.ts";
import type { PassStatus } from "../../../../session/src/free-router-wait.ts";
import type { HandoverState } from "../model/handover.ts";
import type { Author } from "../model/messageTypes.ts";
import type { Session } from "../model/transcript.ts";
import type { createAttachmentsMount } from "./attachments-mount.ts";
import type { createAttachments } from "./attachments.ts";
import type { createHandover } from "./handover.ts";
import type { createResync } from "./resync.ts";
import type { createSendGates } from "./send-gates.ts";
import type { EnsureWorkspaceProjectFn } from "./send-workspace-project.ts";
import type { createThreadStream } from "./thread-stream.ts";
import type { DraftsPort, MachineWait, MachinesPort, SessionRow, WorkspaceContextPort, createThreadsStore } from "./types.ts";

/** Lo que el bloque usaba del cuerpo de App. */
export type SendDeps = {
  activeView: ActiveViewStore;
  adoptarNacida: ReturnType<typeof createHandover>["adoptarNacida"];
  advanceTurn: ReturnType<typeof createThreadStream>["advanceTurn"];
  agents: Accessor<Agent[]>;
  apagadas: Accessor<Readonly<Record<string, string>>>;
  attachmentsFor: ReturnType<typeof createAttachments>["attachmentsFor"];
  carryModule: ReturnType<typeof createSendGates>["carryModule"];
  catalogos: Accessor<CatalogosDeModelos>;
  claveAbierta: () => string;
  conversationScope: ReturnType<typeof createThreadStream>["conversationScope"];
  deLaTarea: (id: string | null | undefined) => { headers: { "x-danil-machine": string; }; } | undefined;
  draftBases: Accessor<Record<string, string>>;
  draftOptions: () => { headers: { "x-danil-machine": string; }; } | undefined;
  drafts: DraftsPort;
  requestFreeRouterPass?: (targetMachine?: string, owned?: () => void) => Promise<PassStatus>;
  ensureWorkspaceProjectOnMachine?: EnsureWorkspaceProjectFn;
  excludedSourceIds: Accessor<string[]>;
  filaDe: (id: string) => SessionRow | undefined;
  finishedTurns: ReturnType<typeof createThreadStream>["finishedTurns"];
  firmas: Record<string, Author | null>;
  grupos: Accessor<string[]>;
  hablandoCon: Accessor<{ project: string; name: string; } | null>;
  handoff: ReturnType<typeof createThreadStream>["handoff"];
  leerTarea: (project: string, id: string, before?: number | null | undefined) => Promise<Session>;
  lifecycleRevision: number;
  loadResult: (id: string, session: Session, clear: boolean, generation: number) => void;
  machines: MachinesPort;
  machineWaits: Accessor<Readonly<Record<string, MachineWait>>>;
  marcarQuieta: ReturnType<typeof createThreadStream>["marcarQuieta"];
  marcarViva: ReturnType<typeof createThreadStream>["marcarViva"];
  vivas: ReturnType<typeof createThreadStream>["vivas"];
  modelosEnVivo: Record<string, string | null>;
  onProjectSessionCreated?: (projectId: string, sessionId: string, folderId: string) => void;
  /** Adjuntos enviados en el turno que arranca, para devolverlos si falla por saldo sin botón alternativo. */
  onTurnAttachmentsSent?: (session: string, files: readonly string[]) => void;
  /** Descarta adjuntos registrados si `send_message` falló antes de arrancar el turno. */
  onTurnAttachmentsCleared?: (session: string) => void;
  opcionesDeLaTarea: (id: string | null | undefined, workspace: string | null | undefined) => { headers: { [k: string]: string; }; };
  pendingStarts: ReturnType<typeof createThreadStream>["pendingStarts"];
  pintarNaciendo: ReturnType<typeof createHandover>["pintarNaciendo"];
  project: Accessor<string>;
  reconcileActiveTurns: ReturnType<typeof createResync>["reconcileActiveTurns"];
  refetchMachines: () => Promise<void | never[]>;
  refreshSessions: (proyectos: string[]) => Promise<void>;
  /** Con VM apagada y sin superficies cacheadas en tarea nueva: despierta primero, valida cuentas y devuelve el proveedor real. */
  resolveProviderOnWake?: (targetMachine: string | undefined, preparing?: () => void) => Promise<
    | { provider: string; model: string | null; effort: string | null }
    | { noAccount: true }
    | { passLate: true }
    | null
  >;
  retirarNaciendo: (id: string) => { project: string; row: SessionRow; }[];
  sessionId: Accessor<string | null>;
  setArrancando: ReturnType<typeof createThreadStream>["setArrancando"];
  setError: Setter<string | null>;
  settleTurn: ReturnType<typeof createAttachmentsMount>["settleTurn"];
  sourceIds: Accessor<string[]>;
  taskQueues: ReturnType<typeof createThreadStream>["taskQueues"];
  taskSources: Accessor<Source[] | null>;
  threads: ReturnType<typeof createThreadsStore>;
  traspasos: Accessor<Readonly<Record<string, HandoverState>>>;
  workspaceActivo: Accessor<string | null>;
  workspaceContext: WorkspaceContextPort;
};
