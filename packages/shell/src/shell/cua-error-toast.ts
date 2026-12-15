import { t } from "../../../ui/src/lib/i18n.ts";

export type CuaErrorKey =
  | "shell.cua.error.disabled_on_machine"
  | "shell.cua.error.permissions_pending"
  | "shell.cua.error.permission_denied"
  | "shell.cua.error.not_installed"
  | "shell.cua.error.actor_busy"
  | "shell.cua.error.screen_locked"
  | "shell.cua.error.secure_input"
  | "shell.cua.error.killswitch_failed"
  | "shell.cua.error.workspace_required"
  | "shell.cua.error.sensitive_app_blocked"
  | "shell.cua.error.app_policy_blocked"
  | "shell.cua.error.act_not_allowed"
  | "shell.cua.error.helper_unhealthy"
  | "shell.cua.error.stopped_by_user"
  | "shell.cua.error.generic";

const CODE_TO_KEY: Readonly<Record<string, CuaErrorKey>> = {
  cua_disabled_on_machine: "shell.cua.error.disabled_on_machine",
  permissions_pending: "shell.cua.error.permissions_pending",
  cua_permission_denied: "shell.cua.error.permission_denied",
  cua_not_installed: "shell.cua.error.not_installed",
  cua_actor_busy: "shell.cua.error.actor_busy",
  cua_screen_locked: "shell.cua.error.screen_locked",
  cua_secure_input: "shell.cua.error.secure_input",
  cua_killswitch_failed: "shell.cua.error.killswitch_failed",
  cua_workspace_required: "shell.cua.error.workspace_required",
  cua_sensitive_app_blocked: "shell.cua.error.sensitive_app_blocked",
  cua_app_policy_blocked: "shell.cua.error.app_policy_blocked",
  cua_act_not_allowed: "shell.cua.error.act_not_allowed",
  cua_helper_unhealthy: "shell.cua.error.helper_unhealthy",
  cua_stopped_by_user: "shell.cua.error.stopped_by_user",
};

const KNOWN_PATTERNS: ReadonlyArray<readonly [RegExp, CuaErrorKey]> = [
  [/permissions_pending|exit status:?\s*75\b/i, "shell.cua.error.permissions_pending"],
  [/\bcua_disabled_on_machine\b/i, "shell.cua.error.disabled_on_machine"],
  [/\bcua_permission_denied\b/i, "shell.cua.error.permission_denied"],
  [/\bcua_not_installed\b/i, "shell.cua.error.not_installed"],
  [/\bcua_actor_busy\b/i, "shell.cua.error.actor_busy"],
  [/\bcua_screen_locked\b/i, "shell.cua.error.screen_locked"],
  [/\bcua_secure_input\b/i, "shell.cua.error.secure_input"],
  [/\bcua_killswitch_failed\b/i, "shell.cua.error.killswitch_failed"],
  [/\bcua_workspace_required\b/i, "shell.cua.error.workspace_required"],
  [/\bcua_sensitive_app_blocked\b/i, "shell.cua.error.sensitive_app_blocked"],
  [/\bcua_app_policy_blocked\b/i, "shell.cua.error.app_policy_blocked"],
  [/\bcua_act_not_allowed\b/i, "shell.cua.error.act_not_allowed"],
  [/\bcua_helper_unhealthy\b/i, "shell.cua.error.helper_unhealthy"],
  [/\bcua_stopped_by_user\b/i, "shell.cua.error.stopped_by_user"],
];

/** Clasifica códigos y mensajes crudos de Control de Pantalla a una clave i18n segura (sin filtrar detalles crudos). */
export function resolveCuaErrorKey(
  code: string | null | undefined,
  rawMessage: string | null | undefined,
): CuaErrorKey {
  const normalizedCode = code?.trim().toLowerCase() ?? "";
  if (normalizedCode && normalizedCode in CODE_TO_KEY) {
    return CODE_TO_KEY[normalizedCode];
  }
  const haystack = `${normalizedCode} ${rawMessage ?? ""}`;
  for (const [pattern, key] of KNOWN_PATTERNS) {
    if (pattern.test(haystack)) return key;
  }
  return "shell.cua.error.generic";
}

/** Traduce un error del store de Control de Pantalla a prosa clara para el `<Toast>`. */
export function formatCuaErrorToast(
  code: string | null | undefined,
  rawMessage: string | null | undefined,
): string {
  switch (resolveCuaErrorKey(code, rawMessage)) {
    case "shell.cua.error.disabled_on_machine":
      return t("shell.cua.error.disabled_on_machine");
    case "shell.cua.error.permissions_pending":
      return t("shell.cua.error.permissions_pending");
    case "shell.cua.error.permission_denied":
      return t("shell.cua.error.permission_denied");
    case "shell.cua.error.not_installed":
      return t("shell.cua.error.not_installed");
    case "shell.cua.error.actor_busy":
      return t("shell.cua.error.actor_busy");
    case "shell.cua.error.screen_locked":
      return t("shell.cua.error.screen_locked");
    case "shell.cua.error.secure_input":
      return t("shell.cua.error.secure_input");
    case "shell.cua.error.killswitch_failed":
      return t("shell.cua.error.killswitch_failed");
    case "shell.cua.error.workspace_required":
      return t("shell.cua.error.workspace_required");
    case "shell.cua.error.sensitive_app_blocked":
      return t("shell.cua.error.sensitive_app_blocked");
    case "shell.cua.error.app_policy_blocked":
      return t("shell.cua.error.app_policy_blocked");
    case "shell.cua.error.act_not_allowed":
      return t("shell.cua.error.act_not_allowed");
    case "shell.cua.error.helper_unhealthy":
      return t("shell.cua.error.helper_unhealthy");
    case "shell.cua.error.stopped_by_user":
      return t("shell.cua.error.stopped_by_user");
    case "shell.cua.error.generic":
      return t("shell.cua.error.generic");
  }
}
