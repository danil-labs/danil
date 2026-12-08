/**
 * Única fuente de estados humanos y traducción de fallos de máquina para Danil Web, Desk y Móvil (`/m/`).
 *
 * Regla de producto: ningún código crudo (`unknown_machine`, `machine_stopped`, `machine_unreachable`,
 * `insufficient_capacity`, `entitlement_revoked`, `start_failed`, `start_timeout`, `storage_busy`, etc.)
 * llega nunca a la interfaz. Una VM apagada o encendiéndose es un estado neutro, nunca un error en rojo.
 */
import { type WordKey, word } from "../words.ts";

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

export type MachineFailureAction = "retry" | "reconnect" | "wake" | "billing" | "switch_org" | "update";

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
  /** Estado conocido de la máquina (`stopped`, `suspended`, `starting`, `offline`, `online`). */
  state?: string;
  lang?: "es" | "en";
  /** `true` si la máquina pertenece a otra organización de la persona; `false` si no. */
  otherOrg?: boolean;
  /** `true` si el fallo viene del pool por pertenecer a una organización inactiva. */
  inactiveOrg?: boolean;
};

const KNOWN_ERROR_PATTERN =
  /\b(unknown_machine|inactive_organization|machine_stopped|machine_starting|machine_suspended|machine_unreachable|machine_off|machine_asleep|machine_outdated|machine_lost|machine_timeout|app_unavailable|insufficient_capacity|entitlement_revoked|plan_blocked|no_capacity|suspended|storage_busy|membership_unavailable|not_remotely_startable|start_failed|start_timeout|version_mismatch|license_required|operation_in_progress|queue_full|payload_too_large|runs_on_denied|machine_not_found|machine_start_unavailable)\b/;

