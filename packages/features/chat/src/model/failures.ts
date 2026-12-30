/**
 * Qué dice y qué ofrece la fila de un turno o rechazo en el hilo.
 * Delega la clasificación y el formato al catálogo único (`packages/ui/src/lib/status/`).
 */
import { asFailure, prosaDe } from "../../../../ui/src/lib/failure.ts";
import { esClave, manifiesto, t } from "../../../../ui/src/lib/i18n.ts";
import type { OpcionDeModelo } from "../../../../ui/src/lib/models.ts";
import { prosa } from "../../../../ui/src/lib/prose.ts";
import { CLASS_FALLBACK_MESSAGE_KEY, isStatusClass, STATUS_CATALOG } from "../../../../ui/src/lib/status/catalog.ts";
import { ACTION_LABEL_KEY, formatQuotaTime, formatStatusPhraseWith } from "../../../../ui/src/lib/status/format-core.ts";
import { plainSentence } from "../../../../ui/src/lib/status/plain.ts";
import { isInterruptionText, statusOf, statusOfTurn } from "../../../../ui/src/lib/status/resolve.ts";
import type { Status, StatusClass } from "../../../../ui/src/lib/status/types.ts";
import {
  DANIL_CREDITS_CLAUDE_SURFACE,
  normalizeDanilCreditsCatalogId,
  parseAffordableDanilCreditsModel,
} from "../../../../ui/src/lib/tasks/index.ts";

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
  /** Motivo específico del productor (p. ej. `insufficient_funds_for_request` bajo `clase: sin_saldo`). */
  motivo?: string;
  /** Saldo disponible exacto en micro-MXN (`1 crédito = 1_000_000`) enviado por el productor. */
  available_mxn_micro?: string;
  /** Modelo usado en el turno que falló, cuando el motor lo selló. */
  model?: string;
  /** Modelo más capaz por debajo del pedido para el que sí alcanza (`danil/ligero` | `danil/equilibrado`). */
  affordable_model?: string;
};

/** Con qué cuenta siguió una tarea cortada por cupo. Ver `quota::QuotaResume`. */
export type CambioPorCupo = {
  from?: string | null;
  to?: string | null;
  until?: number | null;
};

type ConFallo = { text: string; meta?: string; fallo?: FalloDelTurno; status_class?: string | null };

function explicitStatusClassOf(msg: { fallo?: FalloDelTurno; status_class?: string | null }): StatusClass | undefined {
  if (isStatusClass(msg.fallo?.status_class)) return msg.fallo.status_class;
  if (isStatusClass(msg.status_class)) return msg.status_class;
  return undefined;
}

/**
 * Desenlace de actividad para un `ChatEvent(done)`: decide primero por `status_class`
 * (contrato aditivo: `status_class` manda sobre `ok`), y solo cae en `ok` con motores viejos.
 */
export function doneOutcome(
  ok: boolean | null | undefined,
  statusClass?: string | null,
): "done" | "failed" | "interrupted" {
  if (isStatusClass(statusClass)) {
    if (statusClass === "error") return "failed";
    if (statusClass === "info") return ok === true ? "done" : "interrupted";
    return "done";
  }
  return ok === false ? "failed" : "done";
}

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
export function esInterrupcionDelHilo(msg: {
  role?: string;
  meta?: string;
  text: string;
  fallo?: FalloDelTurno;
  status_class?: string | null;
}): boolean {
  if (msg.role && msg.role !== "system") return false;
  const explicitClass = explicitStatusClassOf(msg);
  // Si el productor indicó una clase distinta de `info` (p. ej. `transient`), esa clase manda.
  if (explicitClass && explicitClass !== "info") return false;
  if (msg.meta === "interrupted") return true;
  if (msg.fallo?.clase === "interrupted" || msg.fallo?.clase === "cancelled") return true;
  return (
    msg.meta === "fallo" &&
    (!msg.fallo || msg.fallo.clase === "desconocido") &&
    isInterruptionText(msg.text)
  );
}

/** Único predicado de fallo real del hilo: decide primero por `status_class`, luego por `statusDelHilo`. */
export function esFalloReal(msg: {
  role?: string;
  meta?: string;
  text: string;
  fallo?: FalloDelTurno;
  status_class?: string | null;
}): boolean {
  if (msg.role && msg.role !== "system") return false;
  const explicitClass = explicitStatusClassOf(msg);
  if (explicitClass) return explicitClass === "error";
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
  if (msg.meta === "task_loop_detected") {
    return {
      code: "task_loop_detected",
      clase: "action_required",
      what: { clave: "chat.loop.detected" },
      detail: "",
      reportable: false,
    };
  }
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
  const explicitClass = explicitStatusClassOf(msg);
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
    const fallo = explicitClass && !f.status_class ? { ...f, status_class: explicitClass } : f;
    const st = statusOfTurn(fallo, { rawText: msg.text });
    // Cuando la fila viene de un rechazo con datos interpolados o explicación del motor (p. ej. máquina por nombre,
    // comando o `handler_limit_unenforceable`), conserva `msg.text` ya contextualizado si no es crudo ni `[object Object]`.
    const knownTurnPhrase = esClave(`chat.failure.${f.clase}`) || f.clase === NEW_VERSION_CLASS;
    const contextual = knownTurnPhrase || Object.hasOwn(STATUS_CATALOG, msg.text) ? null : plainSentence(msg.text);
    const what = contextual
      ? contextual
      : st.code === "unknown"
        ? prosaDe(msg.text)
        : st.what;
    return { ...st, what };
  }
  const resolvedText = msg.text.trim() ? prosaDe(msg.text) : "";
  if (explicitClass) {
    return {
      code: explicitClass,
      clase: explicitClass,
      what: resolvedText || { clave: CLASS_FALLBACK_MESSAGE_KEY[explicitClass] },
      ...(explicitClass === "error" ? { action: "retry" as const } : {}),
      detail: "",
      reportable: explicitClass === "error",
    };
  }
  if (msg.meta !== "fallo") return { code: msg.meta ?? "info", clase: "info", what: resolvedText, detail: "", reportable: false };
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
  return formatStatusPhraseWith(st, langActivo(), t, { locale: manifiesto().formato });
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

