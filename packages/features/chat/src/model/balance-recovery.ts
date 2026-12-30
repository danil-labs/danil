/**
 * Recuperación tras rechazo por saldo en Danil Credits y camino único de reintento:
 * 1) «Reintentar» y «Cambiar a <nivel>» comparten `createTurnRetry` con política según quién entra:
 *    - «Reintentar» manual: nunca se bloquea por texto o archivos en la caja (reenvía sin tocar
 *      la caja), conserva texto, menciones, destinatarios y adjuntos (incluidos solo archivo),
 *      atiende `retryDeliveries` y, con tarea ocupada o cola pendiente, ENCOLA el reintento.
 *    - «Cambiar a <nivel>»: aplica el modelo primero; no corre `retryDeliveries`; si hay turno
 *      activo, asentamiento, traspaso, cola pendiente o contenido (texto o archivos) en la caja,
 *      deja el modelo aplicado, no toca la caja y no envía.
 * 2) Sin ese botón: devuelve el mensaje rechazado (y sus adjuntos, sin perder ni duplicar)
 *    a la caja solo si está vacía (sin texto ni archivos), el turno no produjo respuesta y una
 *    sola vez al fallar en vivo.
 */
import type { Draft, HistoryEntry } from "../../../../ui/src/lib/draft.ts";
import { manifiesto, t } from "../../../../ui/src/lib/i18n.ts";
import type { OpcionDeModelo } from "../../../../ui/src/lib/models.ts";
import type { Encolado } from "../../../../ui/src/lib/queue.ts";
import { danilCreditsTierLabel } from "../../../../ui/src/lib/tasks/index.ts";
import { lighterCreditsOption, statusDelHilo } from "./failures.ts";
import type { Msg } from "./messageTypes.ts";
import { relevoDe } from "./transcript-render.ts";
import type { Turn } from "./transcript-types.ts";

/** Códigos de rechazo por saldo (no incluye `saldo_incompleto`, que ya entregó respuesta parcial). */
export const BALANCE_REJECTION_CODES = new Set([
  "sin_saldo",
  "insufficient_credits",
  "insufficient_funds",
  "insufficient_funds_for_request",
  "inference_not_admitted",
]);

/** La caja solo está libre si no tiene texto escrito ni archivos adjuntos pendientes. */
export function isDraftEmpty(draft: Pick<Draft, "input" | "archivos"> | undefined): boolean {
  if (!draft) return true;
  return draft.input.trim().length === 0 && draft.archivos.length === 0;
}

/**
 * Último mensaje real escrito por la persona en el hilo (excluye respuestas a preguntas y
 * decisiones de permiso). Incluye mensajes con texto, con adjuntos o de solo adjuntos.
 */
export function lastUserPrompt(msgs: readonly Msg[]): Msg | null {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role !== "user" || m.permission || m.respuestas?.length) continue;
    if (!m.text.trim() && !(m.attachments?.length)) continue;
    return m;
  }
  return null;
}

/** Frase localizada para confirmar en pantalla que el modelo sí cambió cuando no se pudo reenviar. */
export function switchedModelNotice(opcion: OpcionDeModelo): string {
  const lang: "es" | "en" = manifiesto().codigo.startsWith("en") ? "en" : "es";
  const label = danilCreditsTierLabel(opcion.model.id, lang) ?? opcion.model.label;
  return t("chat.failure.switched_model", { model: label });
}

function hasDeliveriesResumeFailure(msgs: readonly Msg[]): boolean {
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.meta === "fallo" && m.resume === "deliveries") return true;
    if (m.role === "user" && !m.permission && !m.respuestas?.length && (m.text.trim() || m.attachments?.length)) {
      return false;
    }
  }
  return false;
}

