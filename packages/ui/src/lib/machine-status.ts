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

const LEGACY_FLEET_MESSAGE = /^(unknown_machine)\s*\([^)]+\)$/;

const MACHINE_MESSAGE_PREFIX = "web.machines.";

function isMachineCode(code: string): boolean {
  const entry = STATUS_CATALOG[code];
  if (!entry) return false;
  return (
    entry.messageKey.startsWith(MACHINE_MESSAGE_PREFIX)
    || code === "app_unavailable"
    || code === "membership_unavailable"
    || code === "operation_in_progress"
  );
}

/** True si el error indica máquina apagada, arrancando, suspendida o sin enlace. */
export function isMachineTransportError(error: unknown): boolean {
  const extracted = extractMachineErrorCode(error);
  if (!extracted) return false;
  return STATUS_CATALOG[extracted.code]?.reachable === false;
}

/** Extrae un código conocido de error de máquina desde FleetError, HostError u objeto estructurado. */
export function extractMachineErrorCode(error: unknown): { code: string; detail: string | null } | null {
  let code = codeOf(error);
  if (!code && error instanceof Error) {
    const match = LEGACY_FLEET_MESSAGE.exec(error.message.trim());
    if (match?.[1]) code = match[1];
  }
  if (!code || !isMachineCode(code)) return null;
  const rawDetail =
    error && typeof error === "object" && "detail" in error && typeof (error as { detail?: unknown }).detail === "string"
      ? (error as { detail: string }).detail.trim() || null
      : null;
  return { code, detail: rawDetail };
}

function legacyKindAndTone(code: string): { kind: MachineLifecycleKind; tone: MachineFailureTone } {
  switch (code) {
    case "unknown_machine":
    case "inactive_organization":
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
      return { kind: "stopped", tone: "neutral" };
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
  if (code === "machine_lost" || code === "app_unavailable" || code === "machine_unreachable") return "reconnect";
  if (code === "no_capacity" || code === "insufficient_capacity" || code === "storage_busy") return "retry";
  if (code === "version_mismatch" || code === "machine_outdated" || action === "update_engine") return "update";
  if (action === "reauth" || action === "open_desktop") return "reconnect";
  if (action === "select_org" || action === "select_workspace") return "switch_org";
  if (action === "manage_plan") return "billing";
  if (action === "retry") return "retry";
  return undefined;
}

export function classifyMachineFailure(error: unknown, ctx: MachineFailureContext = {}): MachineFailureView | null {
  const extracted = extractMachineErrorCode(error);
  if (!extracted) return null;

  const normalizedInput = error instanceof Error && !("code" in error) ? { code: extracted.code } : error;
  const status = statusOf(normalizedInput, ctx);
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

  let { kind, tone } = legacyKindAndTone(status.code);
  let action = legacyAction(status.code, status.action);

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

  const params = messageKey === "web.machines.org_mismatch" ? undefined : { name };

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
