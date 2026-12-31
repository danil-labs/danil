import { isDiskFull } from "../disk-space.ts";
import { isChunkLoadError, isChunkReloading } from "../new-version.ts";
import { isDanilCreditsAffordableModel } from "../tasks/danil-services.ts";
import { RESUME_FAILURE_PHRASES } from "./resume-phrases.ts";
import {
  CLASS_FALLBACK_MESSAGE_KEY,
  STATUS_CATALOG,
  isStatusClass,
  normalizeStatusAction,
} from "./catalog.ts";
import { plainSentence } from "./plain.ts";
import type { Status, StatusAction, StatusClass, StatusContext, StatusPhrase, TurnFailureInput } from "./types.ts";

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object";

const GENERIC_WRAPPERS = /*#__PURE__*/ new Set(["command_failed", "operation_failed", "machine_off"]);

const DISCONNECT_OR_OFF = /*#__PURE__*/ new Set([
  "machine_lost",
  "machine_timeout",
  "machine_off",
  "machine_unreachable",
  "app_unavailable",
  "machine_stopped",
  "machine_suspended",
  "machine_starting",
  "operation_in_progress",
]);

const MACHINE_NAME_KEYS = /*#__PURE__*/ new Set([
  "web.machines.starting",
  "web.machines.stopped_wakes",
  "web.machines.off_wakes",
  "web.machines.off_action",
  "web.machines.plan_blocked",
  "web.machines.no_capacity",
  "web.machines.storage_busy",
  "web.machines.queue_full",
  "web.machines.payload_too_large",
  "web.machines.runs_on_denied",
  "web.machines.outdated_action",
  "web.machines.start_failed_retry",
  "web.machines.start_timeout",
  "web.machines.timeout",
  "web.machines.lost",
  "web.machines.lost_calm",
  "web.machines.workspace_mismatch",
  "web.machines.missing_workspace",
]);

const WS_CLOSE_CODES = /*#__PURE__*/ new Set([4001, 4002, 4003, 4005, 1013]);

const TOP_UP_CODES = /*#__PURE__*/ new Set(["sin_saldo", "insufficient_credits", "insufficient_funds", "inference_not_admitted"]);

const AMOUNT_MICRO_RE = /^(0|[1-9][0-9]{0,17})$/;

function readValidAmountMicro(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return AMOUNT_MICRO_RE.test(trimmed) ? trimmed : undefined;
}

function readValidAffordableModel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return isDanilCreditsAffordableModel(trimmed) ? trimmed : undefined;
}

function normalizeCodeString(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (Object.hasOwn(STATUS_CATALOG, s)) return s;
  if (s.startsWith("ws_")) {
    const num = Number(s.slice(3));
    if (WS_CLOSE_CODES.has(num)) return `ws_close_${num}`;
  }
  if (s.startsWith("cli.error.")) {
    const sub = s.slice("cli.error.".length);
    if (Object.hasOwn(STATUS_CATALOG, sub)) return sub;
  }
  if (s.startsWith("chat.failure.")) {
    const sub = s.slice("chat.failure.".length);
    if (Object.hasOwn(STATUS_CATALOG, sub)) return sub;
  }
  if (s === "history.error.busy") return "history_busy";
  if (s === "chat.turn.unsaved") return "turn_unsaved";
  if (s === "service.error.command" || s === "shell.service.command") return "command";
  if (s === "shell.service.busy") return "service_busy";
  if (s === "shell.service.machine_off") return "machine_off";
  if (s === "shell.service.machine_starting") return "machine_starting";
  if (s === "shell.service.engine_down") return "app_unavailable";
  if (s === "shell.service.unreachable") return "io";
  if (s === "shell.service.too_large") return "response_too_large";
  if (s === "shell.service.engine_missing") return "engine_missing";
  if (s === "shell.service.no_host") return "no_host";
  if (s === "shell.service.managed") return "service_managed";
  if (s === "chat.error.service_restarted") return "service_restarted";
  if (s === "chat.error.service_unavailable") return "service_unavailable_chat";
  return null;
}

/**
 * Único lector de código canónico de un error.
 * Lee exclusivamente campos estructurados (`code`, `clase`, `message_key`, `what.clave`,
 * o `detail`/`error` exacto al desenvolver envoltorios genéricos). Nunca adivina códigos
 * dentro de texto libre (`Error.message` ni cadenas con frases).
 */
