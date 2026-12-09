/**
 * Fachada de estados de máquina sobre el catálogo único (`./status/`).
 * Conserva `classifyMachineFailure` y `machineFailureView` mientras migran sus consumidores.
 */
import { type WordKey, word } from "../words.ts";
import { STATUS_CATALOG, codeOf, statusOf } from "./status/index.ts";

export * from "./status/index.ts";

export type MachineLifecycleKind =
  | "ready"
  | "stopped"
  | "waking"
  | "queued"
  | "no_capacity"
  | "plan_blocked"
  | "storage_busy"
  | "start_failed"
  | "start_timeout"
  | "unreachable"
  | "outdated"
  | "org_mismatch"
  | "queue_full";

export type MachineFailureTone = "neutral" | "warning" | "error";

export type MachineFailureAction = "retry" | "reconnect" | "billing" | "switch_org" | "update";

export type MachineFailureView = {
  kind: MachineLifecycleKind;
  tone: MachineFailureTone;
  messageKey: WordKey;
  params?: Record<string, string | number>;
  action?: MachineFailureAction;
};

export type FormattedMachineFailure = {
  kind: MachineLifecycleKind;
  tone: MachineFailureTone;
  message: string;
  action?: MachineFailureAction;
};

export type MachineFailureContext = {
  machineName?: string;
  wakes?: boolean;
  power?: string;
  state?: string;
  lang?: "es" | "en";
  otherOrg?: boolean;
  inactiveOrg?: boolean;
};

const MACHINE_CODES = /*#__PURE__*/ new Set([
  "unknown_machine",
  "inactive_organization",
  "machine_stopped",
  "machine_starting",
  "machine_suspended",
  "machine_unreachable",
  "machine_off",
  "machine_asleep",
  "machine_outdated",
  "machine_lost",
  "machine_timeout",
  "app_unavailable",
  "insufficient_capacity",
  "entitlement_revoked",
  "entitlement_suspended",
  "plan_blocked",
  "no_capacity",
  "suspended",
  "storage_busy",
  "membership_unavailable",
  "not_remotely_startable",
  "start_failed",
  "start_timeout",
  "version_mismatch",
  "license_required",
  "operation_in_progress",
  "queue_full",
  "payload_too_large",
  "runs_on_denied",
  "machine_not_found",
  "machine_start_unavailable",
]);

const MACHINE_TRANSPORT_CODES = /*#__PURE__*/ new Set([
  "machine_off",
  "machine_stopped",
  "machine_starting",
  "machine_suspended",
  "machine_lost",
  "machine_timeout",
  "machine_unreachable",
  "app_unavailable",
  "plan_blocked",
  "entitlement_revoked",
  "suspended",
  "operation_in_progress",
]);

export function isMachineTransportError(error: unknown): boolean {
  const code = codeOf(error);
  return code !== null && MACHINE_TRANSPORT_CODES.has(code);
}

export function extractMachineErrorCode(error: unknown): { code: string; detail: string | null } | null {
  const code = codeOf(error);
  if (!code || !MACHINE_CODES.has(code)) return null;
  const rawDetail =
    error && typeof error === "object" && typeof (error as { detail?: unknown }).detail === "string"
      ? ((error as { detail: string }).detail.trim() || null)
      : null;
  return { code, detail: rawDetail };
}

