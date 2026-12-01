export type Money = { currency: "MXN"; amount_micro: string };

/** Los tipos de movimiento del contrato (`LedgerTransaction.kind`); uno nuevo se lee con la etiqueta genérica. */
export const TRANSACTION_KINDS = new Set(["grant_included", "purchase", "usage", "unsettled_recorded", "expire", "refund", "dispute_hold", "dispute_release",
  "dispute_loss", "settle", "adjustment", "gift", "compensation", "forfeit", "reservation_created", "reservation_settled", "reservation_released"]);
/** Lo que se puede gastar sube con estas cubetas… */
const SPENDABLE = ["included", "purchased", "gift", "compensation"];
/** …y baja con estas: retenciones y deuda. */
const WITHHELD = ["dispute_hold", "unsettled_usage", "refund_obligation", "inference_hold"];

/**
 * El efecto de un movimiento en lo disponible: la suma de `changes` en las cubetas gastables menos las retenidas,
 * como `available` del saldo. Una cubeta desconocida o mal formada no cuenta; sin cubetas conocidas no hay monto.
 */
export function transactionAmount(item: Record<string, unknown>): Money | null {
  const changes = item.changes && typeof item.changes === "object" ? item.changes as Record<string, unknown> : null;
  if (!changes) return null;
  let total = 0n;
  let seen = false;
  for (const [bucket, sign] of [...SPENDABLE.map(key => [key, 1n] as const), ...WITHHELD.map(key => [key, -1n] as const)]) {
    const value = changes[bucket] as { amount_micro?: unknown } | undefined;
    if (typeof value?.amount_micro !== "string" || !/^-?(0|[1-9]\d{0,18})$/.test(value.amount_micro)) continue;
    total += sign * BigInt(value.amount_micro);
    seen = true;
  }
  return seen ? { currency: "MXN", amount_micro: String(total) } : null;
}