type FilaDeFallo = { meta?: string; text: string; fallo?: FalloDelTurno; status_class?: string | null };

/**
 * Sin clase (envío rechazado o fallo sin clasificar) ofrece reintentar solo en la fila vigente.
 * Los estados `transient` (`machine_starting`, etc.) y `info` nunca ofrecen «Reintentar».
 */
export function gestoDeLaFila(msg: FilaDeFallo, vigente: boolean) {
  const st = statusDelHilo(msg);
  if (st.clase === "transient" || st.clase === "info") return null;
  if (st.code === "turn_unsaved" || st.code === "stop_failed") return null;
  if (msg.meta !== "fallo" && !explicitStatusClassOf(msg)) return null;
  const clase = msg.fallo?.clase;
  const gesto =
    clase && clase !== "desconocido"
      ? gestoDelFallo(clase)
      : st.action
        ? mapActionToGesto(st.action)
        : st.clase === "error"
          ? { accion: "reintentar" as const, clave: "chat.failure.retry" }
          : null;
  if (gesto?.accion === "reintentar" && !vigente) return null;
  return gesto;
}

/** Los fallos que la línea del cupo deja resueltos: la tarea ya siguió. */
export function cupoResuelveElFallo(clase?: string) {
  return clase === "sin_cupo" || clase === "sin_saldo";
}

/** Qué dice la línea de una tarea que siguió tras quedarse sin cupo. */
export function prosaDelCambioPorCupo(c: CambioPorCupo) {
  if (c.to && c.from) {
    if (!c.until) return t("chat.quota.switched", { to: c.to, from: c.from });
    const lang: "es" | "en" = manifiesto().codigo.startsWith("en") ? "en" : "es";
    const { sameDay, text: time } = formatQuotaTime(c.until, lang, { locale: manifiesto().formato });
    const datos = { to: c.to, from: c.from, time };
    const text = sameDay ? t("chat.quota.switched_until", datos) : t("chat.quota.switched_until_day", datos);
    return text.replace(/\.{2,}$/, ".");
  }
  return c.from ? t("chat.quota.resumed_account", { account: c.from }) : t("chat.quota.resumed");
}

/**
 * Resuelve la opción de modelo sugerida por el servidor (`affordable_model`),
 * solo si ese modelo está en la lista de modelos que la app muestra y es utilizable
 * (y sin ofrecer el mismo nivel ni uno más capaz cuando el modelo actual también está en el catálogo).
 * La app nunca deduce qué modelo cabe ni fija una lista de niveles en código.
 */
export function lighterCreditsOption(params: {
  affordableModel?: string | null;
  currentModel?: string | null;
  currentSurface?: string | null;
  options?: readonly OpcionDeModelo[];
  modelLocked?: boolean;
  lockedAgent?: string;
}): OpcionDeModelo | null {
  if (params.modelLocked) return null;
  const targetId = parseAffordableDanilCreditsModel(params.affordableModel);
  if (!targetId) return null;
  const currentId = normalizeDanilCreditsCatalogId(params.currentModel);
  if (!currentId || currentId === targetId) return null;

  const usableOptions = (params.options ?? []).filter(
    (option) => option.usable && (!params.lockedAgent || option.agent === params.lockedAgent),
  );
  const candidates = usableOptions.filter((option) => option.model.id === targetId);
  if (candidates.length === 0) return null;

  const chosen =
    candidates.find((option) => params.currentSurface && option.superficie === params.currentSurface) ??
    candidates.find((option) => option.superficie === DANIL_CREDITS_CLAUDE_SURFACE) ??
    candidates[0];

  // Exige comprobar el orden relativo en la lista ordenada del catálogo de la misma superficie:
  // si el modelo actual no aparece en `sameSurface` (orden no demostrable) o el sugerido no es
  // estrictamente anterior, falla cerrado para nunca ofrecer un nivel igual o más capaz.
  const sameSurface = usableOptions.filter((option) => option.superficie === chosen.superficie);
  const currentIndex = sameSurface.findIndex((option) => option.model.id === currentId);
  const targetIndex = sameSurface.findIndex((option) => option.model.id === targetId);
  if (currentIndex === -1 || targetIndex === -1 || targetIndex >= currentIndex) {
    return null;
  }

  return chosen;
}

/** Manejadores de `StatusNote` para un hito de fallo en el hilo. */
export function threadStatusHandlers(handlers: {
  onReintentar?: () => void;
  onCuentas?: () => void;
  onComprarCreditos?: () => void;
  onElegirModelo?: () => void;
  onLiberarEspacio?: () => void;
  onElegirEspacio?: () => void;
  onAjustes?: () => void;
  onRecargar?: () => void;
}) {
  const buy = handlers.onComprarCreditos ?? handlers.onCuentas;
  return {
    retry: handlers.onReintentar,
    switch_account: handlers.onCuentas,
    reauth: handlers.onCuentas,
    top_up: buy,
    pick_model: handlers.onElegirModelo,
    manage_plan: handlers.onComprarCreditos,
    raise_spend_limit: handlers.onComprarCreditos,
    reclaim_storage: handlers.onLiberarEspacio,
    select_workspace: handlers.onElegirEspacio,
    select_org: handlers.onElegirEspacio,
    settings: handlers.onAjustes,
    reload: handlers.onRecargar,
  };
}
