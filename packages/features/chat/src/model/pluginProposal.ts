/**
 * Propuestas de instalación de plugins en el chat: un agente llama a la herramienta del núcleo
 * `plugins_propose` (`POST /v1/extensions/proposals`) y su resultado es la propuesta. Funciones
 * puras: reconocer la llamada, leer la propuesta y decidir qué muestra la tarjeta.
 */
import type { ExtensionProposal } from "../../../../platform-client/src/extensions.ts";
import { extractToolResultData } from "./pluginChatCards.ts";
import type { McpAppCall } from "./transcript.ts";

const TOOL = "plugins_propose";

/** `plugins_propose`, con o sin prefijo de ranura MCP (`mcp__danil__…`, `danil__…`, `mcp_danil_…`). */
export function isPluginProposalCall(call: Pick<McpAppCall, "tool"> | undefined): boolean {
  const name = call?.tool?.trim().toLowerCase() ?? "";
  return name === TOOL || name.endsWith(`_${TOOL}`) || name.endsWith(`·${TOOL}`);
}

export type ProposalRef = { proposalId: string | null; extensionId: string; reason: string | null; status: ExtensionProposal["status"] | null };

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const asString = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const STATUSES = new Set(["pending", "approved", "rejected"]);

/** La propuesta del resultado (plano o en `{ proposal }`); si no llegó, lo pedido en los argumentos. */
export function readProposal(call: Pick<McpAppCall, "arguments" | "result">): ProposalRef | null {
  const data = asRecord(extractToolResultData(call.result));
  const rec = asRecord(data?.proposal) ?? data;
  const args = asRecord(call.arguments);
  const extensionId = asString(rec?.extension_id) ?? asString(args?.extension_id);
  if (!extensionId) return null;
  const status = asString(rec?.status);
  return {
    proposalId: asString(rec?.proposal_id),
    extensionId,
    reason: asString(rec?.reason) ?? asString(args?.reason),
    status: status && STATUSES.has(status) ? (status as ExtensionProposal["status"]) : null,
  };
}

/** La propuesta viva de la lista: por id; sin id, la más reciente pendiente del mismo plugin. */
export function findLiveProposal(ref: ProposalRef, live: readonly ExtensionProposal[]): ExtensionProposal | null {
  if (ref.proposalId) return live.find((p) => p.proposal_id === ref.proposalId) ?? null;
  const same = live.filter((p) => p.extension_id === ref.extensionId && p.status === "pending");
  return same.sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

export type ProposalView =
  | { kind: "approved" }
  | { kind: "rejected" }
  | { kind: "plan_required" }
  | { kind: "review" }
  | { kind: "waiting_admin" };

/** Qué muestra la tarjeta: el estado vivo manda sobre el del resultado; en Free no se ofrece instalar. */
export function proposalView(input: {
  status: ExtensionProposal["status"] | null;
  isAdmin: boolean;
  plan: string | null;
  planLocked?: boolean;
}): ProposalView {
  if (input.status === "approved") return { kind: "approved" };
  if (input.status === "rejected") return { kind: "rejected" };
  if (!input.isAdmin) return { kind: "waiting_admin" };
  if (input.planLocked || (input.plan ?? "").trim().toLowerCase() === "free") return { kind: "plan_required" };
  return { kind: "review" };
}
