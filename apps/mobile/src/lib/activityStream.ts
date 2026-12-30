import { classify, toolCancel, type ToolCancel, isMcpTool, joinSteps, joinableStep, type StepKind } from "@danil/chat";
import type { ChatEvent, Turn } from "@danil/protocol";
import { markAnswered } from "./answerEnds.ts";

/** Una herramienta, o una decisión de permiso: negar no es fallar, por eso `allowed` va aparte de `ok`. */
export type Step = {
  id?: string;
  segmentId?: string;
  kind: StepKind | "permission";
  name: string;
  target: string | null;
  ok: boolean | null;
  running: boolean;
  /** Por qué no terminó, si la cancelaron; entonces no es un fallo. */
  cancel?: ToolCancel;
  allowed?: boolean;
  by?: string | null;
};

/** Una fila: uno o varios pasos seguidos de la misma clase, que se leen como un acto. */
export type StepRow = { kind: Step["kind"]; steps: Step[] };

/** Renglones que puede emitir el stream vivo (subtipo estricto de `Line`). */
export type LiveLine =
  /** `live` es lo que se escribe ahora; otra clave es una respuesta ya terminada con el turno abierto. */
  | { key: string; kind: "message"; role: "agent"; text: string; images: string[]; attachments: string[] }
  | { key: string; kind: "progress"; text: string }
  | { key: string; kind: "steps"; rows: StepRow[] }
  | { key: string; kind: "reasoning"; text: string; durationMs: null; live: true; segmentId?: string };

export const stepOf = (name: string, target: string | null, ok: boolean | null = null, running = false): Step => ({
  kind: classify(name),
  name,
  target,
  ok,
  running,
});

export const groupSteps = (steps: readonly Step[]): StepRow[] =>
  joinSteps(
    steps,
    (step) => step.kind,
    (kind, step, row) => joinableStep(kind, step, row, (s) => isMcpTool(s.name)),
  );

type SavedSlot = { field: "reasoning" | "piece" | "text"; index: number };
type Scope = {
  segmentId?: string;
  messageId?: string;
  order?: number;
  consumed?: number;
  savedAt?: SavedSlot;
  /** Ocurrencias ya guardadas en `turn.tools` que pertenecen a llamadas anteriores del mismo `(segmentId, name, target)`. */
  savedBefore?: number;
  /** El agente terminó de contestar aquí aunque el turno siga (`answerEnds.ts`). */
  answered?: boolean;
};

export type LivePiece = Scope & ({ text: string } | { step: Step } | { reasoning: { key: string; text: string } });

const sameScope = (piece: LivePiece, event: Pick<ChatEvent, "segment_id" | "message_id">) =>
  (!event.segment_id || piece.segmentId === event.segment_id) && (!event.message_id || piece.messageId === event.message_id);

const nextOrder = (live: readonly LivePiece[]) => live.reduce((max, piece) => Math.max(max, piece.order ?? 0), 0) + 1;

const toolScopeKey = (segmentId: string, name: string, target: string | null) => JSON.stringify([segmentId, name, target]);

/**
 * Procedencia de herramientas ya acreditadas en lecturas anteriores de esta
 * secuencia `live`, atada a la instancia del arreglo para no fugar entre tareas
 * ni impedir que `live` quede vacío (`[]`).
 */
const claimedToolsOf = new WeakMap<readonly LivePiece[], ReadonlyMap<string, number>>();

const carryClaimed = (from: readonly LivePiece[], to: readonly LivePiece[]) => {
  const claimed = claimedToolsOf.get(from);
  if (claimed && to !== from) claimedToolsOf.set(to, claimed);
  return to;
};

/** Cierra pasos que quedaron `running` al terminar el turno o empezar un bloque nuevo del modelo. */
const settleSteps = (live: readonly LivePiece[]): readonly LivePiece[] =>
  live.some((piece) => "step" in piece && piece.step.running)
    ? live.map((piece) => ("step" in piece && piece.step.running ? { ...piece, step: { ...piece.step, running: false } } : piece))
    : live;

/**
 * Incorpora un evento del stream vivo preservando identidades (`id`, `segment_id`, `message_id`),
 * fronteras de ráfaga cuando falta `message_id`, y el progreso de reconciliación (`consumed`/`savedAt`).
 */
