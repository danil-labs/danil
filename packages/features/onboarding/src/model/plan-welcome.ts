/**
 * Reglas de la bienvenida después de pagar (F1 y F8 del onboarding web, 2026-12-01). Sin red: las usa
 * `screens/PlanWelcome.tsx` y los reintentos de `queries/plan-welcome.ts`.
 */

/** Identity (`POST /v1/identity/organizations/{org}/name`, `normalizeReservationName`): NFC, trim, 1 a 80 caracteres. */
export const NAME_MAX = 80;

export const cleanName = (value: string) => value.normalize("NFC").trim();

export function validName(value: string): boolean {
  const name = cleanName(value);
  return name.length > 0 && [...name].length <= NAME_MAX && !/[\u0000-\u001f\u007f-\u009f<>]/u.test(name);
}

/** Team y su edición Business (Business es Team con agentes precargados, no otro plan) y Enterprise nombran su organización. */
export const organizationPlan = (plan: string | undefined) => plan === "team" || plan === "business" || plan === "enterprise";

/**
 * Qué hacer con un fallo:
 * - `transient`: propagación todavía en curso (503, 409, 429, 5xx de pasarela o la red). Se reintenta en silencio,
 *   acotado; si se agota, la persona ve «Reintentar» y la carga neutra nunca se queda girando sola.
 * - `not_yet`: el borde aún no deja crear el workspace desde la web (404/501, o 403 de selección). Se entra a la app.
 * - `workspace_limit` / `admin_required`: definitivos, con su frase; reintentar no los arregla.
 * - `persistent`: cualquier otro; se dice y se ofrece reintentar, sin repetir lo que ya se hizo.
 */
export type WelcomeFailure = "transient" | "not_yet" | "workspace_limit" | "admin_required" | "persistent";

const TRANSIENT_STATUS = new Set([409, 425, 429, 500, 502, 503, 504]);

export function welcomeFailure(error: unknown, notYet: (error: unknown) => boolean): WelcomeFailure {
  const refusal = (error ?? {}) as { status?: unknown; detail?: unknown; code?: unknown };
  const code = refusal.detail ?? refusal.code;
  if (code === "workspace_limit") return "workspace_limit";
  if (code === "admin_required") return "admin_required";
  if (notYet(error)) return "not_yet";
  if (code === "unavailable" || (typeof refusal.status === "number" && TRANSIENT_STATUS.has(refusal.status))) return "transient";
  return "persistent";
}
