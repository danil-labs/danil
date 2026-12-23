import { useCallback, useEffect, useRef, useState } from "react";
import { approvalMessage, approvalNoticeId, approvalNoticeKey, type ApprovalSay, noticeOf } from "../../../../packages/platform-client/src/approval-text.ts";
import { createUntoldNotices, type Decision, noticeScope, UNTOLD_KEY } from "../../../../packages/platform-client/src/approval-notices.ts";
import { type Approval, approvalView, decideApproval, findApproval, listApprovals, taskApprovals } from "../../../../packages/platform-client/src/extension-approvals.ts";
import { writeSessionCopy } from "../../../../packages/ui/src/lib/session-copies.ts";
import { messagingEdgeOrigin } from "./messagingFrame";

const EDGE_ORIGIN = messagingEdgeOrigin({ EXPO_PUBLIC_DANIL_EDGE_ORIGIN: process.env.EXPO_PUBLIC_DANIL_EDGE_ORIGIN });
const TICK_MS = 30_000;
const OPEN = new Set(["decide", "continue", "waiting_admin", "waiting_other"]);

/** Lo decidido que la tarea no sabe todavía. La cola del cuadro vive en memoria: esto es lo que queda al recargar. */
export const untoldNotices = createUntoldNotices({
  read: () => globalThis.localStorage?.getItem(UNTOLD_KEY) ?? null,
  write: (value) => { if (globalThis.localStorage) writeSessionCopy(UNTOLD_KEY, value); },
});

export type ApprovalDecision = "approve" | "reject" | "continue";
/** `error`: el servidor no pudo; `notice`: ya no estaba pendiente o falta avisar a la tarea. */
export type ApprovalOutcome = { notice: string } | { error: unknown } | null;

/** Decide en el servidor, sin avisar a ninguna tarea. */
export async function decideLinked(approval: Approval, decision: ApprovalDecision, context?: string): Promise<ApprovalOutcome> {
  try {
    if (decision !== "continue") await decideApproval(approval.approval_id, decision, { context }, { origin: EDGE_ORIGIN });
    return null;
  } catch (error) {
    const known = approvalNoticeKey(error);
    return known ? { notice: known } : { error };
  }
}

export type LinkedApproval = { approval: Approval; context: string };

/** La del enlace, en la organización que la tenga, o, sin id, las pendientes de la activa (`contexts[0]`). */
export async function readLinked(id: string, contexts: readonly string[], cursor?: string): Promise<{ items: LinkedApproval[]; nextCursor: string | null }> {
  const deps = { origin: EDGE_ORIGIN };
  if (!id) {
    const page = await listApprovals({ status: "pending", cursor }, { context: contexts[0] }, deps);
    return { items: page.items.map((approval) => ({ approval, context: contexts[0] })), nextCursor: page.nextCursor };
  }
  const found = await findApproval(id, contexts.map((context) => ({ context })), deps);
  return { items: found ? [{ approval: found.approval, context: found.scope.context }] : [], nextCursor: null };
}

/**
 * Las aprobaciones que espera la tarea abierta. Se leen al abrirla, al terminar cada turno y tras decidir; no hay
 * sondeo. `context` es el de la organización de la tarea, no el de la activa. Decidir no enciende la máquina: el
 * aviso a la tarea sale por `send`, como un mensaje escrito: si está ocupada espera en su cola, con la misma clave
 * (`waiting`: ya está ahí).
 */
export function useTaskApprovals(task: string, context: string | undefined, enabled: boolean, running: boolean, send: (text: string, id: string) => Promise<boolean>, waiting: (id: string) => boolean, say: ApprovalSay) {
  const [items, setItems] = useState<readonly Approval[]>([]);
  const [told, setTold] = useState<ReadonlySet<string>>(new Set());
  /** Avisadas y con un turno ya cerrado: la tarjeta se retira. */
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const toldNow = useRef(told);
  toldNow.current = told;
  /** La clave del aviso de una aprobada en otro lado: no es la de la decisión, que pudo haber salido ya. */
  const again = useRef(new Map<string, string>());
  /** Lo que decidió aquí la persona: volver a avisar repite esa decisión, nunca la contraria. */
  const mine = useRef(new Map<string, Decision>());
  /** Decididas aquí antes de recargar y sin avisar. */
  const [untold, setUntold] = useState<ReadonlySet<string>>(new Set());
  const scope = noticeScope(context, task);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [now, setNow] = useState(Date.now);
  const flight = useRef<AbortController | null>(null);
  /** La tarea a la vista y las tarjetas que la persona tocó, al momento: lo que vuelve tarde no cae en otra tarea. */
  const shown = useRef(task);
  shown.current = task;
  const keep = useRef(new Set<string>());
  const mark = (id: string) => { keep.current.add(id); setTouched(new Set(keep.current)); };

  const load = useCallback(async () => {
    flight.current?.abort();
    const read = new AbortController();
    flight.current = read;
    try {
      const found = await taskApprovals(task, [...new Set([...keep.current, ...untoldNotices.ids(scope)])], { context, signal: read.signal }, { origin: EDGE_ORIGIN });
      if (read.signal.aborted) return;
      const pending = untoldNotices.pending(scope, found);
      for (const [id, decision] of pending) mine.current.set(id, decision);
      setUntold(new Set([...pending].filter(([id, decision]) => !waiting(approvalNoticeId(id, decision === "reject"))).map(([id]) => id)));
      setNow(Date.now());
      setItems(found);
    } catch {
      // Lo ya pintado se queda; el agente también da el enlace `approve_url`.
    }
  }, [task, context, scope, waiting]);

  useEffect(() => {
    setItems([]);
    setUntold(new Set());
    setTold(new Set());
    setClosed(new Set());
    again.current = new Map();
    mine.current = new Map();
    keep.current = new Set();
    setTouched(new Set());
    return () => flight.current?.abort();
  }, [task, context]);
  // Al abrir, aunque haya un turno en marcha, y al terminar cada turno.
  useEffect(() => { if (enabled) void load(); }, [load, enabled]);
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current && !running && enabled) {
      setClosed(toldNow.current);
      for (const id of toldNow.current) keep.current.delete(id);
      void load();
    }
    ran.current = running;
  }, [load, enabled, running]);
  useEffect(() => {
    if (!items.length) return;
    const clock = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(clock);
  }, [items.length]);

  const decide = useCallback(async (approval: Approval, decision: ApprovalDecision): Promise<ApprovalOutcome> => {
    const id = approval.approval_id;
    const refused = await decideLinked(approval, decision, context);
    if (refused && "error" in refused) return refused;
    if (!refused && decision !== "continue") untoldNotices.keep(scope, id, decision);
    if (shown.current !== task) return refused;
    mark(id);
    if (refused) {
      void load();
      return refused;
    }
    // Decidir ya valió. El aviso espera en la cola si la tarea está ocupada; solo si ni eso se pudo queda un botón.
    if (decision !== "continue") mine.current.set(id, decision);
    const notice = noticeOf(approval, mine.current.get(id), again.current);
    const sent = await send(approvalMessage(id, notice.rejected, say), notice.id).catch(() => false);
    if (sent) setTold((ids) => new Set([...ids, id]));
    void load();
    return sent ? null : { notice: "chat.approval.not_told" };
  }, [context, load, say, scope, send, task]);

  const open = items.filter((item) => !closed.has(item.approval_id) && (touched.has(item.approval_id) || untold.has(item.approval_id) || OPEN.has(approvalView(item, now))));
  return { approvals: open, told, untold, now, decide };
}
