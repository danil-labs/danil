/**
 * Aprobaciones en el chat, sin red: qué llamadas del hilo respondieron `approval_required` (el código lo
 * pone el servidor en el RESULTADO de la herramienta; el texto del agente no cuenta) y cuáles se pintan.
 */
import { approvalView, isApprovalId, type Approval } from "../../../../platform-client/src/extension-approvals.ts";
import type { Msg } from "./messageTypes.ts";
import { extractToolResultData } from "./pluginChatCards.ts";

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** El `approval_id` de un resultado `approval_required`, o `null`. */
export function requiredApprovalId(result: unknown): string | null {
  const data = extractToolResultData(result);
  if (!isObj(data)) return null;
  const error = isObj(data.error) ? data.error : null;
  if (data.code !== "approval_required" && data.error !== "approval_required" && error?.code !== "approval_required") return null;
  const id = data.approval_id ?? error?.approval_id;
  return isApprovalId(id) ? id.toLowerCase() : null;
}

/** Las aprobaciones que pidió el hilo, sin repetir y en orden. Cambia solo cuando llega una nueva. */
export function requiredApprovalIds(msgs: readonly Pick<Msg, "paso">[]): string[] {
  const ids = new Set<string>();
  for (const msg of msgs) {
    const id = msg.paso?.mcpApp ? requiredApprovalId(msg.paso.mcpApp.result) : null;
    if (id) ids.add(id);
  }
  return [...ids];
}

/** Si el hilo incluye algún paso de herramienta (MCP o CLI/shell) que pueda haber creado una aprobación en el Hub. */
export const hasToolStep = (msgs: readonly Pick<Msg, "paso">[]): boolean =>
  msgs.some((msg) => Boolean(msg.paso));

/** Lo que sigue esperando a alguien: por decidir, por continuar o en manos de otra persona. */
export const isOpenApproval = (approval: Approval, now: number): boolean =>
  ["decide", "continue", "waiting_admin", "waiting_other"].includes(approvalView(approval, now));
