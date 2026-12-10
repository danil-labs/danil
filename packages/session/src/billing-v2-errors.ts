import { STATUS_CATALOG, statusOf, type Status } from "../../ui/src/lib/status/index.ts";
import { PlatformSessionError } from "./platform-session.ts";

/**
 * Traduce errores de `/billing` y «Crear workspace» a partir del catálogo único de estados.
 * El 429 entra como `quota_limit` (`rate_limited`) con `Retry-After` cuando el borde lo envía.
 */
export function billingErrorStatus(error: unknown): Status {
  if (error instanceof TypeError) {
    return statusOf({ code: "sin_red" });
  }
  if (error instanceof Error && error.message === "invalid_organization_name") {
    return {
      code: "invalid_organization_name",
      clase: "action_required",
      what: { clave: "web.billing_v2.invalid_name" },
      detail: "",
      reportable: false,
    };
  }
  if (error instanceof PlatformSessionError) {
    if (error.code && Object.hasOwn(STATUS_CATALOG, error.code)) {
      return statusOf({ code: error.code, status: error.status });
    }
    if (error.status === 401) return statusOf({ code: "invalid_session" });
    if (error.status === 403) return { ...statusOf({ code: "forbidden" }), what: { clave: "web.billing_v2.denied" } };
    if (error.status === 429) return statusOf({ code: "rate_limited" });
    if (error.status >= 500) return statusOf({ code: "billing_unavailable" });
  }
  return { ...statusOf(error), what: { clave: "web.billing_v2.error" } };
}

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
