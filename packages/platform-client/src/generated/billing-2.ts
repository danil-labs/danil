// GENERADO por packages/platform-client/scripts/generate.mjs desde contract/billing-v2/openapi/public.openapi.json. No editar a mano.
// repo: danil-labs/danil-contracts; commit: 1c7d16850dc084dd5afab6bc0ca1e4d2b888150b; path: platform/openapi.json; billing-v2: platform/billing-v2/openapi/public.openapi.json platform/billing-v2/schemas/common.v1.schema.json (commit 09c7978726c25c08652918cdae1acd20428e3de3; copiados en contract/billing-v2/)

// Parte 2 de 2 de `billing.ts`, que la reexporta.

import type { AffordableInferenceModel, AmountMicro, CatalogVersion, CheckoutId, Currency, LedgerTransaction, Money, OrganizationId } from "./billing.ts";

export type PaymentLink = {
  payment_link_id: PaymentLinkId;
  organization_id: OrganizationId;
  plan_key: "pro" | "team";
  price: Money;
  /** open: se puede pagar. processing: cobrado, falta activar. paid: plan activo. */
  state: "open" | "processing" | "paid" | "expired" | "revoked";
  expires_at: Timestamp;
};

export type PaymentLinkId = string;

export type PaymentReference = string;

export type PlanKey = "free" | "pro" | "team" | "enterprise";

export type PortalSession = {
  url: string;
  expires_at: Timestamp;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type PortalSessionCreate = {
  /** Rev. 15.2, opcional. La organización que la persona está viendo; solo se compara con la del JWT, nunca la elige. Si no coincide, 409 organization_mismatch sin escribir ni llamar al proveedor. Si se omite, no se compara. */
  organization_id?: OrganizationId;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type Problem = {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  retry_after_s?: number;
  available_mxn_micro?: AmountMicro;
  affordable_model?: AffordableInferenceModel;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type Purchase = {
  purchase_id: PurchaseId;
  checkout_id: CheckoutId;
  state: "creating" | "open" | "paid" | "failed" | "expired";
  url: string | null;
  expires_at: Timestamp | null;
  credits: Money;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type PurchaseCreate = {
  pack_id: string;
  catalog_version: CatalogVersion;
  /** Rev. 15.2, opcional. La organización que la persona está viendo; solo se compara con la del JWT, nunca la elige. Si no coincide, 409 organization_mismatch sin escribir ni llamar al proveedor. Si se omite, no se compara. */
  organization_id?: OrganizationId;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type PurchaseId = string;

export type RateCardVersion = number;

export type Rational = {
  num: string;
  den: string;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type Realm = "danil-platform";

export type ResourceSpec = {
  count: number;
  os: "linux" | "macos" | "windows";
  ram_mib: number;
  vcpu: number | null;
  disk_gib_per_org: number;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type SignedAmountMicro = string;

export type SignedMoney = {
  currency: Currency;
  amount_micro: SignedAmountMicro;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};

export type SubscriptionId = string;

export type SubscriptionState = "none" | "pending_checkout" | "incomplete" | "active" | "canceled_pending" | "suspended" | "terminated";

export type SuspensionReason = "nonpayment" | "cancellation" | "dispute_lost";

export type Timestamp = string;

export type TransactionId = string;

export type TransactionPage = {
  items: Array<LedgerTransaction>;
  next_cursor: string | null;
  /** Campos aditivos: el contrato crece sin recompilar (R10). */
  [key: string]: unknown;
};
