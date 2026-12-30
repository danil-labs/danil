/**
 * Vocabulario único de clases y estados de la plataforma y clientes Danil.
 * Alinea `danil-contracts` (`platform/status-class-v1`) con Desk, Web y Móvil.
 */
import {
  CONTRACT_STATUS_ACTIONS,
  type ContractStatusAction,
  STATUS_CLASSES,
  type StatusClass,
} from "./registry.ts";

export { CONTRACT_STATUS_ACTIONS, STATUS_CLASSES, type ContractStatusAction, type StatusClass };

export type StatusAction = ContractStatusAction | "settings";

export type AutoRetry = "until_online" | "retry_after" | "backoff" | "reload";

/** Estructuralmente igual a `Prosa` (`string | Frase`) sin depender de `solid-js`. */
export type StatusPhrase = string | { clave: string; datos?: Record<string, string | number> };

export type StatusEntry = {
  readonly clase: StatusClass;
  readonly messageKey: string;
  readonly action?: StatusAction;
  readonly secondaryAction?: StatusAction;
  readonly autoRetry?: AutoRetry;
  readonly retryable?: boolean;
  /** Solo `true` cuando `clase === "error"`. */
  readonly reportable: boolean;
  /** La operación no llegó a ejecutarse en el destino (reemplaza `REFUSED`). */
  readonly refused?: boolean;
  /** `false` cuando la máquina está apagada, arrancando o desconectada (reemplaza `UNREACHABLE`/`ASLEEP`). */
  readonly reachable?: boolean;
};

export type Status = {
  code: string;
  clase: StatusClass;
  what: StatusPhrase;
  action?: StatusAction;
  secondaryAction?: StatusAction;
  resumesAt?: number;
  resumesKind?: "resumes" | "back";
  retries?: number;
  /** Saldo disponible exacto en micro-MXN (`1 crédito = 1_000_000`) cuando el productor lo informa. */
  availableMxnMicro?: string;
  /** Modelo usado en el turno que falló, cuando el productor lo informa explícitamente. */
  model?: string;
  /** Modelo más capaz por debajo del pedido para el que sí alcanza el saldo (`danil/ligero` | `danil/equilibrado`). */
  affordableModel?: "danil/ligero" | "danil/equilibrado";
  autoRetry?: AutoRetry;
  retryable?: boolean;
  /** Solo se muestra en interfaz si `clase === "error"`. */
  detail: string;
  reportable: boolean;
};

export type StatusContext = {
  machineName?: string;
  wakes?: boolean;
  power?: string;
  state?: string;
  lang?: "es" | "en";
  otherOrg?: boolean;
  inactiveOrg?: boolean;
  scope?: "billing" | "machine" | "turn" | "edge";
  rawText?: string;
  hasOtherAccount?: boolean;
  now?: number;
};

export type TurnFailureInput = {
  clase: string;
  detail?: string;
  vuelve_en?: number;
  reintentos?: number;
  resumes_at?: number;
  status_class?: StatusClass | string | null;
  action?: string;
  retry_at?: number;
  retry_after_s?: number;
  /** Motivo específico del productor (p. ej. `insufficient_funds_for_request` bajo `clase: sin_saldo`). */
  motivo?: string;
  /** Saldo disponible exacto en micro-MXN (`1 crédito = 1_000_000`) enviado por el productor. */
  available_mxn_micro?: string;
  /** Modelo solicitado en el turno que falló, si el motor lo selló. */
  model?: string;
  /** Modelo más capaz por debajo del pedido para el que sí alcanza el saldo (`danil/ligero` | `danil/equilibrado`). */
  affordable_model?: string;
};

export type StatusPresentation = {
  role: "alert" | "status";
  tone: "error" | "neutral" | "muted";
  icon: "spinner" | "quota" | "none";
  showPrefix: boolean;
  showDetail: boolean;
};
