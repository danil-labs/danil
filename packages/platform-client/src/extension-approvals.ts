/**
 * Aprobaciones de una persona (`connectors-v1`, danil-workspace#637 § 3.4): algo que pidió un agente y
 * que el servidor no ejecuta hasta que alguien con sesión lo decide. El servidor manda el resumen y los
 * hechos ya resueltos; aquí solo se leen con tolerancia y se decide. Un `kind` desconocido no se descarta:
 * se muestra con el resumen que venga.
 */
import { sendExtensionsRequest, type ExtensionsCallOptions, type ExtensionsTransportDeps } from "./extensions.ts";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired" | "consumed";
export type ApprovalKind = "delete" | "send" | "money" | "install_plugin" | "other";
export type ApprovalTier = "first_party" | "verified" | "organization";
export type LocalizedOrPlain = string | { es: string; en?: string };

export type Approval = {
  approval_id: string;
  kind: ApprovalKind;
  status: ApprovalStatus;
  summary: {
    title: LocalizedOrPlain | null;
    where: LocalizedOrPlain | null;
    loses: LocalizedOrPlain | null;
    quantity: number | null;
    amount: { value: string; currency: string | null } | null;
    environment: string | null;
  };
  /** Lo que el autor del plugin no puede suavizar: lo arma el servidor y se muestra siempre. */
  facts: {
    tool: string;
    plugin: { id: string; name: string; tier: ApprovalTier | null };
    object: { type: string; id: string | null; name: string | null; name_verified: boolean } | null;
    arguments_preview: { name: string; value: string }[];
  };
  agent_note: string | null;
  origin: { machine_id: string | null; task_id: string | null; workspace_id: string | null };
  can_approve: boolean;
  requires_admin: boolean;
  decide_by: string | null;
  use_by: string | null;
  created_at: string | null;
};

export type ApprovalPage = { items: Approval[]; next_cursor: string | null };

const STATUSES = new Set<string>(["pending", "approved", "rejected", "expired", "consumed"]);
const KINDS = new Set<string>(["delete", "send", "money", "install_plugin"]);
const TIERS = new Set<string>(["first_party", "verified", "organization"]);
const APPROVAL_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Tope de lo que se pinta de cada texto, por si el servidor manda de más. */
const MAX_TEXT = 280;

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
/** Texto de una línea: sin saltos ni caracteres de control o de dirección, que servirían para disfrazar un nombre. */
const line = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const clean = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, " ").replace(/\s+/g, " ").trim();
  return clean ? (clean.length > MAX_TEXT ? `${clean.slice(0, MAX_TEXT - 1)}…` : clean) : null;
};
const localized = (v: unknown): LocalizedOrPlain | null => {
  if (!isObj(v)) return line(v);
  const es = line(v.es);
  const en = line(v.en);
  if (!es) return en;
  return en ? { es, en } : { es };
};
const date = (v: unknown): string | null => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null);

export const isApprovalId = (value: unknown): value is string => typeof value === "string" && APPROVAL_ID_RE.test(value);

/** Una aprobación del servidor, o `null` si no trae con qué identificarla o decidirla. */
export function approvalOf(raw: unknown): Approval | null {
  if (!isObj(raw) || !isApprovalId(raw.approval_id) || !STATUSES.has(raw.status as string)) return null;
  const facts = isObj(raw.facts) ? raw.facts : {};
  const plugin = isObj(facts.plugin) ? facts.plugin : {};
  const tool = line(facts.tool);
  const pluginId = line(plugin.id);
  // Sin saber qué herramienta de qué plugin es, no se ofrece aprobar nada.
  if (!tool || !pluginId) return null;
  const summary = isObj(raw.summary) ? raw.summary : {};
  const amount = isObj(summary.amount) ? summary.amount : null;
  const amountValue = amount ? line(typeof amount.value === "number" ? String(amount.value) : amount.value) : null;
  const object = isObj(facts.object) ? facts.object : null;
  const origin = isObj(raw.origin) ? raw.origin : {};
  return {
    approval_id: raw.approval_id.toLowerCase(),
    kind: KINDS.has(raw.kind as string) ? (raw.kind as ApprovalKind) : "other",
    status: raw.status as ApprovalStatus,
    summary: {
      title: localized(summary.title),
      where: localized(summary.where),
      loses: localized(summary.loses),
      quantity: typeof summary.quantity === "number" && Number.isFinite(summary.quantity) ? summary.quantity : null,
      amount: amountValue ? { value: amountValue, currency: line(amount!.currency) } : null,
      environment: line(summary.environment),
    },
    facts: {
      tool,
      plugin: { id: pluginId, name: line(plugin.name) ?? pluginId, tier: TIERS.has(plugin.tier as string) ? (plugin.tier as ApprovalTier) : null },
      object: object
        ? { type: line(object.type) ?? "", id: line(object.id), name: line(object.name), name_verified: object.name_verified === true }
        : null,
      arguments_preview: (Array.isArray(facts.arguments_preview) ? facts.arguments_preview : []).flatMap((arg) => {
        const name = isObj(arg) ? line(arg.name) : null;
        return name ? [{ name, value: line(String((arg as Record<string, unknown>).value ?? "")) ?? "" }] : [];
      }),
    },
    agent_note: line(raw.agent_note),
    origin: { machine_id: line(origin.machine_id), task_id: line(origin.task_id), workspace_id: line(origin.workspace_id) },
    can_approve: raw.can_approve === true,
    requires_admin: raw.requires_admin === true,
    decide_by: date(raw.decide_by),
    use_by: date(raw.use_by),
    created_at: date(raw.created_at),
  };
}