export function codeOf(error: unknown, depth = 0): string | null {
  if (error == null || depth > 4) return null;
  if (isDiskFull(error)) return "disk_full";
  if (isChunkLoadError(error)) return "chunk_stale";

  if (typeof error === "number" && WS_CLOSE_CODES.has(error)) return `ws_close_${error}`;
  if (typeof error === "string") return normalizeCodeString(error);
  if (!isRecord(error)) return null;

  if (typeof error.code === "number" && WS_CLOSE_CODES.has(error.code)) {
    return `ws_close_${error.code}`;
  }

  const rawCode = typeof error.code === "string" ? error.code.trim() : "";
  const normalizedCode = rawCode ? normalizeCodeString(rawCode) : null;

  if (normalizedCode && !GENERIC_WRAPPERS.has(normalizedCode)) {
    if (normalizedCode === "machine_timeout" && error.detail === "start") return "start_timeout";
    return normalizedCode;
  }

  // Solo desenvuelve `detail`/`error` cuando el código externo es un envoltorio genérico
  // (`command_failed`, `operation_failed`, `machine_off`) o está ausente.
  if (!rawCode || (normalizedCode && GENERIC_WRAPPERS.has(normalizedCode))) {
    const innerFromDetail = error.detail !== undefined ? codeOf(error.detail, depth + 1) : null;
    const innerFromError = error.error !== undefined ? codeOf(error.error, depth + 1) : null;
    const inner = innerFromDetail ?? innerFromError;
    if (inner) {
      if (normalizedCode === "machine_off" && inner === "start_failed" && error.canWake === false) {
        return "machine_off";
      }
      return inner;
    }
  }

  if (normalizedCode) return normalizedCode;

  if (typeof error.clase === "string") {
    const byClase = normalizeCodeString(error.clase);
    if (byClase) return byClase;
  }
  if (typeof error.message_key === "string") {
    const byKey = normalizeCodeString(error.message_key);
    if (byKey) return byKey;
  }
  const what = isRecord(error.what) ? error.what.clave : error.what;
  if (typeof what === "string") {
    const byWhat = normalizeCodeString(what);
    if (byWhat) return byWhat;
  }
  if (rawCode) return rawCode;
  // Acepta `Error.message` SOLO cuando es exactamente un código del catálogo (p. ej. `new Error("machine_stopped")`);
  // nunca adivina códigos dentro de frases ni texto libre.
  if (typeof error.message === "string") {
    const exact = error.message.trim();
    if (exact && Object.hasOwn(STATUS_CATALOG, exact)) return exact;
  }

  return null;
}

type ProducerMeta = {
  statusClass?: StatusClass;
  action?: StatusAction;
  resumesAt?: number;
  resumesKind?: "resumes" | "back";
  machineState?: string;
  canWake?: boolean;
  availableMxnMicro?: string;
  model?: string;
  affordableModel?: string;
};

function readProducerMeta(error: unknown, now: number, depth = 0): ProducerMeta {
  if (!isRecord(error) || depth > 3) return {};
  const nested =
    isRecord(error.detail)
      ? readProducerMeta(error.detail, now, depth + 1)
      : isRecord(error.error)
        ? readProducerMeta(error.error, now, depth + 1)
        : {};

  const statusClass = isStatusClass(error.status_class) ? error.status_class : nested.statusClass;
  const action = normalizeStatusAction(error.action) ?? nested.action;
  const machineState = typeof error.machine_state === "string" ? error.machine_state : nested.machineState;
  const canWake = typeof error.canWake === "boolean" ? error.canWake : nested.canWake;
  const availableMxnMicro = readValidAmountMicro(error.available_mxn_micro) ?? nested.availableMxnMicro;
  const model = typeof error.model === "string" && error.model.trim() ? error.model.trim() : nested.model;
  const affordableModel = readValidAffordableModel(error.affordable_model) ?? nested.affordableModel;

  let resumesAt = nested.resumesAt;
  let resumesKind = nested.resumesKind;
  if (typeof error.retry_at === "number" && Number.isFinite(error.retry_at)) {
    resumesAt = error.retry_at;
    resumesKind = "resumes";
  } else if (typeof error.resumes_at === "number" && Number.isFinite(error.resumes_at)) {
    resumesAt = error.resumes_at;
    resumesKind = "resumes";
  } else if (typeof error.vuelve_en === "number" && Number.isFinite(error.vuelve_en)) {
    resumesAt = error.vuelve_en;
    resumesKind = "back";
  } else if (typeof error.retry_after_s === "number" && Number.isFinite(error.retry_after_s) && error.retry_after_s > 0) {
    resumesAt = now + error.retry_after_s * 1000;
    resumesKind = "resumes";
  }

  return { statusClass, action, resumesAt, resumesKind, machineState, canWake, availableMxnMicro, model, affordableModel };
}

export function extractDiagnostic(error: unknown): string {
  if (error == null) return "";
  if (typeof error === "string") return /\[object \w+\]/.test(error) ? "" : error.trim();
  const seen = new WeakSet<object>();
  try {
    return (
      JSON.stringify(error, (_key, value: unknown) => {
        if (typeof value === "bigint") return value.toString();
        if (!isRecord(value)) return value;
        if (seen.has(value)) return "[Circular]";
        seen.add(value);
        return value instanceof Error
          ? { ...value, name: value.name, message: value.message, stack: value.stack }
          : value;
      }) ?? ""
    );
  } catch {
    return "";
  }
}

