/** Lo que decide la página de un link de pago (`PaymentLinkCheckout`), sin pantalla ni red. */
export type PaymentLinkState = "open" | "processing" | "paid" | "expired" | "revoked";

export const isPaymentLinkId = (id: string) => /^plnk_[0-9a-f]{32}$/.test(id);

/** El estado del link como lo espera `followCheckout`. Solo `paid` es definitivo: el aviso de Stripe puede llegar después de que el link venza. */
export function linkCheckoutStatus(state: PaymentLinkState) {
  if (state === "paid") return { state: "active" as const, terminal: true };
  return { state: state === "processing" ? "paid" as const : "pending" as const, terminal: false };
}

/** El 409 que solo dice que el link cambió de estado mientras la página estaba abierta. */
export const linkClosedByServer = (code: string | null | undefined) =>
  code === "payment_link_paid" || code === "payment_link_expired" || code === "payment_link_revoked";
