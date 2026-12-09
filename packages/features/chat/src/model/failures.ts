/**
 * Qué dice y qué ofrece la fila de un turno o rechazo en el hilo.
 * Delega la clasificación y el formato al catálogo único (`packages/ui/src/lib/status/`).
 */
import { asFailure, prosaDe } from "../../../../ui/src/lib/failure.ts";
import { df } from "../../../../ui/src/lib/format.ts";
import { esClave, manifiesto, t } from "../../../../ui/src/lib/i18n.ts";
import { prosa } from "../../../../ui/src/lib/prose.ts";
import {
  ACTION_LABEL_KEY,
  formatStatusPhrase,
  STATUS_CATALOG,
  type Status,
  type StatusClass,
  statusOf,
  statusOfTurn,
} from "../../../../ui/src/lib/status/index.ts";

/** The class of a turn that could not start because a chunk of this tab is gone: a newer deploy is out. */
export const NEW_VERSION_CLASS = "nueva_version";

export type FalloDelTurno = {
  /** `failures::Clase` o código canónico del catálogo, en `snake_case`. */
  clase: string;
  /** Dato de máquina, sin traducir: códigos, host, lo que dijo el proceso. */
  detail: string;
  /** Epoch ms, si el proveedor dijo cuándo vuelve el cupo. */
  vuelve_en?: number;
  /** Cuántas veces reintentó el CLI antes de rendirse. */
  reintentos?: number;
  /** Epoch ms en que Danil la retoma sola, sin otra cuenta con cupo. */
  resumes_at?: number;
  /** Clase explícita del productor (`platform/status-class-v1`). */
  status_class?: StatusClass;
  action?: string;
  retry_at?: number;
  retry_after_s?: number;
};

/** Con qué cuenta siguió una tarea cortada por cupo. Ver `quota::QuotaResume`. */
export type CambioPorCupo = {
  from?: string | null;
  to?: string | null;
  until?: number | null;
};

type ConFallo = { text: string; meta?: string; fallo?: FalloDelTurno };

function langActivo(): "es" | "en" {
  return manifiesto().codigo.startsWith("en") ? "en" : "es";
}

/** Conserva el código real y la clase de estado cuando un rechazo ocurre antes de abrir el turno. */
export function mensajeDeFallo(error: unknown, datos?: Record<string, string | number>) {
  const failure = asFailure(error, datos);
  const st = failure.status ?? statusOf(error);
  const clase =
    st.code === "chunk_stale" || st.code === NEW_VERSION_CLASS
      ? NEW_VERSION_CLASS
      : st.code === "unknown"
        ? "desconocido"
        : st.code;
  return {
    text: prosa(failure.what),
    fallo: {
      clase,
      status_class: st.clase,
      detail: failure.detail,
      ...(st.resumesAt !== undefined ? { retry_at: st.resumesAt } : {}),
      ...(st.action ? { action: st.action } : {}),
    },
  };
}

export type RechazoOpts = {
  /** Cuando un transitorio no pudo entrar a la cola de salida (p. ej. tarea nueva), ofrece «Reintentar». */
  fallbackRetry?: boolean;
};

/**
 * Construye la fila del hilo para un rechazo conservando `meta: "fallo"` (contrato aditivo opción B)
 * y guardando la clase real en `fallo.status_class`. Quien pinta decide por `statusDelHilo`.
 */
export function filaDeRechazo(
  error: unknown,
  datos?: Record<string, string | number>,
  opts?: RechazoOpts,
) {
  const msg = mensajeDeFallo(error, datos);
  const fallo: FalloDelTurno =
    opts?.fallbackRetry && msg.fallo.status_class === "transient" && !msg.fallo.action
      ? { ...msg.fallo, action: "retry" }
      : msg.fallo;
  return {
    role: "system" as const,
    text: msg.text,
    fallo,
    meta: "fallo" as const,
  };
}

/** Punto único para reportar rechazos en el hilo desde todos los caminos del chat (envío, preguntas, cola, terminal). */
export function reportarRechazo(
  threads: { appendLive(session: string, rows: { role: "system"; text: string; fallo: FalloDelTurno; meta: string }[]): void },
  session: string,
  error: unknown,
  datos?: Record<string, string | number>,
  opts?: RechazoOpts,
) {
  const fila = filaDeRechazo(error, datos, opts);
  threads.appendLive(session, [fila]);
  return fila;
}

