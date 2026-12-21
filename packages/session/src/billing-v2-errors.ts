import { STATUS_CATALOG } from "../../ui/src/lib/status/index.ts";
import { PlatformSessionError } from "./platform-session.ts";

export function billingErrorMessage(error: unknown): string {
  if (error instanceof TypeError) return "web.billing_v2.error_network";
  if (error instanceof Error && error.message === "invalid_organization_name") return "web.billing_v2.invalid_name";
  if (!(error instanceof PlatformSessionError)) return "web.billing_v2.error";
  if (error.code && Object.hasOwn(STATUS_CATALOG, error.code)) {
    const key = STATUS_CATALOG[error.code].messageKey;
    if (key.startsWith("web.billing_v2.")) return key;
  }
  if (error.status === 401) return "web.billing_v2.error_session";
  if (error.status === 403) return "web.billing_v2.denied";
  if (error.status === 429) return "web.billing_v2.error_rate_limited";
  if (error.status >= 500) return "web.billing_v2.error_unavailable";
  return "web.billing_v2.error";
}
