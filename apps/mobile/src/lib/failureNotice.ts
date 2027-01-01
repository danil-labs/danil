/**
 * Clasificación y frases de estados para Móvil (`/m/`), delegando en el catálogo
 * único de `@danil/design` (`packages/ui/src/lib/status/`). Sin listas locales duplicadas.
 */
import {
  ACTION_LABEL_KEY,
  CLASS_FALLBACK_MESSAGE_KEY,
  STATUS_CATALOG,
  STORAGE_NOTICE_KEYS,
  WORDS,
  codeOf,
  formatQuotaResume,
  formatQuotaTime,
  formatStatusPhrase,
  isDiskFull,
  isInterruptionText,
  isStatusClass,
  plainSentence,
  resumeFailureCode,
  statusOf,
  statusOfTurn,
  type Status,
  type StatusAction,
  type StatusClass,
  type StatusContext,
  type TurnFailureInput,
} from "@danil/design";
import { isCreditsRejection, modelOfTurn } from "@danil/tasks";
import { isSubtaskNotice } from "../../../../packages/features/chat/src/queries/subtask-send.ts";

export type TurnFailure = TurnFailureInput;

/** Con qué cuenta siguió una tarea cortada por cupo. */
export type QuotaChange = { from?: string | null; to?: string | null; until?: number | null };

export type FailureSay = (key: string, vars?: Record<string, string | number>) => string;

type Notice = {
  text?: string;
  role?: string;
  meta?: string | null;
  status_class?: string | null;
  fallo?: TurnFailure | null;
  quota?: QuotaChange | null;
};

function explicitStatusClassOf(msg: Pick<Notice, "fallo" | "status_class">): StatusClass | undefined {
  if (isStatusClass(msg.fallo?.status_class)) return msg.fallo.status_class;
  if (isStatusClass(msg.status_class)) return msg.status_class;
  return undefined;
}

/**
 * Clave o código del rechazo del motor (`codeOf` + `isDiskFull` del catálogo único).
 * Conserva claves `what.clave` / `message_key` de catálogos específicos como `chat.handover.no_budget`.
 */
export function failureKey(error: unknown): string | null {
  if (isDiskFull(error)) return STORAGE_NOTICE_KEYS.full;
  if (!error || typeof error !== "object") return null;
  const detail = (error as { detail?: unknown }).detail;
  if (detail && typeof detail === "object") {
    const envelope = detail as { what?: unknown; message_key?: unknown };
    const what = envelope.what;
    const key = what && typeof what === "object" ? (what as { clave?: unknown }).clave : what;
    if (typeof key === "string") return key;
    if (typeof envelope.message_key === "string") return envelope.message_key;
  }
  if (typeof detail === "string") return detail;
  const direct = (error as { message_key?: unknown }).message_key;
  return typeof direct === "string" ? direct : null;
}

/** Formatea una marca de vuelta usando el mismo helper del catálogo (sin `..` ni año <12m). */
export function returnWhen(ms: number, now = Date.now(), lang: "es" | "en" = "es"): string {
  return formatQuotaResume(ms, lang, { now, kind: "back" });
}

/** La interrupción ya escrita, en formato viejo o nuevo. No es un error del proveedor. */
export function isInterruption(text: string): boolean {
  return isInterruptionText(text);
}

/** El cupo y el saldo agotados quedan resueltos cuando la tarea siguió con otra cuenta. */
export function quotaResolves(clase?: string): boolean {
  return clase === "sin_cupo" || clase === "sin_saldo";
}

/**
 * El gesto que desbloquea la clase desde el catálogo único:
 * `sin_cupo` → `switch_account`, `sin_saldo` → `top_up`, `credencial` → `reauth`.
 */
export function failureGesture(clase?: string): { action: StatusAction; key: string } | null {
  if (!clase || clase === "desconocido") return null;
  const entry = STATUS_CATALOG[clase];
  if (!entry?.action) return null;
  if (
    entry.action !== "switch_account"
    && entry.action !== "top_up"
    && entry.action !== "reauth"
    && entry.action !== "manage_plan"
  ) {
    return null;
  }
  return { action: entry.action, key: ACTION_LABEL_KEY[entry.action] };
}

/** Clasifica una fila de turno o rechazo en `Status` desde el catálogo único (`status_class` primero). */
export function failureStatus(msg: Notice, ctx: StatusContext = {}): Status | null {
  const text = msg.text ?? "";
  if (msg.meta === "cupo") {
    return { code: "quota_resumed", clase: "info", what: text, detail: "", reportable: false };
  }
  const explicitClass = explicitStatusClassOf(msg);
  if (
    (!explicitClass || explicitClass === "info") &&
    (msg.meta === "interrupted" || (msg.meta === "fallo" && isInterruption(text)))
  ) {
    return statusOf({ code: "interrupted" }, ctx);
  }
  const resumeCode = resumeFailureCode(text);
  if (msg.fallo) {
    const fallo = explicitClass && !msg.fallo.status_class ? { ...msg.fallo, status_class: explicitClass } : msg.fallo;
    const st = statusOfTurn(fallo, ctx);
    if ((st.code === "unknown" || st.code === "desconocido") && resumeCode) {
      return statusOf({ code: resumeCode }, ctx);
    }
    if ((st.code === "unknown" || st.code === "desconocido") && text.trim()) {
      return { ...st, what: plainSentence(text) ?? st.what, detail: st.detail || text.trim() };
    }
    return st;
  }
  if (resumeCode) {
    return statusOf({ code: resumeCode }, ctx);
  }
  if (explicitClass) {
    return {
      code: explicitClass,
      clase: explicitClass,
      what: text.trim() || { clave: CLASS_FALLBACK_MESSAGE_KEY[explicitClass] },
      ...(explicitClass === "error" ? { action: "retry" as const } : {}),
      detail: "",
      reportable: explicitClass === "error",
    };
  }
  if (msg.meta === "fallo" && text.trim()) {
    const fromCode = codeOf(text.trim());
    if (fromCode) return statusOf({ code: fromCode }, ctx);
    const sentence = plainSentence(text);
    return { code: "unknown", clase: "error", what: sentence ?? { clave: CLASS_FALLBACK_MESSAGE_KEY.error }, action: "retry", detail: sentence ? "" : text.trim(), reportable: true };
  }
  return null;
}

