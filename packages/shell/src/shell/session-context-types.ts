import type { EmptyReply, RemovedContext } from "./session-empty.ts";

/** `status` (identity, aditivo): `"blocked"` si la suscripción está suspendida o terminada; ausente = activa. `suspension_reason`: por qué, solo con la suspensión en curso. */
type SessionContext = { context_id: string; org: string; org_name: string | null; plan: string | null; role?: string | null; personal?: boolean; status?: string | null; suspension_reason?: string | null; workspaces?: "all" | "later" };
/** `expired`: identity dio la familia por muerta; Desk la conserva sin sesión hasta que la persona vuelva a entrar o la cierre. */
export type SessionFamily = { family: string; sub?: string; email: string | null; contexts: SessionContext[]; available_contexts?: number; expired?: boolean };
export type ContextGroup = SessionContext & { family: string; email: string | null; available_contexts?: number; expired?: true; sub?: string };
export type SessionStatus = { state: string; error?: string | null; sessions?: SessionFamily[]; default_context?: string | null; empty_reason?: string | null; removed?: RemovedContext[] };
export type ContextReply = EmptyReply;
export type ContextInvoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

