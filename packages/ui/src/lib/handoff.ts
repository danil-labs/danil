type PendingMessage = { text: string; attachments?: readonly string[] };
/** `pendingMessage` in `submitting`: the engine sends it from its queue, so no optimistic bubble shows it. */
export type HandoffPresentation = ({ queueItemId: string } & ({ phase: "waiting-close"; pendingMessage: PendingMessage }
  | { phase: "submitting"; pendingMessage?: PendingMessage } | { phase: "awaiting-start" })) | null;

export type ConversationScope = { workspace: string | null; generation: number; project: string; session: string; route?: { headers: Record<string, string> } };
export type HandoffView = { stopping: boolean; pending: { queueItemId: string; phase: "waiting-close" | "submitting" | "awaiting-start" } | null; error: unknown | null; released: boolean };

export type HandoffFact = { scope: ConversationScope } & ({ kind: "terminal" | "started" | "accepted" | "handed-over" } | { kind: "dispatching"; itemIds: readonly string[]; by?: "engine" } | { kind: "rejected"; error: unknown } | { kind: "queue-removed"; queueItemId: string });
export type ConversationHandoffDeps = {
  current: () => { workspace: string | null; generation: number };
  runtime: {
    active: (scope: ConversationScope) => boolean;
    stop: (scope: ConversationScope) => Promise<unknown>;
    /** The task's engine sends its queue by itself: the turn that starts after the stopped one is the message's. */
    dispatches?: (scope: ConversationScope) => boolean;
    onStopSettled?: (scope: ConversationScope, outcome: "acknowledged" | "declined" | "failed") => void;
  };
  queue: { message: (scope: ConversationScope, id: string) => { text: string; attachments?: readonly string[] } | undefined; select: (scope: ConversationScope, id: string) => boolean; release: (scope: ConversationScope, id: string) => void; failed: (scope: ConversationScope, id: string, error: unknown) => void };
};