/**
 * Si la fila ofrece «Reintentar»: solo `clase === "error"` con acción `retry` (nunca `transient`,
 * `quota_limit`, `info`, interrupciones ni `turn_unsaved`).
 */
export function retryable(msg: Notice): boolean {
  if (msg.meta !== "fallo" && !explicitStatusClassOf(msg)) return false;
  const st = failureStatus(msg);
  if (!st || st.clase !== "error") return false;
  if (st.code === "turn_unsaved" || st.code === "stop_failed") return false;
  return st.action === "retry" || st.code === "unknown" || st.code === "desconocido";
}

/** Las filas que son un rechazo de Danil Credits: el modelo lo da el fallo o el mensaje que lo pidió. */
export function creditsRejections(lines: readonly RetryLine[]): ReadonlySet<string> {
  const keys = new Set<string>();
  lines.forEach((line, i) => {
    const status = line.kind === "message" && line.fallo ? failureStatus(line) : null;
    if (status && isCreditsRejection(status, line.fallo?.model ?? modelOfTurn(lines, i))) keys.add(line.key);
  });
  return keys;
}

type RetryLine = Notice & { key: string; kind: string; from?: unknown };

/** La fila vigente que ofrece «Reintentar» y el último texto de la persona. */
export function retryTarget(lines: readonly RetryLine[]): { key: string; prompt: string } | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.kind !== "message") continue;
    if (line.role === "user") return null;
    if (line.meta !== "fallo" && !explicitStatusClassOf(line)) continue;
    if (!retryable(line)) return null;
    for (let j = i - 1; j >= 0; j--) {
      const before = lines[j];
      const prompt = (before.text ?? "").trim();
      if (before.kind === "message" && before.role === "user" && !before.from && prompt) return { key: line.key, prompt };
    }
    return null;
  }
  return null;
}

function quotaSentence(change: QuotaChange, say: FailureSay, now: number, lang: "es" | "en"): string {
  if (change.to && change.from) {
    if (!change.until) return say("task.quota.switched", { to: change.to, from: change.from });
    const { sameDay, text: time } = formatQuotaTime(change.until, lang, { now });
    const text = say(sameDay ? "task.quota.switched_until" : "task.quota.switched_until_day", {
      to: change.to,
      from: change.from,
      time,
    });
    return text.replace(/\.{2,}$/, ".");
  }
  return change.from ? say("task.quota.resumed_account", { account: change.from }) : say("task.quota.resumed");
}

/** La frase de una fila, o `null` si no es un fallo ni un cambio de cupo. */
export function failureSentence(
  msg: Notice,
  say: FailureSay,
  now = Date.now(),
  lang: "es" | "en" = "es",
): string | null {
  if (msg.meta === "cupo") return quotaSentence(msg.quota ?? {}, say, now, lang);
  const st = failureStatus(msg, { now, lang });
  if (!st) return null;
  return formatStatusPhrase(st, lang, { say, now });
}

/** Lo último que explica una parada: el fallo o, si ya siguió, la línea del cupo. */
export function latestFailureSentence(
  turns: readonly Notice[],
  say: FailureSay,
  now = Date.now(),
  lang: "es" | "en" = "es",
): string | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn.meta !== "fallo" && turn.meta !== "cupo" && !turn.fallo && !turn.status_class) continue;
    const sentence = failureSentence(turn, say, now, lang);
    if (sentence) return sentence;
  }
  return null;
}

/** Traduce un rechazo de pantalla móvil (flota, catálogo o error crudo) a un único `Status`. */
export function mobileErrorStatus(
  error: unknown,
  ctx: StatusContext,
  opts: {
    hasKey: (key: string) => boolean;
    translate: (key: string, vars?: Record<string, string | number>) => string;
  },
): Status {
  const st = statusOf(error, ctx);
  const clave = failureKey(error);
  // Por qué el motor no cambió de agente: dice más que «no pudo completar la operación», y repetirlo igual no lo cambia.
  if (clave?.startsWith("chat.handover.") && opts.hasKey(clave)) return { ...st, what: opts.translate(clave), action: undefined, retryable: false };
  if (st.code !== "unknown") return st;
  if (clave && opts.hasKey(clave)) {
    return { ...st, what: opts.translate(clave) };
  }
  // Una clave del catálogo compartido la escribe `formatStatusPhrase`.
  if (clave && Object.hasOwn(WORDS.es, clave)) return { ...st, what: { clave } };
  const sentence = plainSentence(error instanceof Error ? error.message : error);
  return sentence ? { ...st, what: opts.translate("task.error", { detail: sentence }) } : st;
}

/**
 * El aviso que queda tras leer bien la conversación: la lectura resuelve los de la máquina, no un error del envío ni
 * el de una subtarea que no recibió el mensaje (`chat.subtask.*`), que se quita al mandar otra vez o cambiar de tarea.
 */
export function noteAfterRead(note: Status | null, hadView: boolean): Status | null {
  if (!note || !hadView) return null;
  return note.clase === "error" || isSubtaskNotice({ what: { clave: note.code } }) ? note : null;
}