export function applyLive(
  live: readonly LivePiece[],
  event: Pick<ChatEvent, "kind" | "text"> & Partial<ChatEvent>,
): readonly LivePiece[] {
  const scope: Scope = {
    ...(event.segment_id ? { segmentId: event.segment_id } : {}),
    ...(event.message_id ? { messageId: event.message_id } : {}),
    order: nextOrder(live),
  };

  if (event.kind === "background" || event.kind === "done") return carryClaimed(live, markAnswered(settleSteps(live)));

  if (event.kind === "delta" || event.kind === "reasoning") {
    const isReasoning = event.kind === "reasoning";
    // Solo `message_id` permite volver atrás sobre otras piezas; `segment_id` delimita el turno, no la ráfaga.
    const identified = Boolean(event.message_id);
    const index = event.starts_message
      ? -1
      : live.findLastIndex(
          (piece, i) =>
            !piece.answered &&
            sameScope(piece, event) &&
            (identified || i === live.length - 1) &&
            (isReasoning ? "reasoning" in piece : "text" in piece),
        );
    const previous = index >= 0 ? live[index] : undefined;
    const carried: Scope = {
      ...scope,
      ...(previous?.consumed ? { consumed: previous.consumed } : {}),
      ...(previous?.savedAt ? { savedAt: previous.savedAt } : {}),
    };
    const piece: LivePiece = isReasoning
      ? {
          ...carried,
          reasoning: {
            key:
              previous && "reasoning" in previous
                ? previous.reasoning.key
                : `${event.segment_id ?? "live"}:reasoning:${live.filter((p) => "reasoning" in p && p.segmentId === event.segment_id).length}`,
            text: (previous && "reasoning" in previous ? previous.reasoning.text : "") + event.text,
          },
        }
      : {
          ...carried,
          text: (previous && "text" in previous ? previous.text : "") + event.text,
        };
    // Cuando llega texto o razonamiento del modelo, cualquier herramienta previa ya devolvió resultado.
    const base = settleSteps(live);
    return carryClaimed(live, index < 0 ? [...base, piece] : base.map((p, i) => (i === index ? piece : p)));
  }

  if (event.kind === "tool" || event.kind === "tool_done") {
    const claimed = claimedToolsOf.get(live);
    const index = live.findLastIndex((piece) => {
      if (!("step" in piece)) return false;
      if (event.id) {
        return piece.step.id === event.id && (!event.segment_id || !piece.segmentId || piece.segmentId === event.segment_id);
      }
      return (
        event.kind === "tool_done" &&
        sameScope(piece, { segment_id: event.segment_id }) &&
        piece.step.id === undefined &&
        piece.step.ok === null &&
        piece.step.name === event.text
      );
    });
    const previous = index >= 0 ? live[index] : undefined;
    const cancel = toolCancel(event);
    const step: Step = {
      ...(previous && "step" in previous ? previous.step : stepOf(event.text, event.target ?? null)),
      ...(event.target != null ? { target: event.target } : {}),
      ...(event.id ? { id: event.id } : {}),
      ...(event.segment_id ? { segmentId: event.segment_id } : {}),
      // Igual que escritorio (`transcript-events.ts`): sin `id` no hay `tool_done` emparejable que lo cierre.
      running: event.kind === "tool" && Boolean(event.id),
      ok: event.kind === "tool_done" ? (event.ok ?? null) : null,
      ...(cancel ? { cancel } : {}),
    };
    const key = step.segmentId ? toolScopeKey(step.segmentId, step.name, step.target) : null;
    const inherited =
      key && (!previous || ("step" in previous && previous.step.target !== step.target))
        ? (claimed?.get(key) ?? 0)
        : 0;
    const savedBefore = Math.max(previous?.savedBefore ?? 0, inherited);
    const piece: LivePiece = {
      ...scope,
      ...(savedBefore > 0 ? { savedBefore } : {}),
      step,
    };
    return carryClaimed(live, index < 0 ? [...live, piece] : live.map((p, i) => (i === index ? piece : p)));
  }

  return live;
}