function resolveMachineCode(rawCode: string, ctx: StatusContext, meta: ProducerMeta): string {
  const knownState = (ctx.state ?? meta.machineState ?? ctx.power ?? "").trim();
  if (ctx.inactiveOrg && (rawCode === "machine_off" || DISCONNECT_OR_OFF.has(rawCode))) {
    return "inactive_organization";
  }
  if (DISCONNECT_OR_OFF.has(rawCode)) {
    if (knownState === "suspended") return "machine_suspended";
    if (knownState === "starting") return "machine_starting";
    if (knownState === "stopped") return "machine_stopped";
  }
  return rawCode;
}

/** Clasifica cualquier rechazo en un `Status`. Primero manda `status_class` del productor. */
export function statusOf(error: unknown, ctx: StatusContext = {}): Status {
  const now = ctx.now ?? Date.now();
  const meta = readProducerMeta(error, now);
  const rawCode = codeOf(error);
  const code = rawCode ? resolveMachineCode(rawCode, ctx, meta) : "unknown";
  const knownCode = Object.hasOwn(STATUS_CATALOG, code);
  const entry = knownCode ? STATUS_CATALOG[code] : STATUS_CATALOG.unknown;
  const canWake = typeof ctx.wakes === "boolean" ? ctx.wakes : Boolean(meta.canWake);

  let messageKey = entry.messageKey;
  let clase: StatusClass = entry.clase;
  let action: StatusAction | undefined = entry.action;
  let secondaryAction: StatusAction | undefined = entry.secondaryAction;

  // Ajustes de contexto para máquina apagada (`wakes`) u organización conocida (`otherOrg`).
  if (code === "machine_stopped" || code === "machine_off") {
    if (!canWake) {
      clase = "action_required";
      messageKey = "web.machines.off_action";
      action = "open_desktop";
    } else {
      clase = "info";
      messageKey = "web.machines.stopped_wakes";
      action = undefined;
    }
  } else if ((code === "unknown_machine" || code === "machine_not_found") && ctx.otherOrg === false) {
    action = "retry";
  }

  // `sin_saldo` / `insufficient_funds` / `inference_not_admitted`: comprar créditos. En una tarea con Danil Credits
  // la causa y quién puede comprar los da treasury (`lib/tasks/credits-access.ts`).
  // «Usar otra cuenta» solo sale cuando aplica (`hasOtherAccount === true`).
  if (TOP_UP_CODES.has(code)) {
    action = "top_up";
    secondaryAction = ctx.hasOtherAccount === true ? "switch_account" : undefined;
  }

  // Primero manda el productor cuando trae `status_class` o `action` explícitos.
  // Si el código es nuevo/desconocido y el productor declara su clase, usa la frase genérica de esa clase.
  if (!knownCode && meta.statusClass) {
    clase = meta.statusClass;
    messageKey = CLASS_FALLBACK_MESSAGE_KEY[clase];
    action = meta.action;
  } else {
    if (meta.statusClass) clase = meta.statusClass;
    if (meta.action) action = meta.action;
  }

  const fallbackName = ctx.lang === "en" ? "your machine" : "tu máquina";
  const machineName = ctx.machineName?.trim() || fallbackName;
  const needsName = MACHINE_NAME_KEYS.has(messageKey);

  let what: StatusPhrase = needsName ? { clave: messageKey, datos: { name: machineName } } : { clave: messageKey };
  const sentence = !knownCode && !meta.statusClass ? plainSentence(ctx.rawText) : null;
  if (sentence) what = sentence;

  const reportable = clase === "error";
  const detail = code === "chunk_stale" || code === "nueva_version" ? "" : extractDiagnostic(error);

  return {
    code: knownCode ? code : "unknown",
    clase,
    what,
    ...(action ? { action } : {}),
    ...(secondaryAction ? { secondaryAction } : {}),
    ...(meta.resumesAt !== undefined ? { resumesAt: meta.resumesAt, resumesKind: meta.resumesKind } : {}),
    ...(meta.availableMxnMicro !== undefined ? { availableMxnMicro: meta.availableMxnMicro } : {}),
    ...(meta.model !== undefined ? { model: meta.model } : {}),
    ...(meta.affordableModel !== undefined ? { affordableModel: meta.affordableModel } : {}),
    ...(entry.autoRetry ? { autoRetry: entry.autoRetry } : {}),
    ...(entry.retryable !== undefined ? { retryable: entry.retryable } : {}),
    detail,
    reportable,
  };
}

