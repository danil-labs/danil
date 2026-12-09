/**
 * Vocabulario único de clases y estados de la plataforma y clientes Danil.
 * Alinea `danil-contracts` (`platform/status-class-v1`) con Desk, Web y Móvil.
 */

export const STATUS_CLASSES = ["error", "transient", "quota_limit", "info", "action_required"] as const;
export type StatusClass = (typeof STATUS_CLASSES)[number];

export type StatusAction =
  | "retry"
  | "other_account"
  | "reconnect"
  | "billing"
  | "switch_org"
  | "update_engine"
  | "reload_page"
  | "new_task"
  | "pick_model"
  | "settings"
  | "top_up";

export type AutoRetry = "until_online" | "retry_after" | "backoff" | "reload";

/** Estructuralmente igual a `Prosa` (`string | Frase`) sin depender de `solid-js`. */
export type StatusPhrase = string | { clave: string; datos?: Record<string, string | number> };

export type StatusEntry = {
  readonly clase: StatusClass;
  readonly messageKey: string;
  readonly action?: StatusAction;
  readonly secondaryAction?: StatusAction;
  readonly autoRetry?: AutoRetry;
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
  autoRetry?: AutoRetry;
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
  status_class?: StatusClass;
  action?: string;
  retry_at?: number;
  retry_after_s?: number;
};

export type StatusPresentation = {
  role: "alert" | "status";
  tone: "error" | "neutral" | "muted";
  icon: "spinner" | "quota" | "none";
  showPrefix: boolean;
  showDetail: boolean;
};