/** Recorte clásico para motores/eventos sin `segment_id` ni historial guardado emparejable. */
function legacyRemainder(piece: LivePiece, prefix: LivePiece | undefined): LivePiece | null {
  if (!prefix) return piece;
  if ("text" in piece && "text" in prefix && piece.text.startsWith(prefix.text)) {
    return piece.text.length > prefix.text.length ? { ...piece, text: piece.text.slice(prefix.text.length) } : null;
  }
  if ("reasoning" in piece && "reasoning" in prefix && piece.reasoning.text.startsWith(prefix.reasoning.text)) {
    return piece.reasoning.text.length > prefix.reasoning.text.length
      ? { ...piece, reasoning: { ...piece.reasoning, text: piece.reasoning.text.slice(prefix.reasoning.text.length) } }
      : null;
  }
  return "step" in piece && "step" in prefix ? null : piece;
}

type TextCandidate = { text: string; field: SavedSlot["field"]; index: number; slotKey: string };

function savedTextCandidates(turn: Turn, segmentId: string, isReasoning: boolean): TextCandidate[] {
  if (isReasoning) {
    return (turn.reasoning ?? []).map((block, index) => ({
      text: block.text,
      field: "reasoning" as const,
      index,
      slotKey: `${segmentId}:reasoning:${index}`,
    }));
  }
  const hasPieceText = (turn.pieces ?? []).some((piece) => "text" in piece);
  if (hasPieceText) {
    return (turn.pieces ?? []).flatMap((piece, index) =>
      "text" in piece ? [{ text: piece.text, field: "piece" as const, index, slotKey: `${segmentId}:piece:${index}` }] : [],
    );
  }
  return [{ text: turn.text ?? "", field: "text" as const, index: 0, slotKey: `${segmentId}:text:0` }];
}

/**
 * Reconcilia lo recibido en vivo contra la última lectura guardada:
 * - Solo se retira contenido acreditado en el turno guardado del mismo `segmentId`.
 * - Las herramientas se emparejan 1 a 1 (una guardada nunca borra dos vivas iguales).
 * - El texto/razonamiento guarda su posición (`consumed` + `savedAt`) para reconciliar múltiples lecturas sin duplicar.
 */