export type TurnRetryDeps = {
  msgs: () => readonly Msg[];
  sessionKey: () => string;
  /** Borrador actual de la caja: solo bloquea «Cambiar a <nivel>» (nunca «Reintentar» manual). */
  peekDraft: () => Pick<Draft, "input" | "archivos"> | undefined;
  /** Tarea ocupada (viva, asentándose, inyectando o con handoff/traspaso bloqueado). */
  isBusy: () => boolean;
  /** Cola pendiente (en mano, guardada o bandeja de salida). */
  hasQueued: () => boolean;
  currentSendConfig: () => {
    provider: string;
    model: string | null;
    effort: string | null;
    permission_mode: string | null;
  };
  /** Envío directo al motor (`enviar`), preservando texto, menciones, destinatarios y adjuntos. */
  sendDirect: (m: Omit<Encolado, "id">) => Promise<boolean>;
  /**
   * Encola el reintento cuando «Reintentar» manual se pulsa con tarea ocupada o cola pendiente
   * (sin tocar el borrador de la caja).
   */
  enqueueRetry?: (m: Omit<Encolado, "id">) => Promise<boolean> | boolean;
  /** Caso especial exclusivo de «Reintentar» manual ante fallo de reanudación por entregas pendientes. */
  retryDeliveries?: () => Promise<boolean>;
  /** Aviso visible cuando «Cambiar a <nivel>» aplicó el modelo pero no pudo reenviar. */
  onModelChangedOnly?: (opcion: OpcionDeModelo, noticeText: string) => void;
};

/**
 * Camino único de reintento compartido por «Reintentar» y «Cambiar a <nivel>»,
 * con política diferenciada según quién entra:
 * - `retry`: nunca se bloquea por contenido en la caja (reenvía sin tocarla); si la tarea
 *   está ocupada o tiene cola encola el reintento; `retryDeliveries` corre solo aquí y
 *   después de las guardas.
 * - `switchModelAndRetry`: aplica el modelo, nunca corre `retryDeliveries`, solo reenvía si
 *   no hay tarea ocupada, cola ni contenido en la caja, y si no puede reenviar avisa en
 *   pantalla que el modelo sí cambió.
 */
export function createTurnRetry(deps: TurnRetryDeps) {
  const inFlight = new Set<string>();
  const retriedRowKeys = new Set<string>();
  const retriedMsgRefs = new WeakSet<object>();

  async function dispatchRetry(opts: {
    mode: "manual" | "switch_model";
    sourceRow?: Msg;
  }): Promise<boolean> {
    const { mode, sourceRow } = opts;
    const key = deps.sessionKey();
    if (inFlight.has(key)) return false;
    const rowKey = sourceRow?.clave ? `${key}:${sourceRow.clave}` : null;
    if (sourceRow && (retriedMsgRefs.has(sourceRow) || (rowKey !== null && retriedRowKeys.has(rowKey)))) {
      return false;
    }

    const busyOrQueued = deps.isBusy() || deps.hasQueued();
    if (mode === "switch_model") {
      if (busyOrQueued || !isDraftEmpty(deps.peekDraft())) return false;
    } else if (deps.retryDeliveries && hasDeliveriesResumeFailure(deps.msgs())) {
      // `retryDeliveries` corre solo en «Reintentar» manual y después de las guardas.
      if (busyOrQueued) return false;
      inFlight.add(key);
      try {
        const resumed = await deps.retryDeliveries();
        if (resumed && sourceRow) {
          retriedMsgRefs.add(sourceRow);
          if (rowKey !== null) retriedRowKeys.add(rowKey);
        }
        return resumed;
      } finally {
        inFlight.delete(key);
      }
    }

    const last = lastUserPrompt(deps.msgs());
    if (!last) return false;

    const cfg = deps.currentSendConfig();
    const payload: Omit<Encolado, "id"> = {
      text: last.text,
      task_mentions: last.task_mentions,
      recipients: last.recipients,
      provider: cfg.provider,
      model: cfg.model,
      effort: cfg.effort,
      permission_mode: cfg.permission_mode,
      attachments: last.attachments ? [...last.attachments] : [],
    };

    inFlight.add(key);
    try {
      const sent =
        mode === "manual" && busyOrQueued && deps.enqueueRetry
          ? await deps.enqueueRetry(payload)
          : await deps.sendDirect(payload);
      if (sent && sourceRow) {
        retriedMsgRefs.add(sourceRow);
        if (rowKey !== null) retriedRowKeys.add(rowKey);
      }
      return sent;
    } finally {
      inFlight.delete(key);
    }
  }

  function retry(sourceRow?: Msg): Promise<boolean> {
    return dispatchRetry({ mode: "manual", sourceRow });
  }

  /**
   * «Cambiar a <nivel>»: aplica el modelo primero y delega el reenvío al mismo camino
   * en modo `switch_model` (sin `retryDeliveries`). Si el modelo no quedó aplicado
   * (p. ej. abrió confirmación de traspaso), no envía ni avisa. Si quedó aplicado pero
   * no se puede reenviar (cola, tarea ocupada o caja con contenido), deja el modelo
   * cambiado, no toca la caja y muestra aviso de que sí cambió.
   */
  async function switchModelAndRetry(
    applyModel: (opcion: OpcionDeModelo) => boolean,
    opcion: OpcionDeModelo,
    sourceRow?: Msg,
  ): Promise<boolean> {
    const key = deps.sessionKey();
    if (inFlight.has(key)) return false;
    const rowKey = sourceRow?.clave ? `${key}:${sourceRow.clave}` : null;
    if (sourceRow && (retriedMsgRefs.has(sourceRow) || (rowKey !== null && retriedRowKeys.has(rowKey)))) {
      return false;
    }
    const applied = applyModel(opcion);
    if (!applied) return false;
    const sent = await dispatchRetry({ mode: "switch_model", sourceRow });
    if (!sent) deps.onModelChangedOnly?.(opcion, switchedModelNotice(opcion));
    return sent;
  }

  return { retry, switchModelAndRetry };
}

