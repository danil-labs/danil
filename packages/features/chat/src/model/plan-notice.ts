/**
 * El aviso de vencimiento junto al composer (decisiones de Mauricio, 2026-12-01), según plan y rol:
 *
 * - Team, Business o Enterprise suspendidos: quien paga ve solo «Reactivar plan»; quien no paga, que hable con
 *   el administrador y la opción de volver a su cuenta personal, sin acciones de cobro.
 * - Pro suspendido: «Reactivar Pro» o «Descargar Danil Desktop», con el saldo comprado aparte del incluido
 *   cuando treasury lo da.
 *
 * Nunca ofrece descargar una copia ni promete días de conservación: los respaldos los define Infra. Solo
 * decide qué se pinta; enviar lo bloquea (o no) el servidor.
 */

import { hasBusinessChannels } from "../../../../platform-client/src/plan-rules.ts";

/** Lo que el aviso lee del plan (`PlanAccess` de platform-client), sin depender del cliente. */
export type NoticePlan = { plan_key: string; state: string; edition: string | null; payer: boolean | null };

export type PlanNotice =
  | { kind: "team_owner"; plan: string }
  | { kind: "team_member"; plan: string }
  | { kind: "pro_expired"; plan: string };

/** El nombre comercial que se enseña: Business es Team con su edición, nunca otro plan. */
const PLAN_NAMES: Record<string, string> = { pro: "Pro", team: "Team", business: "Business", enterprise: "Enterprise" };

export function planNotice(access: NoticePlan | null): PlanNotice | null {
  if (!access || access.state !== "suspended") return null;
  if (access.plan_key === "pro") return { kind: "pro_expired", plan: PLAN_NAMES.pro };
  if (access.plan_key !== "team" && access.plan_key !== "enterprise") return null;
  // La misma regla que el riel y el recorrido: Enterprise se nombra Enterprise; Team con edición Business, Business.
  const name = PLAN_NAMES[access.plan_key === "team" && hasBusinessChannels(access) ? "business" : access.plan_key];
  // Sin saber quién paga no se ofrece cobrar: el aviso de miembro no tiene acciones de pago.
  return { kind: access.payer === true ? "team_owner" : "team_member", plan: name };
}

/** La línea de saldo de Pro: el comprado aparte del incluido; `null` si treasury no dio el comprado (sin el dato no se adivina). */
export type CreditsLine = { key: "chat.plan_notice.pro.credits_split" | "chat.plan_notice.pro.credits_purchased"; purchased: number; included: number | null };

export function creditsLine(split: { purchased: number | null; included: number | null } | null): CreditsLine | null {
  if (!split || split.purchased === null) return null;
  return split.included === null
    ? { key: "chat.plan_notice.pro.credits_purchased", purchased: split.purchased, included: null }
    : { key: "chat.plan_notice.pro.credits_split", purchased: split.purchased, included: split.included };
}
