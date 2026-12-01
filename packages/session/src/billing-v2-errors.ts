import { PlatformSessionError } from "./platform-session.ts";

/**
 * El `code` del borde o de treasury dice qué puede hacer la persona; el genérico queda para lo que no se reconoce.
 * Lo usan `/billing` (`BillingPlan`, #1334) y «Crear workspace» (`CreateWorkspacePlan`), para que digan lo mismo.
 */
const CODE_MESSAGES: Record<string, string> = {
  invalid_session: "web.billing_v2.error_session",
  unauthenticated: "web.billing_v2.error_session",
  billing_unavailable: "web.billing_v2.error_unavailable",
  payment_provider_unavailable: "web.billing_v2.error_unavailable",
  promotion_code_unavailable: "web.billing_v2.error_promotion_unavailable",
  organization_reservation_limit_reached: "web.billing_v2.error_reservation_limit",
  idempotency_key_reused: "web.billing_v2.error_checkout_in_progress",
  subscription_already_active: "web.billing_v2.error_already_active",
  organization_has_agreement: "web.billing_v2.error_agreement",
  catalog_version_stale: "web.billing_v2.error_catalog_stale",
  plan_not_sellable: "web.billing_v2.error_not_sellable",
  variant_not_sellable: "web.billing_v2.error_not_sellable",
  plan_price_pending: "web.billing_v2.error_not_sellable",
  invalid_request: "web.billing_v2.error_invalid_request",
  checkout_disabled: "web.billing_v2.error_checkout_disabled",
  // La organización elegida aún no tiene un workspace accesible (recién comprada o con sus workspaces archivados).
  workspace_forbidden: "web.billing_v2.error_org_not_ready",
  workspace_selection_required: "web.billing_v2.error_org_not_ready",
};

export function billingErrorMessage(error: unknown) {
  if (error instanceof TypeError) return "web.billing_v2.error_network";
  if (error instanceof Error && error.message === "invalid_organization_name") return "web.billing_v2.invalid_name";
  if (!(error instanceof PlatformSessionError)) return "web.billing_v2.error";
  const known = error.code ? CODE_MESSAGES[error.code] : undefined;
  if (known) return known;
  if (error.status === 401) return "web.billing_v2.error_session";
  if (error.status === 403) return "web.billing_v2.denied";
  if (error.status === 429) return "web.billing_v2.error_rate_limited";
  if (error.status >= 500) return "web.billing_v2.error_unavailable";
  return "web.billing_v2.error";
}
