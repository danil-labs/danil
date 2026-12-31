/**
 * La línea de estado bajo «Tu plan: …» (`/billing`): qué pasa con el plan y cuándo, con lo que devuelve
 * `GET /v1/billing/organization`. Solo decide; las palabras y la fecha las pone `BillingPlanStatus`.
 *
 * `cancel_at` y `payment_method_required` son aditivos y opcionales en el contrato: si no llegan, la línea cae a
 * `cancel_at_period_end` y `current_period_end`, que ya existían. Una fecha ilegible no se muestra (no hay línea).
 */
export type PlanStatusInput = {
  state?: string | null;
  suspension_reason?: string | null;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean | null;
  cancel_at?: string | null;
  payment_method_required?: boolean | null;
};

/** `unknown`: la respuesta de un miembro dice que está en pausa, sin el motivo. */
type SuspensionCause = "nonpayment" | "dispute_lost" | "cancellation" | "unknown";

export type PlanStatus =
  /** Activo por una promoción sin método de pago: termina en `date` salvo que se agregue uno. */
  | { kind: "needs_payment_method"; date: string }
  /** Termina en `date` y nadie lo va a renovar. */
  | { kind: "ends"; date: string }
  /** Se cobra y se renueva solo en `date`. */
  | { kind: "renews"; date: string }
  /** En pausa: `cause` dice por qué y, con ello, qué hacer. */
  | { kind: "suspended"; cause: SuspensionCause };

const valid = (value: string | null | undefined): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value));

export function planStatus(org: PlanStatusInput | null | undefined): PlanStatus | null {
  if (!org) return null;
  if (org.state === "suspended") {
    if (org.suspension_reason === undefined) return { kind: "suspended", cause: "unknown" };
    const cause = org.suspension_reason === "dispute_lost" || org.suspension_reason === "cancellation" ? org.suspension_reason : "nonpayment";
    return { kind: "suspended", cause };
  }
  if (org.state !== "active" && org.state !== "canceled_pending") return null;
  if (org.payment_method_required === true && valid(org.cancel_at)) return { kind: "needs_payment_method", date: org.cancel_at };
  if (valid(org.cancel_at)) return { kind: "ends", date: org.cancel_at };
  const end = valid(org.current_period_end) ? org.current_period_end : null;
  if (!end) return null;
  if (org.cancel_at_period_end === true || org.state === "canceled_pending") return { kind: "ends", date: end };
  return { kind: "renews", date: end };
}