function turnHasAgentAnswer(turn: Turn): boolean {
  if (turn.role !== "agent") return false;
  if (turn.text.trim().length > 0) return true;
  if ((turn.tools?.length ?? 0) > 0) return true;
  if ((turn.pieces?.length ?? 0) > 0) return true;
  if ((turn.artifacts?.length ?? 0) > 0) return true;
  if ((turn.questions?.length ?? 0) > 0) return true;
  if ((turn.reasoning?.length ?? 0) > 0) return true;
  return false;
}

export type BalanceRecoveryCandidate = {
  /** Identidad estable del fallo para garantizar que se devuelva como máximo una vez. */
  failureKey: string;
  /** Contenido del último mensaje de la persona rechazado por saldo. */
  entry: HistoryEntry;
  /** Adjuntos registrados en el turno rechazado (respaldo si la memoria local de envío ya no los tiene). */
  attachments: string[];
};

/**
 * Decide si el último turno fallido por saldo debe devolverse a la caja.
 * Devuelve `null` si produjo respuesta, si la fila ofrece «Cambiar a <nivel>» o si no es rechazo por saldo.
 */
export function balanceFailureToRestore(params: {
  session: string;
  turns: readonly Turn[];
  currentModel?: string | null;
  currentSurface?: string | null;
  options?: readonly OpcionDeModelo[];
  modelLocked?: boolean;
  lockedAgent?: string;
}): BalanceRecoveryCandidate | null {
  const { turns } = params;
  let userIndex = -1;
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i];
    if (turn.role !== "user" || turn.permission != null || (turn.answers?.length ?? 0) > 0) continue;
    userIndex = i;
    break;
  }
  if (userIndex < 0) return null;

  const afterUser = turns.slice(userIndex + 1);
  if (afterUser.length === 0) return null;
  if (afterUser.some(turnHasAgentAnswer)) return null;
  if (afterUser.some((turn) => Boolean(turn.quota))) return null;

  let failureIndex = -1;
  for (let i = afterUser.length - 1; i >= 0; i--) {
    const turn = afterUser[i];
    if (turn.role === "system" && (Boolean(turn.fallo) || turn.meta === "fallo")) {
      failureIndex = userIndex + 1 + i;
      break;
    }
  }
  if (failureIndex < 0) return null;

  const userTurn = turns[userIndex];
  const failureTurn = turns[failureIndex];
  const status = statusDelHilo({
    text: failureTurn.text,
    meta: failureTurn.meta ?? undefined,
    fallo: failureTurn.fallo ?? undefined,
    status_class: failureTurn.status_class,
  });
  if (!BALANCE_REJECTION_CODES.has(status.code)) return null;

  const hasLighterButton =
    status.code === "insufficient_funds_for_request" &&
    lighterCreditsOption({
      affordableModel: status.affordableModel,
      currentModel: params.currentModel ?? failureTurn.fallo?.model ?? userTurn.model ?? null,
      currentSurface: params.currentSurface,
      options: params.options,
      modelLocked: params.modelLocked,
      lockedAgent: params.lockedAgent,
    }) !== null;
  if (hasLighterButton) return null;

  const userId = userTurn.id ?? `u:${userIndex}`;
  const failureId = failureTurn.id ?? `f:${failureIndex}`;
  const text = relevoDe(userTurn.text)?.texto ?? userTurn.text;
  return {
    failureKey: `${params.session}:${userId}:${failureId}`,
    entry: {
      text,
      task_mentions: userTurn.task_mentions,
      recipients: userTurn.recipients ?? undefined,
    },
    attachments: userTurn.attachments ? [...userTurn.attachments] : [],
  };
}