/** Reconoce interrupciones en formato nuevo (`meta: "interrupted"`, `fallo.clase`) y legado por texto. */
export function esInterrupcionDelHilo(msg: { role?: string; meta?: string; text: string; fallo?: FalloDelTurno }): boolean {
  if (msg.role && msg.role !== "system") return false;
  if (msg.meta === "interrupted") return true;
  if (msg.fallo?.clase === "interrupted" || msg.fallo?.clase === "cancelled") return true;
  return (
    msg.meta === "fallo" &&
    (!msg.fallo || msg.fallo.clase === "desconocido") &&
    (msg.text === "Interrumpido." ||
      msg.text === "chat.turn.cancelled" ||
      msg.text.startsWith("Turno interrumpido."))
  );
}

/** Único predicado de fallo real del hilo: solo `clase === "error"` cuenta como fallo de turno. */
export function esFalloReal(msg: { role?: string; meta?: string; text: string; fallo?: FalloDelTurno }): boolean {
  if (msg.role && msg.role !== "system") return false;
  if (msg.meta !== "fallo") return false;
  return statusDelHilo(msg).clase === "error";
}

/** El aviso de encargado en la lengua de la ventana; el motor lo guarda en la suya. */
export function avisoDeEncargado(msg: ConFallo): string | null {
  if (!msg.meta || !esClave(`chat.notice.${msg.meta}`)) return null;
  const notice = t(`chat.notice.${msg.meta}`);
  const tool = msg.meta === "handler_requires_tool_missing" ? /`([^`]+)`/.exec(msg.text)?.[1] : null;
  return tool ? `${notice} (${tool})` : notice;
}

/** Resuelve cualquier fila del sistema del hilo a un `Status` del catálogo único. */
export function statusDelHilo(msg: ConFallo): Status {
  if (msg.text === "chat.mentions.in_code") {
    return {
      code: "mentions_in_code",
      clase: "info",
      what: { clave: "chat.mentions.in_code" },
      detail: "",
      reportable: false,
    };
  }
  const aviso = avisoDeEncargado(msg);
  if (aviso) {
    const isAction = msg.meta === "handler_definition_modified";
    return {
      code: msg.meta ?? "notice",
      clase: isAction ? "action_required" : "info",
      what: aviso,
      ...(isAction ? { action: "settings" as const } : {}),
      detail: "",
      reportable: false,
    };
  }
  if (esInterrupcionDelHilo(msg)) {
    return statusOf({ code: "interrupted" });
  }
  if (msg.text === "chat.turn.unsaved" || msg.text === t("chat.turn.unsaved")) {
    return {
      code: "turn_unsaved",
      clase: "error",
      what: { clave: "chat.turn.unsaved" },
      detail: msg.fallo?.detail ?? "",
      reportable: true,
    };
  }
  const f = msg.fallo;
  if (f) {
    if (f.clase === "stop_failed") {
      return {
        code: "stop_failed",
        clase: "error",
        what: msg.text || { clave: "common.failure.generic" },
        detail: f.detail,
        reportable: true,
      };
    }
    const st = statusOfTurn(f, { rawText: msg.text });
    // Cuando la fila viene de un rechazo con datos interpolados o explicación del motor (p. ej. máquina por nombre,
    // comando o `handler_limit_unenforceable`), conserva `msg.text` ya contextualizado si no es crudo ni `[object Object]`.
    const knownTurnPhrase = esClave(`chat.failure.${f.clase}`) || f.clase === NEW_VERSION_CLASS;
    const keepContextualText =
      !knownTurnPhrase &&
      Boolean(msg.text) &&
      !/\[object \w+\]/.test(msg.text) &&
      !Object.hasOwn(STATUS_CATALOG, msg.text);
    const what = keepContextualText
      ? msg.text
      : st.code === "unknown"
        ? prosaDe(msg.text)
        : st.what;
    return { ...st, what };
  }
  const isFailureMeta = msg.meta === "fallo";
  const isProgressMeta = msg.meta === "progreso";
  const isLimitMeta = msg.meta === "limite";
  const isActionMeta = msg.meta === "accion";
  const resolvedText = prosaDe(msg.text);
  if (isProgressMeta) return { code: "transient", clase: "transient", what: resolvedText, detail: "", reportable: false };
  if (isLimitMeta) return { code: "quota_limit", clase: "quota_limit", what: resolvedText, detail: "", reportable: false };
  if (isActionMeta) return { code: "action_required", clase: "action_required", what: resolvedText, detail: "", reportable: false };
  if (!isFailureMeta) return { code: msg.meta ?? "info", clase: "info", what: resolvedText, detail: "", reportable: false };
  return {
    code: "unknown",
    clase: "error",
    what: resolvedText,
    action: "retry",
    detail: "",
    reportable: true,
  };
}

/** Los mensajes antiguos pasan por el mismo respaldo que los fallos nuevos. */
export function prosaDelFallo(msg: ConFallo): string {
  const st = statusDelHilo(msg);
  return formatStatusPhrase(st, langActivo(), { say: t, locale: manifiesto().formato });
}

type GestoAccion = "reintentar" | "cuentas" | "recargar" | "creditos" | "ajustes" | "nueva_tarea";

function mapActionToGesto(action: Status["action"]): { accion: GestoAccion; clave: string } | null {
  switch (action) {
    case "retry":
      return { accion: "reintentar", clave: ACTION_LABEL_KEY.retry };
    case "switch_account":
      return { accion: "cuentas", clave: ACTION_LABEL_KEY.switch_account };
    case "reauth":
    case "open_desktop":
      return { accion: "cuentas", clave: ACTION_LABEL_KEY[action] };
    case "top_up":
      return { accion: "creditos", clave: ACTION_LABEL_KEY.top_up };
    case "reload":
      return { accion: "recargar", clave: ACTION_LABEL_KEY.reload };
    case "manage_plan":
    case "raise_spend_limit":
      return { accion: "creditos", clave: ACTION_LABEL_KEY[action] };
    case "new_task":
    case "compact_context":
      return { accion: "nueva_tarea", clave: ACTION_LABEL_KEY[action] };
    case "settings":
    case "pick_model":
    case "select_org":
    case "select_workspace":
    case "grant_consent":
    case "reclaim_storage":
    case "update_engine":
      return { accion: "ajustes", clave: ACTION_LABEL_KEY[action] };
    default:
      return null;
  }
}

/** El gesto principal que ofrece cada clase del catálogo, o ninguno. */
export function gestoDelFallo(clase?: string) {
  if (!clase || clase === "desconocido") return null;
  const entry = STATUS_CATALOG[clase];
  if (!entry?.action) return null;
  // Solo los gestos accionables en la barra del hilo.
  if (
    clase === "tope_de_gasto" ||
    clase === "contexto_lleno" ||
    clase === "modelo_no_existe" ||
    clase === "memoria_perdida"
  ) {
    return null;
  }
  return mapActionToGesto(entry.action);
}

type FilaDeFallo = { meta?: string; text: string; fallo?: FalloDelTurno };

/**
 * Sin clase (envío rechazado o fallo sin clasificar) ofrece reintentar solo en la fila vigente.
 * Los estados `transient` (`machine_starting`, etc.) y `info` nunca ofrecen «Reintentar».
 */
export function gestoDeLaFila(msg: FilaDeFallo, vigente: boolean) {
  const st = statusDelHilo(msg);
  if (st.clase === "transient" || st.clase === "info") return null;
  if (st.code === "turn_unsaved" || st.code === "stop_failed") return null;
  if (msg.meta !== "fallo" && msg.meta !== "limite" && msg.meta !== "accion") return null;
  const clase = msg.fallo?.clase;
  const gesto =
    clase && clase !== "desconocido"
      ? gestoDelFallo(clase)
      : { accion: "reintentar" as const, clave: "chat.failure.retry" };
  if (gesto?.accion === "reintentar" && !vigente) return null;
  return gesto;
}

/** Los fallos que la línea del cupo deja resueltos: la tarea ya siguió. */
export function cupoResuelveElFallo(clase?: string) {
  return clase === "sin_cupo" || clase === "sin_saldo";
}

function horaDeVuelta(ms: number) {
  const fecha = new Date(ms);
  const now = new Date();
  const hoy = fecha.toDateString() === now.toDateString();
  const time = df({ timeStyle: "short" }).format(fecha).trim();
  if (hoy) return time;
  const yearAhead = new Date(now);
  yearAhead.setFullYear(yearAhead.getFullYear() + 1);
  const omitYear = fecha.getFullYear() === now.getFullYear() || (ms >= now.getTime() && ms < yearAhead.getTime());
  const day = df(omitYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" })
    .format(fecha)
    .replace(/\.$/, "")
    .trim();
  return `${day}, ${time}`;
}

/** Qué dice la línea de una tarea que siguió tras quedarse sin cupo. */
export function prosaDelCambioPorCupo(c: CambioPorCupo) {
  if (c.to && c.from) {
    if (!c.until) return t("chat.quota.switched", { to: c.to, from: c.from });
    const datos = { to: c.to, from: c.from, time: horaDeVuelta(c.until) };
    const text =
      new Date(c.until).toDateString() === new Date().toDateString()
        ? t("chat.quota.switched_until", datos)
        : t("chat.quota.switched_until_day", datos);
    return text.replace(/\.{2,}$/, ".");
  }
  return c.from ? t("chat.quota.resumed_account", { account: c.from }) : t("chat.quota.resumed");
}
