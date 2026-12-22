/**
 * Lo que dice la tarjeta de aprobación, igual en la web, Desk y el teléfono. Cada superficie pone su
 * traductor (`say`) y su lengua; las claves son `chat.approval.*`.
 */
import type { Approval, LocalizedOrPlain } from "./extension-approvals.ts";
import { resolveLocalizedRailLabel } from "./extensions-cache.ts";

export type ApprovalSay = (key: string, vars?: Record<string, string>) => string;
export type ApprovalRow = { label: string; value: string; code?: boolean };

const plain = (value: LocalizedOrPlain | null, locale: string) =>
  value === null ? "" : typeof value === "string" ? value : resolveLocalizedRailLabel(value, locale);

/** El nombre solo se muestra si el servidor lo comprobó; si no, se dice, y el identificador queda en el detalle. */
function objectText({ facts: { object } }: Approval, say: ApprovalSay): string | null {
  if (!object) return null;
  return object.name && object.name_verified ? object.name : say("chat.approval.object_unverified");
}

/** El importe que escribió el servidor o, si no lo mandó, los centavos según la moneda. */
function amountText(amount: NonNullable<Approval["summary"]["amount"]>, locale: string): string {
  if (amount.display) return amount.display;
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: amount.currency, currencyDisplay: "code" });
  return money.format(amount.value / 10 ** (money.resolvedOptions().maximumFractionDigits ?? 2));
}

/** Los orígenes que no hace falta señalar en la tarjeta: van en el detalle. */
const KNOWN_TIERS = new Set<string | null | undefined>(["first_party", "verified"]);

/** `rows`: lo que hace falta para decidir. `details`: identificadores, herramienta y argumentos, tras «Ver detalle». */
export function approvalText(approval: Approval, say: ApprovalSay, locale: string): { title: string; effect: string | null; rows: ApprovalRow[]; details: ApprovalRow[] } {
  const { summary, facts } = approval;
  const where = plain(summary.where, locale);
  const loses = plain(summary.loses, locale);
  const title = plain(summary.title, locale) || say("chat.approval.generic_title", { tool: facts.tool });
  const object = objectText(approval, say);
  const objectId = facts.object ? facts.object.id ?? facts.object.type : null;
  const row = (key: string, value: string, code?: boolean): ApprovalRow => ({ label: say(`chat.approval.fact.${key}`), value, ...(code ? { code } : {}) });
  const plugin = row("plugin", `${facts.plugin.name} · ${say(`chat.approval.tier.${facts.plugin.tier ?? "unknown"}`)}`);
  // «Real» solo cambia la decisión cuando hay dinero; una prueba se dice siempre.
  const mode = summary.environment === "test" || summary.environment === "live" ? [row("mode", say(`chat.approval.mode_${summary.environment}`))] : [];
  const modeMatters = summary.environment === "test" || approval.kind === "money";
  const known = KNOWN_TIERS.has(facts.plugin.tier);
  return {
    title,
    effect: loses ? say(approval.kind === "delete" ? "chat.approval.loses" : "chat.approval.effect", { what: loses }) : null,
    rows: [
      ...(where ? [row("where", where)] : []),
      ...(object ? [row("object", object)] : []),
      ...(summary.quantity !== null ? [row("quantity", String(summary.quantity))] : []),
      ...(summary.amount ? [row("amount", amountText(summary.amount, locale))] : []),
      ...(modeMatters ? mode : []),
      ...(known ? [] : [plugin]),
    ],
    details: [
      ...(modeMatters ? [] : mode),
      ...(known ? [plugin] : []),
      row("tool", facts.tool, true),
      ...(objectId ? [row("object_id", objectId, true)] : []),
      // Siempre: el título lo escribe el autor del plugin. Marcados, para que un nombre no imite un hecho del servidor.
      ...facts.arguments_preview
        .map((arg) => ({ label: say("chat.approval.fact.argument", { name: arg.name }), value: arg.value, code: true })),
      ...(approval.agent_note ? [row("agent_says", approval.agent_note)] : []),
    ],
  };
}

/** Rechazos que son noticia y no fallo: alguien se adelantó, venció o hace falta otra persona. */
const NOTICES = new Set(["approval_already_decided", "approval_already_used", "approval_expired", "approval_not_found", "organization_admin_required"]);

/** La clave del aviso de un rechazo del servidor, o `null` si es un fallo de verdad. */
export function approvalNoticeKey(error: unknown): string | null {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
  return typeof code === "string" && NOTICES.has(code) ? `chat.approval.error.${code}` : null;
}

/** La clave del aviso de una decisión: la misma en cada intento, para que el motor no lo mande dos veces. */
export const approvalNoticeId = (id: string, rejected: boolean) => `approval-${id}-${rejected ? "reject" : "approve"}`;

/** El aviso a la tarea tras decidir. Solo la despierta: quien autoriza es el servidor, no este texto. */
export const approvalMessage = (id: string, rejected: boolean, say: ApprovalSay) =>
  say(rejected ? "chat.approval.message.reject" : "chat.approval.message.approve", { id });