function legacyKindAndTone(code: string, messageKey: string): { kind: MachineLifecycleKind; tone: MachineFailureTone } {
  switch (code) {
    case "inactive_organization":
    case "unknown_machine":
    case "machine_not_found":
    case "runs_on_denied":
      return { kind: "org_mismatch", tone: "warning" };
    case "no_capacity":
    case "insufficient_capacity":
      return { kind: "no_capacity", tone: "warning" };
    case "plan_blocked":
    case "entitlement_revoked":
    case "entitlement_suspended":
    case "suspended":
    case "machine_suspended":
    case "license_required":
      return { kind: "plan_blocked", tone: "warning" };
    case "storage_busy":
      return { kind: "storage_busy", tone: "warning" };
    case "queue_full":
    case "payload_too_large":
      return { kind: "queue_full", tone: "warning" };
    case "start_timeout":
      return { kind: "start_timeout", tone: "error" };
    case "start_failed":
    case "machine_start_unavailable":
      return { kind: "start_failed", tone: "error" };
    case "version_mismatch":
    case "machine_outdated":
      return { kind: "outdated", tone: "warning" };
    case "machine_starting":
    case "operation_in_progress":
      return { kind: "waking", tone: "neutral" };
    case "machine_stopped":
    case "machine_off":
      return { kind: messageKey === "web.machines.off_action" ? "stopped" : "stopped", tone: "neutral" };
    case "not_remotely_startable":
    case "machine_asleep":
    case "machine_unreachable":
      return { kind: "unreachable", tone: "neutral" };
    case "machine_lost":
    case "app_unavailable":
    case "machine_timeout":
      return { kind: "unreachable", tone: "warning" };
    default:
      return { kind: "unreachable", tone: STATUS_CATALOG[code]?.clase === "error" ? "error" : "neutral" };
  }
}

function legacyAction(code: string, action?: string): MachineFailureAction | undefined {
  if (code === "machine_lost" || code === "app_unavailable") return "reconnect";
  if (code === "no_capacity" || code === "insufficient_capacity" || code === "storage_busy") return "retry";
  if (action === "update_engine") return "update";
  if (action === "retry" || action === "reconnect" || action === "billing" || action === "switch_org") return action;
  return undefined;
}

export function classifyMachineFailure(error: unknown, ctx: MachineFailureContext = {}): MachineFailureView | null {
  const extracted = extractMachineErrorCode(error);
  if (!extracted) return null;

  const status = statusOf(error, ctx);
  const fallbackName = ctx.lang === "en" ? "your machine" : "tu máquina";
  const name = ctx.machineName?.trim() || fallbackName;
  const knownState = (ctx.state ?? ctx.power ?? "").trim();

  // Mantiene compatibilidad de clave con consumidores legados mientras migran a `statusOf`.
  let messageKey =
    typeof status.what === "string" ? ("web.machines.lost_calm" as WordKey) : (status.what.clave as WordKey);
  if (status.code === "license_required") messageKey = "web.machines.plan_blocked";
  if (status.code === "machine_lost" || status.code === "app_unavailable" || status.code === "machine_timeout") {
    messageKey = "web.machines.lost_calm";
  }

  let { kind, tone } = legacyKindAndTone(status.code, messageKey);
  let action = legacyAction(status.code, status.action);

  // `machine_off` sin `wakes` y sin estado `stopped` reporta `unreachable` en la fachada heredada.
  if (
    (status.code === "machine_off" || status.code === "membership_unavailable")
    && knownState !== "stopped"
    && messageKey === "web.machines.off_action"
  ) {
    kind = "unreachable";
  }
  if (status.code === "membership_unavailable") {
    const canWake = typeof ctx.wakes === "boolean" ? ctx.wakes : Boolean((error as { canWake?: unknown })?.canWake);
    messageKey = canWake ? "web.machines.stopped_wakes" : "web.machines.off_action";
    kind = canWake ? "stopped" : "unreachable";
    tone = "neutral";
    action = canWake ? undefined : "reconnect";
  }
  if (status.code === "machine_stopped" && knownState !== "stopped" && messageKey === "web.machines.off_action") {
    messageKey = "web.machines.stopped_wakes";
    action = undefined;
  }

  const params =
    messageKey === "web.machines.org_mismatch" ? undefined : { name };

  return {
    kind,
    tone,
    messageKey,
    ...(params ? { params } : {}),
    ...(action ? { action } : {}),
  };
}

export function machineFailureView(
  error: unknown,
  lang: "es" | "en",
  ctx: MachineFailureContext = {},
): FormattedMachineFailure | null {
  const view = classifyMachineFailure(error, ctx);
  if (!view) return null;
  const fallbackName = lang === "en" ? "your machine" : "tu máquina";
  const params = view.params
    ? { ...view.params, name: ctx.machineName?.trim() || fallbackName }
    : undefined;
  return {
    kind: view.kind,
    tone: view.tone,
    message: word(lang, view.messageKey, params),
    ...(view.action ? { action: view.action } : {}),
  };
}
