import "../../../../ui/src/locales/danilPhrases";
import { t } from "../../../../ui/src/lib/i18n";

/** Extrae el código cerrado de un rechazo del cliente de plataforma. */
export function platformRefusalCode(error: unknown): string | null {
  if (typeof error === "string" && error) return error;
  if (error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  return null;
}

/** Traduce un rechazo cerrado de la plataforma sin convertir fallos transitorios o de permiso en «motor sin Router». */
export function platformErrorMessage(error: unknown): string {
  switch (platformRefusalCode(error)) {
    case "policy_changed":
    case "revision_conflict":
    case "engine_workspace_mismatch":
      return t("settings.accounts.free.policy_changed");
    case "rate_limited":
      return t("danil.error.rate_limited");
    case "temporarily_unavailable":
    case "unavailable":
    case "binding_proof_invalid":
    case "binding_required":
    case "assignment_conflict":
      return t("danil.error.unavailable");
    case "no_session":
    case "not_connected":
      return t("danil.error.not_connected");
    case "no_access":
      return t("danil.error.workspace_not_found");
    case "not_offered":
      return t("danil.error.unsupported");
    case "consent_required":
    case "consent_revoked":
      return t("settings.accounts.free.error_save");
    default:
      return t("settings.accounts.free.unavailable");
  }
}

export function freeRouterUnsupportedMessage(): string {
  return t("danil.error.unsupported");
}