/**
 * Clasifica `failures::Fallo` de un turno del motor en `Status`.
 * Nunca usa `detail` para clasificar: `detail` es solo diagnóstico técnico.
 */
export function statusOfTurn(fallo: TurnFailureInput, ctx: StatusContext = {}): Status {
  const now = ctx.now ?? Date.now();
  const motivo = typeof fallo.motivo === "string" ? fallo.motivo.trim() : "";
  const effectiveCode =
    fallo.clase === "sin_saldo" && motivo === "insufficient_funds_for_request"
      ? motivo
      : fallo.clase;
  const base = statusOf(
    {
      code: effectiveCode,
      clase: effectiveCode,
      status_class: fallo.status_class,
      action: fallo.action,
      retry_at: fallo.retry_at,
      retry_after_s: fallo.retry_after_s,
      resumes_at: fallo.resumes_at,
      vuelve_en: fallo.vuelve_en,
      available_mxn_micro: fallo.available_mxn_micro,
      model: fallo.model,
      affordable_model: fallo.affordable_model,
    },
    { ...ctx, now },
  );
  return {
    ...base,
    detail: base.code === "chunk_stale" || base.code === "nueva_version" ? "" : (fallo.detail ?? ""),
    ...(typeof fallo.reintentos === "number" && fallo.reintentos > 0 ? { retries: fallo.reintentos } : {}),
  };
}

/** Predicado derivado del catálogo: `false` si la máquina está apagada, arrancando o sin enlace. */
export function isMachineReachable(errorOrStatus: Status | unknown, ctx?: StatusContext): boolean {
  const code = isRecord(errorOrStatus) && typeof errorOrStatus.code === "string" && "clase" in errorOrStatus
    ? errorOrStatus.code
    : statusOf(errorOrStatus, ctx).code;
  const entry = STATUS_CATALOG[code];
  return entry?.reachable !== false;
}

/** Predicado derivado del catálogo: `true` si el rechazo ocurrió antes de mandar la operación. */
export function isRefusedBeforeSend(errorOrStatus: Status | unknown): boolean {
  const code = isRecord(errorOrStatus) && typeof errorOrStatus.code === "string" && "clase" in errorOrStatus
    ? errorOrStatus.code
    : codeOf(errorOrStatus);
  return Boolean(code && STATUS_CATALOG[code]?.refused);
}

/** Predicado derivado del catálogo: cualquier clase distinta de `error` es calma. */
export function isCalmStatus(errorOrStatus: Status | unknown, ctx?: StatusContext): boolean {
  const clase =
    isRecord(errorOrStatus) && isStatusClass(errorOrStatus.clase)
      ? errorOrStatus.clase
      : statusOf(errorOrStatus, ctx).clase;
  return clase !== "error";
}

/** Reconoce el texto de una interrupción escrita por un motor anterior (única fuente compartida con Móvil). */
export function isInterruptionText(text: string): boolean {
  return text === "Interrumpido." || text === "chat.turn.cancelled" || text.startsWith("Turno interrumpido.");
}

/**
 * Reconoce los códigos permanentes de fallo de reanudación (clave cruda o frase ya traducida en ES/EN)
 * como única fuente compartida entre Desk, Web y Móvil.
 */
export function resumeFailureCode(text: string): "chat.resume.home_changed" | "chat.resume.missing" | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (
    trimmed === "chat.resume.home_changed" ||
    trimmed === RESUME_FAILURE_PHRASES.es["chat.resume.home_changed"] ||
    trimmed === RESUME_FAILURE_PHRASES.en["chat.resume.home_changed"]
  ) {
    return "chat.resume.home_changed";
  }
  if (
    trimmed === "chat.resume.missing" ||
    trimmed === RESUME_FAILURE_PHRASES.es["chat.resume.missing"] ||
    trimmed === RESUME_FAILURE_PHRASES.en["chat.resume.missing"]
  ) {
    return "chat.resume.missing";
  }
  return null;
}

/**
 * Clasifica un fallo capturado al cargar un trozo perezoso (`LazyPart` / `Markdown`):
 * un chunk obsoleto tras un despliegue nunca se pinta en rojo ni ofrece reintentar el hash muerto.
 */
export function classifyLazyError(error: unknown, reloading = isChunkReloading()): Status {
  const status = statusOf(error);
  if (status.code === "chunk_stale" || isChunkLoadError(error)) {
    return {
      ...status,
      code: "chunk_stale",
      clase: reloading ? "transient" : "action_required",
      what: { clave: "common.failure.new_version" },
      action: reloading ? undefined : "reload",
      autoRetry: "reload",
      detail: "",
      reportable: false,
    };
  }
  return {
    ...status,
    clase: "error",
    what: { clave: "common.part.failed" },
    action: "retry",
    reportable: true,
  };
}
