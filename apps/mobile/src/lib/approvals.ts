import { useCallback, useEffect, useRef, useState } from "react";
import { approvalMessage, approvalNoticeKey, type ApprovalSay } from "../../../../packages/platform-client/src/approval-text.ts";
import { type Approval, approvalView, decideApproval, getApproval, listApprovals } from "../../../../packages/platform-client/src/extension-approvals.ts";
import { messagingEdgeOrigin } from "./messagingFrame";

const EDGE_ORIGIN = messagingEdgeOrigin({ EXPO_PUBLIC_DANIL_EDGE_ORIGIN: process.env.EXPO_PUBLIC_DANIL_EDGE_ORIGIN });
const TICK_MS = 30_000;
const OPEN = new Set(["decide", "continue", "waiting_admin", "waiting_other"]);

export type ApprovalDecision = "approve" | "reject" | "continue";
/** `error`: el servidor no pudo; `notice`: ya no estaba pendiente o falta avisar a la tarea. */
export type ApprovalOutcome = { notice: string } | { error: unknown } | null;

/** Decide en el servidor; sin tarea abierta a la que avisar (la hoja de `?approval`). */
export async function decideLinked(approval: Approval, decision: ApprovalDecision, context?: string): Promise<ApprovalOutcome> {
  try {
    if (decision !== "continue") await decideApproval(approval.approval_id, decision, { context }, { origin: EDGE_ORIGIN });
    return null;
  } catch (error) {
    const known = approvalNoticeKey(error);
    return known ? { notice: known } : { error };
  }
}

/** La del enlace (vacío si no existe o es de otra organización) o, sin id, las pendientes de la organización activa. */
export async function readLinked(id: string): Promise<Approval[]> {
  const deps = { origin: EDGE_ORIGIN };
  if (!id) return listApprovals({ status: "pending" }, {}, deps);
  try {
    return [await getApproval(id, {}, deps)];
  } catch (error) {
    if ((error as { status?: number } | null)?.status === 404) return [];
    throw error;
  }
}

/**
 * Las aprobaciones que espera la tarea abierta. Se leen al abrirla, al terminar cada turno y tras decidir; no hay
 * sondeo. `context` es el de la organización de la tarea, no el de la activa. Decidir no enciende la máquina: el
 * aviso a la tarea sale por `send`, como un mensaje escrito.
 */
export function useTaskApprovals(task: string, context: string | undefined, enabled: boolean, running: boolean, send: (text: string) => Promise<boolean>, say: ApprovalSay) {
  const [items, setItems] = useState<readonly Approval[]>([]);
  const [told, setTold] = useState<ReadonlySet<string>>(new Set());
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [now, setNow] = useState(Date.now);
  const flight = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    flight.current?.abort();
    const mine = new AbortController();
    flight.current = mine;
    try {
      const found = await listApprovals({ taskId: task }, { context, signal: mine.signal }, { origin: EDGE_ORIGIN });
      if (mine.signal.aborted) return;
      setNow(Date.now());
      setItems(found);
    } catch {
      // Lo ya pintado se queda; el agente también da el enlace `approve_url`.
    }
  }, [task, context]);

  useEffect(() => {
    setItems([]);
    setTold(new Set());
    setTouched(new Set());
    return () => flight.current?.abort();
  }, [task, context]);
  useEffect(() => { if (enabled && !running) void load(); }, [load, enabled, running]);
  useEffect(() => {
    if (!items.length) return;
    const clock = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(clock);
  }, [items.length]);

  const decide = useCallback(async (approval: Approval, decision: ApprovalDecision): Promise<ApprovalOutcome> => {
    const id = approval.approval_id;
    const refused = await decideLinked(approval, decision, context);
    if (refused && "error" in refused) return refused;
    setTouched((ids) => new Set([...ids, id]));
    if (refused) {
      void load();
      return refused;
    }
    // Decidir ya valió: si el aviso no sale, queda «Continuar» y no se pierde la decisión.
    const sent = await send(approvalMessage(id, decision === "reject", say)).catch(() => false);
    if (sent) setTold((ids) => new Set([...ids, id]));
    void load();
    return sent ? null : { notice: "chat.approval.not_told" };
  }, [context, load, say, send]);

  const open = items.filter((item) => !told.has(item.approval_id) && (touched.has(item.approval_id) || OPEN.has(approvalView(item, now))));
  return { approvals: open, now, decide };
}
