export type Money = { currency: "MXN"; amount_micro: string };

/** Los tipos de movimiento del contrato (`LedgerTransaction.kind`); uno nuevo se lee con la etiqueta genérica. */
const TRANSACTION_KINDS = new Set(["grant_included", "purchase", "usage", "unsettled_recorded", "expire", "refund", "dispute_hold", "dispute_release",
  "dispute_loss", "settle", "adjustment", "gift", "compensation", "forfeit", "reservation_created", "reservation_settled", "reservation_released"]);
/** Qué pasó con un apartado liberado (`hold_outcome` del contrato). */
const HOLD_OUTCOMES = new Set(["returned", "partial", "expired", "closed"]);

/**
 * La etiqueta de un movimiento. Un apartado liberado se nombra por lo que dice Treasury en `hold_outcome`; si no lo
 * dice, queda la etiqueta genérica: aquí no se deduce si algo volvió. Un apartado cobrado solo se llama «sobrante
 * devuelto» cuando `available_change` es positivo; en cero, negativo o sin dato, es un cobro.
 */
export function transactionLabel(item: Record<string, unknown>): string {
  const kind = String(item.kind ?? "");
  if (kind === "reservation_released") {
    const outcome = String(item.hold_outcome ?? "");
    return HOLD_OUTCOMES.has(outcome) ? `web.billing_v2.tx_reservation_${outcome}` : "web.billing_v2.tx_other";
  }
  if (kind === "reservation_settled" && BigInt(transactionAmount(item)?.amount_micro ?? "0") > 0n) return "web.billing_v2.tx_reservation_leftover";
  return TRANSACTION_KINDS.has(kind) ? `web.billing_v2.tx_${kind}` : "web.billing_v2.tx_other";
}

/**
 * Lo que un movimiento sumó o restó al saldo: `available_change`, calculado por Treasury. `changes` trae las dos caras
 * de un apartado y no se suma. Sin el dato, o mal formado, no hay monto.
 */
export function transactionAmount(item: Record<string, unknown>): Money | null {
  const change = item.available_change as Partial<Money> | null | undefined;
  if (change?.currency !== "MXN" || typeof change.amount_micro !== "string" || !/^(0|-?[1-9]\d{0,18})$/.test(change.amount_micro)) return null;
  return { currency: "MXN", amount_micro: change.amount_micro };
}
