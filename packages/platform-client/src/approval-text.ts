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

/** El nombre solo se muestra si el servidor lo comprobó; si no, el identificador y que no se pudo comprobar. */
function objectText(approval: Approval, say: ApprovalSay): string | null {
  const { object } = approval.facts;
  if (!object) return null;
  if (object.name && object.name_verified) return object.id ? `${object.name} (${object.id})` : object.name;
  return say("chat.approval.object_unverified", { id: object.id ?? object.type });
}

/** El importe que escribió el servidor o, si no lo mandó, los centavos según la moneda. */
function amountText(amount: NonNullable<Approval["summary"]["amount"]>, locale: string): string {
  if (amount.display) return amount.display;
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: amount.currency, currencyDisplay: "code" });
  return money.format(amount.value / 10 ** (money.resolvedOptions().maximumFractionDigits ?? 2));
}

export function approvalText(approval: Approval, say: ApprovalSay, locale: string): { title: string; effect: string | null; rows: ApprovalRow[] } {
  const { summary, facts } = approval;
  const where = plain(summary.where, locale);
  const loses = plain(summary.loses, locale);
  const object = objectText(approval, say);
  const row = (key: string, value: string, code?: boolean): ApprovalRow => ({ label: say(`chat.approval.fact.${key}`), value, ...(code ? { code } : {}) });
  return {
    title: plain(summary.title, locale) || say("chat.approval.generic_title", { tool: facts.tool }),
    effect: loses ? say(approval.kind === "delete" ? "chat.approval.loses" : "chat.approval.effect", { what: loses }) : null,
    rows: [
      ...(where ? [row("where", where)] : []),
      ...(object ? [row("object", object)] : []),
      ...(summary.quantity !== null ? [row("quantity", String(summary.quantity))] : []),
      ...(summary.amount ? [row("amount", amountText(summary.amount, locale))] : []),
      ...(summary.environment === "test" ? [row("mode", say("chat.approval.mode_test"))] : []),
      row("plugin", `${facts.plugin.name} · ${say(`chat.approval.tier.${facts.plugin.tier ?? "unknown"}`)}`),
      row("tool", facts.tool, true),
      // Siempre: el título lo escribe el autor del plugin. Marcados, para que un nombre no imite un hecho del servidor.
      ...facts.arguments_preview
        .filter((arg) => !(facts.object?.name_verified && arg.value === facts.object.id))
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

/** El aviso a la tarea tras decidir. Solo la despierta: quien autoriza es el servidor, no este texto. */
export const approvalMessage = (id: string, rejected: boolean, say: ApprovalSay) =>
  say(rejected ? "chat.approval.message.reject" : "chat.approval.message.approve", { id });
