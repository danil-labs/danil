import type { Status } from "../status/types.ts";

/**
 * Si una petición de Danil Credits se aceptaría ahora, dicho por treasury (`danil_credits.state` de
 * `GET /v1/credits/balance`). La app nunca lo calcula con el saldo: `null` es «no lo sabemos» y no cambia nada.
 */
export type DanilCreditsState = "available" | "no_balance" | "not_admitted";

const STATES: readonly DanilCreditsState[] = ["available", "no_balance", "not_admitted"];

export function danilCreditsState(body: unknown): DanilCreditsState | null {
  const state = (body as { danil_credits?: { state?: unknown } | null } | null | undefined)?.danil_credits?.state;
  return STATES.find((known) => known === state) ?? null;
}

/** El veredicto y a quién se le dice. `personal` y `canBuy` en `null`: no se sabe, y no se afirma ni se ofrece. */
export type CreditsAccess = { state: DanilCreditsState | null; personal: boolean | null; canBuy: boolean | null };

/** Compran los mismos roles que en `/billing` (`credits.purchase`); el servidor vuelve a decidir. */
export const canBuyCredits = (role: string | null | undefined): boolean | null => (role ? role === "owner" || role === "admin" : null);

export type CreditsNotice = { reason: "no_balance" | "not_admitted"; title: string; body: string; buy: boolean };

/** Con el aviso a la vista se vuelve a preguntar así de seguido: comprar, o que compre otra persona, lo quita solo. */
export const CREDITS_RECHECK_MS = 30_000;

/** Treasury dijo que no se puede usar; «no lo sabemos» no cuenta. */
export const isCreditsBlocked = (access: CreditsAccess | null | undefined) => access?.state === "no_balance" || access?.state === "not_admitted";

/** El aviso antes de enviar con Danil Credits elegido, o `null` si se puede usar o no se sabe. */
export function creditsNotice(access: CreditsAccess | null | undefined): CreditsNotice | null {
  const reason = access?.state;
  if (!access || !reason || reason === "available") return null;
  const ask = !access.personal && access.canBuy === false;
  return {
    reason,
    // `not_admitted` puede ser temporal o de una sola persona (su presupuesto, el tope por hora): no se culpa a la organización.
    title: reason === "not_admitted" ? "chat.credits_notice.not_admitted.title" : `chat.credits_notice.no_balance.${access.personal ? "personal" : "org"}`,
    body: ask ? `chat.credits_notice.${reason}.ask_admin` : "chat.credits_notice.own_account",
    buy: reason === "no_balance" && access.canBuy === true,
  };
}

const REJECTED = new Set(["sin_saldo", "insufficient_credits", "insufficient_funds", "inference_not_admitted"]);

/** Un rechazo de Danil Credits que el motor cuenta igual falte saldo o no se admita (todo 402 le llega igual). */
export const isCreditsRejection = (status: Pick<Status, "code">, model: string | null | undefined) => Boolean(model?.startsWith("danil-credits/")) && REJECTED.has(status.code);

/**
 * La fila de ese rechazo con la causa que da el servidor. Sin ella (no contestó, o ya cambió) no se afirma que falte
 * saldo ni se ofrece comprar.
 */
export function creditsRejection(status: Status, access: CreditsAccess | null | undefined): Status {
  const notice = creditsNotice(access);
  return {
    ...status,
    what: { clave: notice?.title ?? "chat.credits_notice.rejected" },
    action: "switch_account",
    secondaryAction: notice?.buy ? "top_up" : undefined,
  };
}

/**
 * El modelo del último mensaje de la persona antes de `index`: con ese se pidió el turno que falló ahí. La fila de un
 * permiso o de una pregunta contestados también es de la persona, pero no pide un turno.
 */
export function modelOfTurn(msgs: readonly object[], index: number): string | null {
  for (let i = Math.min(index, msgs.length) - 1; i >= 0; i--) {
    const msg = msgs[i] as { role?: string; model?: string | null; permission?: unknown; respuestas?: unknown };
    if (msg.role === "user" && !msg.permission && !msg.respuestas) return msg.model ?? null;
  }
  return null;
}