export type BalanceDraftRecoveryDeps = {
  peekDraft: (key: string) => Pick<Draft, "input" | "archivos"> | undefined;
  restoreFailed: (key: string, entry: HistoryEntry, files: string[]) => unknown;
  currentModel: (session: string) => string | null;
  currentSurface: (session: string) => string | null;
  options: () => readonly OpcionDeModelo[];
  modelLocked: (session: string) => boolean;
  lockedAgent: (session: string) => string | undefined;
};

/**
 * Rastrea adjuntos enviados en turnos vivos y devuelve una sola vez el texto (y adjuntos
 * sin perder ni duplicar) cuando un turno cierra en vivo rechazado por saldo sin botón alternativo.
 */
export function createBalanceDraftRecovery(deps: BalanceDraftRecoveryDeps) {
  const restoredKeys = new Set<string>();
  const sentAttachments = new Map<string, string[]>();

  function recordSentAttachments(session: string, files: readonly string[]) {
    if (files.length > 0) sentAttachments.set(session, [...files]);
    else sentAttachments.delete(session);
  }

  function clearSentAttachments(session: string) {
    sentAttachments.delete(session);
  }

  function onLiveTurnSettled(session: string, turns: readonly Turn[]): boolean {
    const sentFiles = sentAttachments.get(session) ?? [];
    sentAttachments.delete(session);

    const candidate = balanceFailureToRestore({
      session,
      turns,
      currentModel: deps.currentModel(session),
      currentSurface: deps.currentSurface(session),
      options: deps.options(),
      modelLocked: deps.modelLocked(session),
      lockedAgent: deps.lockedAgent(session),
    });
    if (!candidate) return false;
    if (restoredKeys.has(candidate.failureKey)) return false;
    restoredKeys.add(candidate.failureKey);

    const draft = deps.peekDraft(session);
    if (!isDraftEmpty(draft)) return false;
    const files = sentFiles.length > 0 ? sentFiles : candidate.attachments;
    if (!candidate.entry.text.trim() && files.length === 0) return false;

    deps.restoreFailed(session, candidate.entry, files);
    return true;
  }

  function reset() {
    restoredKeys.clear();
    sentAttachments.clear();
  }

  return { recordSentAttachments, clearSentAttachments, onLiveTurnSettled, reset };
}