const MACHINE_TRANSPORT_CODES = new Set([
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

/** True si el error contiene un código de transporte/disponibilidad de máquina (apagada, encendiéndose, pausada o sin enlace). */
export function isMachineTransportError(error: unknown): boolean {
  const extracted = extractMachineErrorCode(error);
  return extracted !== null && MACHINE_TRANSPORT_CODES.has(extracted.code);
}

/** Extrae un código conocido de error de máquina desde FleetError, HostError, objeto plano o Error.message. */
export function extractMachineErrorCode(error: unknown): { code: string; detail: string | null } | null {
  if (!error) return null;
  if (typeof error === "object") {
    const e = error as { code?: unknown; detail?: unknown; message?: unknown };
    const rawCode = typeof e.code === "string" ? e.code.trim() : "";
    const rawDetail = typeof e.detail === "string" ? e.detail.trim() : null;
    if (rawCode && KNOWN_ERROR_PATTERN.test(rawCode)) {
      return { code: rawCode, detail: rawDetail };
    }
    if (rawDetail && KNOWN_ERROR_PATTERN.test(rawDetail)) {
      return { code: rawDetail, detail: rawCode || null };
    }
    if (e.detail && typeof e.detail === "object") {
      const nested = extractMachineErrorCode(e.detail);
      if (nested) return nested;
    }
    if (typeof e.message === "string") {
      const m = KNOWN_ERROR_PATTERN.exec(e.message);
      if (m?.[1]) return { code: m[1], detail: rawDetail };
    }
  }
  if (typeof error === "string") {
    const m = KNOWN_ERROR_PATTERN.exec(error);
    if (m?.[1]) return { code: m[1], detail: null };
  }
  return null;
}

/**
 * Clasifica un fallo de máquina en un estado humano estructurado (`MachineFailureView`),
 * o `null` si el error no pertenece al ciclo de vida de máquinas.
 */
export function classifyMachineFailure(error: unknown, ctx: MachineFailureContext = {}): MachineFailureView | null {
  const extracted = extractMachineErrorCode(error);
  if (!extracted) return null;
  const fallbackName = ctx.lang === "en" ? "your machine" : "tu máquina";
  const name = ctx.machineName?.trim() || fallbackName;
  const canWake =
    typeof ctx.wakes === "boolean"
      ? ctx.wakes
      : typeof (error as { canWake?: unknown } | null)?.canWake === "boolean"
        ? Boolean((error as { canWake?: boolean }).canWake)
        : false;
  const { code, detail } = extracted;

  if (code === "inactive_organization" || detail === "inactive_organization" || (code === "machine_off" && ctx.inactiveOrg)) {
    return { kind: "org_mismatch", tone: "warning", messageKey: "web.machines.org_mismatch", action: "switch_org" };
  }
  if (code === "unknown_machine" || code === "machine_not_found") {
    return {
      kind: "org_mismatch",
      tone: "warning",
      messageKey: "web.machines.org_mismatch",
      action: ctx.otherOrg === false ? "retry" : "switch_org",
    };
  }
  if (code === "no_capacity" || code === "insufficient_capacity" || detail === "insufficient_capacity") {
    return { kind: "no_capacity", tone: "warning", messageKey: "web.machines.no_capacity", params: { name }, action: "retry" };
  }
  if (
    code === "plan_blocked"
    || code === "entitlement_revoked"
    || code === "suspended"
    || code === "machine_suspended"
    || code === "license_required"
    || detail === "entitlement_revoked"
    || detail === "suspended"
    || detail === "machine_suspended"
  ) {
    return { kind: "plan_blocked", tone: "warning", messageKey: "web.machines.plan_blocked", params: { name }, action: "billing" };
  }
  if (code === "storage_busy" || detail === "storage_busy") {
    return { kind: "storage_busy", tone: "warning", messageKey: "web.machines.storage_busy", params: { name }, action: "retry" };
  }
  if (code === "queue_full") {
    return { kind: "queue_full", tone: "warning", messageKey: "web.machines.queue_full", params: { name } };
  }
  if (code === "payload_too_large") {
    return { kind: "queue_full", tone: "warning", messageKey: "web.machines.payload_too_large", params: { name } };
  }
  if (code === "runs_on_denied") {
    return { kind: "org_mismatch", tone: "warning", messageKey: "web.machines.runs_on_denied", params: { name }, action: "switch_org" };
  }
  if (code === "start_timeout" || (code === "machine_timeout" && detail === "start")) {
    return { kind: "start_timeout", tone: "error", messageKey: "web.machines.start_timeout", params: { name }, action: "retry" };
  }
  if (code === "start_failed" || detail === "start_failed" || code === "machine_start_unavailable") {
    return { kind: "start_failed", tone: "error", messageKey: "web.machines.start_failed_retry", params: { name }, action: "retry" };
  }
  if (code === "version_mismatch" || code === "machine_outdated") {
    return { kind: "outdated", tone: "warning", messageKey: "web.machines.outdated_action", params: { name }, action: "update" };
  }
  const knownState = (ctx.state ?? ctx.power ?? "").trim();
  const isDisconnectOrOff =
    code === "machine_lost"
    || code === "machine_timeout"
    || code === "machine_off"
    || code === "machine_unreachable"
    || code === "app_unavailable"
    || code === "machine_stopped"
    || code === "machine_suspended"
    || code === "machine_starting"
    || code === "operation_in_progress";
  // Regla de producto: una VM en `suspended` o `stopped` nunca se clasifica como `machine_lost`.
  if (isDisconnectOrOff && knownState === "suspended") {
    return { kind: "plan_blocked", tone: "warning", messageKey: "web.machines.plan_blocked", params: { name }, action: "billing" };
  }
  if (code === "machine_starting" || detail === "machine_starting" || code === "operation_in_progress" || knownState === "starting") {
    return { kind: "waking", tone: "neutral", messageKey: "web.machines.starting", params: { name } };
  }
  if (isDisconnectOrOff && (knownState === "stopped" || (knownState === "off" && canWake))) {
    const wakes = ctx.wakes !== false;
    return {
      kind: "stopped",
      tone: "neutral",
      messageKey: wakes ? "web.machines.stopped_wakes" : "web.machines.off_action",
      params: { name },
      action: wakes ? "wake" : "reconnect",
    };
  }
  if (code === "not_remotely_startable" || detail === "not_remotely_startable" || code === "machine_asleep") {
    return { kind: "unreachable", tone: "neutral", messageKey: "web.machines.off_action", params: { name }, action: "reconnect" };
  }
  if (code === "machine_stopped" || (code === "machine_off" && canWake)) {
    return { kind: "stopped", tone: "neutral", messageKey: "web.machines.stopped_wakes", params: { name }, action: "wake" };
  }
  if (code === "machine_unreachable") {
    return { kind: "unreachable", tone: "neutral", messageKey: "web.machines.off_action", params: { name }, action: "reconnect" };
  }
  if (code === "machine_off" || code === "membership_unavailable") {
    return canWake
      ? { kind: "stopped", tone: "neutral", messageKey: "web.machines.stopped_wakes", params: { name }, action: "wake" }
      : { kind: "unreachable", tone: "neutral", messageKey: "web.machines.off_action", params: { name }, action: "reconnect" };
  }
  if (code === "machine_lost" || code === "app_unavailable") {
    return { kind: "unreachable", tone: "warning", messageKey: "web.machines.lost_calm", params: { name }, action: "reconnect" };
  }
  if (code === "machine_timeout") {
    return { kind: "unreachable", tone: "warning", messageKey: "web.machines.lost_calm", params: { name }, action: "retry" };
  }
  return null;
}

/** Traduce un error de máquina a texto humano en el idioma pedido, sin exponer jamás códigos internos. */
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