export type ApprovalView = "decide" | "continue" | "waiting_admin" | "waiting_other" | "approved" | "rejected" | "expired" | "consumed";

/** Qué ofrece la tarjeta ahora. El reloj solo quita botones: quien hace cumplir los plazos es el servidor. */
export function approvalView(approval: Pick<Approval, "status" | "can_approve" | "requires_admin" | "decide_by" | "use_by">, now: number): ApprovalView {
  const past = (at: string | null) => at !== null && Date.parse(at) <= now;
  if (approval.status === "approved") return past(approval.use_by) ? "expired" : approval.can_approve ? "continue" : "approved";
  if (approval.status !== "pending") return approval.status;
  if (past(approval.decide_by)) return "expired";
  if (approval.can_approve) return "decide";
  return approval.requires_admin ? "waiting_admin" : "waiting_other";
}

export type ApprovalQuery = { taskId?: string; status?: "pending" | "approved"; cursor?: string; limit?: number };

/** `GET /v1/extensions/approvals`: las de una tarea o, sin `taskId`, las que quien consulta puede ver. */
export async function listApprovals(query: ApprovalQuery, options: ExtensionsCallOptions = {}, deps: ExtensionsTransportDeps = {}): Promise<ApprovalPage> {
  const params = new URLSearchParams();
  if (query.taskId) params.set("task_id", query.taskId);
  if (query.status) params.set("status", query.status);
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.limit) params.set("limit", String(Math.min(50, Math.max(1, Math.trunc(query.limit)))));
  const search = params.toString();
  const raw = await sendExtensionsRequest<unknown>("GET", `/v1/extensions/approvals${search ? `?${search}` : ""}`, undefined, options, deps);
  if (!isObj(raw) || !Array.isArray(raw.items)) throw new Error("bad_approvals");
  return { items: raw.items.flatMap((item) => approvalOf(item) ?? []), next_cursor: line(raw.next_cursor) };
}

const approvalPath = (id: string, action = "") => {
  if (!isApprovalId(id)) throw new Error("bad_approval_id");
  return `/v1/extensions/approvals/${id}${action}`;
};
const readOne = (raw: unknown): Approval => {
  const approval = approvalOf(isObj(raw) && isObj(raw.approval) ? raw.approval : raw);
  if (!approval) throw new Error("bad_approval");
  return approval;
};

/** `GET /v1/extensions/approvals/{id}`. */
export async function getApproval(id: string, options: ExtensionsCallOptions = {}, deps: ExtensionsTransportDeps = {}): Promise<Approval> {
  return readOne(await sendExtensionsRequest<unknown>("GET", approvalPath(id), undefined, options, deps));
}

/** `POST …/{id}:approve` o `:reject`. No devuelve la aprobación: quien pinta la relee, y así un cuerpo distinto no se toma por fallo. */
export async function decideApproval(id: string, decision: "approve" | "reject", options: ExtensionsCallOptions = {}, deps: ExtensionsTransportDeps = {}): Promise<void> {
  await sendExtensionsRequest<unknown>("POST", approvalPath(id, `:${decision}`), {}, options, deps);
}