export function liveAfterRead(
  now: readonly LivePiece[],
  before: readonly LivePiece[],
  read: { running: boolean; resync: boolean; saved?: readonly Turn[] },
): readonly LivePiece[] {
  if (!read.running && !now.some((piece) => piece.segmentId)) return now.length ? [] : now;
  if (!read.resync) return now;

  const savedById = new Map(read.saved?.filter((turn) => turn.id).map((turn) => [turn.id!, turn]));
  const usedTools = new Map<string, number>();
  const usedSlots = new Set<string>();

  const result = now.flatMap((piece, index) => {
    if (piece.segmentId && read.saved) {
      const turn = savedById.get(piece.segmentId);
      if (!turn) return [piece];

      if ("step" in piece) {
        const key = toolScopeKey(piece.segmentId, piece.step.name, piece.step.target);
        const count = (turn.tools ?? []).filter(
          (tool) => (tool.name ?? "") === piece.step.name && (tool.target ?? null) === piece.step.target,
        ).length;
        const used = Math.max(usedTools.get(key) ?? 0, piece.savedBefore ?? 0);
        if (used >= count) {
          const floor = Math.max(piece.savedBefore ?? 0, count);
          return [floor > 0 ? { ...piece, savedBefore: floor } : piece];
        }
        usedTools.set(key, used + 1);
        return [];
      }

      const isReasoning = "reasoning" in piece;
      const liveText = isReasoning ? piece.reasoning.text : piece.text;
      const candidates = savedTextCandidates(turn, piece.segmentId, isReasoning);
      const preferredKey = piece.savedAt ? `${piece.segmentId}:${piece.savedAt.field}:${piece.savedAt.index}` : null;
      const ordered = preferredKey
        ? [
            ...candidates.filter((c) => c.slotKey === preferredKey),
            ...candidates.filter((c) => c.slotKey !== preferredKey),
          ]
        : candidates;
      const available = ordered.filter((c) => !usedSlots.has(c.slotKey));

      const covered = available.find((c) => c.text.startsWith(liveText));
      if (covered) {
        usedSlots.add(covered.slotKey);
        return [];
      }

      const prefix = available
        .filter((c) => c.text.length > 0 && liveText.startsWith(c.text))
        .sort((a, b) => b.text.length - a.text.length)[0];
      if (!prefix) return [piece];

      usedSlots.add(prefix.slotKey);
      return [
        {
          ...piece,
          consumed: Math.max(piece.consumed ?? 0, prefix.text.length),
          savedAt: { field: prefix.field, index: prefix.index },
        },
      ];
    }

    // Historial antiguo sin identidades: conserva el contrato de prefijo capturado al leer.
    if (!read.running) return [];
    if (now.length < before.length) return [piece];
    const left = legacyRemainder(piece, before[index]);
    return left ? [left] : [];
  });

  if (read.running && read.saved) {
    const nextClaimed = new Map<string, number>(claimedToolsOf.get(now) ?? []);
    for (const [key, used] of usedTools) {
      nextClaimed.set(key, Math.max(nextClaimed.get(key) ?? 0, used));
    }
    for (const turn of read.saved) {
      if (!turn.id || !turn.tools?.length) continue;
      const counts = new Map<string, number>();
      for (const tool of turn.tools) {
        const key = toolScopeKey(turn.id, tool.name ?? "", tool.target ?? null);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      for (const [key, count] of counts) {
        nextClaimed.set(key, Math.max(nextClaimed.get(key) ?? 0, count));
      }
    }
    if (nextClaimed.size > 0) claimedToolsOf.set(result, nextClaimed);
  }
  return result;
}

/**
 * Superpone los fragmentos vivos parcialmente guardados (`savedAt` + `consumed`) directamente
 * sobre sus turnos del tramo activo para evitar crear filas duplicadas al releer en medio del streaming.
 */
export function overlaySavedActivity(
  turns: readonly Turn[],
  live: readonly LivePiece[],
): { turns: readonly Turn[]; live: readonly LivePiece[] } {
  let next = turns;
  const remaining: LivePiece[] = [];
  for (const piece of live) {
    const at = piece.segmentId ? next.findIndex((turn) => turn.id === piece.segmentId) : -1;
    const position = piece.savedAt;
    if (at < 0 || !position || !piece.consumed) {
      remaining.push(piece);
      continue;
    }
    const turn = next[at];
    let updated: Turn | undefined;
    if ("reasoning" in piece && position.field === "reasoning" && turn.reasoning?.[position.index]) {
      updated = {
        ...turn,
        reasoning: turn.reasoning.map((block, i) => (i === position.index ? { ...block, text: piece.reasoning.text } : block)),
      };
    } else if ("text" in piece && position.field === "piece" && turn.pieces?.[position.index] && "text" in turn.pieces[position.index]) {
      updated = {
        ...turn,
        pieces: turn.pieces.map((p, i) => (i === position.index ? { text: piece.text } : p)),
      };
    } else if ("text" in piece && position.field === "text") {
      updated = { ...turn, text: piece.text };
    }
    if (!updated) {
      remaining.push(piece);
      continue;
    }
    next = next.map((t, i) => (i === at ? updated! : t));
  }
  return next === turns ? { turns, live } : { turns: next, live: remaining };
}

/** El razonamiento se mantiene separado del texto público y entre los pasos que lo rodean. */
export function linesOfLive(live: readonly LivePiece[]): LiveLine[] {
  const out: LiveLine[] = [];
  let steps: Step[] = [];
  const lastText = live.findLastIndex((piece) => "text" in piece);
  const flush = (i: number) => {
    if (steps.length) out.push({ key: `live:steps${i}`, kind: "steps", rows: groupSteps(steps) });
    steps = [];
  };
  live.forEach((piece, i) => {
    if ("step" in piece) return void steps.push(piece.step);
    flush(i);
    if ("reasoning" in piece) {
      const text = piece.reasoning.text.slice(piece.consumed ?? 0);
      if (text.trim()) {
        out.push({
          key: piece.reasoning.key,
          kind: "reasoning",
          text,
          durationMs: null,
          live: true,
          ...(piece.segmentId ? { segmentId: piece.segmentId } : {}),
        });
      }
      return;
    }
    const text = piece.text.slice(piece.consumed ?? 0);
    if (!text.trim()) return;
    const key = piece.segmentId ? `${piece.segmentId}:message:${piece.messageId ?? i}` : `live:p${i}`;
    const writing = i === lastText && i === live.length - 1;
    out.push(
      writing || piece.answered
        ? { key: writing ? "live" : key, kind: "message", role: "agent", text, images: [], attachments: [] }
        : { key, kind: "progress", text: text.trim() },
    );
  });
  flush(live.length);
  return out;
}
