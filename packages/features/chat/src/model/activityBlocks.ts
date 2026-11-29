import type { ObservedTurnActivity as TurnActivity } from "./activityObservation.ts";
import type { Paso } from "../../../../ui/src/lib/steps.ts";
import type { Razonamiento } from "./messageTypes.ts";

type LiveMessage = {
  role?: string;
  text?: string;
  meta?: string;
  clave?: string;
  nativeMessageId?: string;
  turno?: string;
  duration_ms?: number;
  preguntas?: unknown[];
  images?: unknown[];
  historyRefs?: unknown[];
  artefactos?: unknown[];
  code?: unknown[];
  razonamiento?: Razonamiento[];
  paso?: Paso;
  permission?: unknown;
  respuestas?: unknown[];
  shell?: unknown;
  inyectado?: unknown;
};
export type ActivityChunk<M> = { pasos: Paso[]; msg: M; outside?: true };
export type ActivityBlock<M> =
  | { tipo: "msg"; msg: M; i: number }
  | { tipo: "pasos"; pasos: Paso[]; i: number; avance?: ActivityChunk<M>[] }
  | { tipo: "trabajo"; pasos: Paso[]; msg: M; i: number; avance?: ActivityChunk<M>[] };

/** Stream message IDs identify live progress; completed or unknown history stays separate. */
export function coalesceLiveActivity<M extends LiveMessage>(blocks: ActivityBlock<M>[], active: boolean): ActivityBlock<M>[] {
  if (!active) return blocks;
  const last = blocks.at(-1);
  const live = (message: M) => Boolean(message.nativeMessageId && (!message.turno || Boolean(message.preguntas?.length)) && message.duration_ms === undefined);
  if (!last || last.tipo === "msg" || (last.tipo === "trabajo" && !live(last.msg))) return blocks;
  let first = blocks.length - 1;
  const progress: ActivityChunk<M>[] = [];
  for (let previous = blocks[first - 1]; previous?.tipo === "trabajo" && live(previous.msg); previous = blocks[first - 1]) {
    progress.unshift(...(previous.avance ?? []), { pasos: previous.pasos, msg: previous.msg, outside: true });
    first--;
  }
  if (first === blocks.length - 1) return blocks;
  return [...blocks.slice(0, first), { ...last, i: blocks[first].i, avance: [...progress, ...(last.avance ?? [])] }];
}

/** Only visible answers are searchable; historical explicit progress stays in its fold. */
export function visibleActivityMessages<M>(block: ActivityBlock<M>): M[] {
  return [...(block.tipo === "msg" ? [] : block.avance?.filter(chunk => chunk.outside).map(chunk => chunk.msg) ?? []), ...(block.tipo === "pasos" ? [] : [block.msg])];
}

export type PresentedActivityBlock<M> = ActivityBlock<M> & {
  activity?: TurnActivity<M>;
  /** True when `activity` originates from live semantic turn observation (`props.activities`). */
  observedActivity?: boolean;
  /** True when any agent turn in this span carried code changes («Ver cambios»). */
  hasCodeChanges?: boolean;
  responseOnly?: boolean;
  failedBeforeError?: boolean;
};
/** Interleave a semantic activity anchor; response objects and their order never change. */
export function placeActivities<M>(blocks: PresentedActivityBlock<M>[], activities: readonly TurnActivity<M>[]): PresentedActivityBlock<M>[] {
  const pending = [...activities].sort((a, b) => a.anchorIndex - b.anchorIndex);
  const result: PresentedActivityBlock<M>[] = [];
  let next = 0;
  for (const block of blocks) {
    while (next < pending.length && pending[next].anchorIndex <= block.i) {
      const activity = pending[next++]; result.push({ tipo: "pasos", pasos: [], i: activity.anchorIndex, activity, observedActivity: true });
    }
    result.push(block);
  }
  for (; next < pending.length; next++) { const activity = pending[next]; result.push({ tipo: "pasos", pasos: [], i: activity.anchorIndex, activity, observedActivity: true }); }
  return result;
}

/** A manual shell card is its own output, even when it also carries a step. */
export function isActivityOnlyMessage(message: { shell?: unknown; paso?: unknown; permission?: unknown; role?: string; meta?: string }): boolean {
  return !message.shell && Boolean(message.paso || message.permission || (message.role === "system" && message.meta === "usó"));
}

function hasVisibleAnswer<M extends LiveMessage>(message: M): boolean {
  return Boolean(
    message.text?.trim()
    || message.preguntas?.length
    || message.images?.length
    || message.historyRefs?.length
    || message.artefactos?.length,
  );
}

function isUserOrGapBoundary<M extends LiveMessage>(block: PresentedActivityBlock<M>): boolean {
  if (block.activity || block.tipo !== "msg") return false;
  const m = block.msg;
  if (m.meta === "history_gap") return true;
  return m.role === "user" && !m.permission && !m.respuestas?.length && !m.shell && !m.inyectado;
}

function isSettledPersistedAnswer<M extends LiveMessage>(block: PresentedActivityBlock<M>): boolean {
  return (
    block.tipo === "trabajo"
    && !block.activity
    && Boolean(block.msg.turno)
    && block.msg.duration_ms !== undefined
    && hasVisibleAnswer(block.msg)
  );
}

const stepSemanticKey = (step: Paso) =>
  `${step.clase}\u0000${step.nombre}\u0000${step.objetivo ?? ""}`;

function stepMessage<M extends LiveMessage>(step: Paso): M {
  return { role: "system", text: step.nombre, meta: "usó", paso: step } as M;
}

function reasoningMessage<M extends LiveMessage>(blocks: readonly Razonamiento[]): M {
  return { role: "agent", text: "", razonamiento: [...blocks] } as M;
}

function deduplicateActivityMessages<M extends LiveMessage>(
  base: readonly M[],
  incoming: readonly M[],
): M[] {
  if (!incoming.length) return [...base];
  const existingIds = new Set<string>();
  const existingSemanticCounts = new Map<string, number>();
  const existingReasoning = new Set<string>();
  for (const m of base) {
    if (m.paso) {
      if (m.paso.id) existingIds.add(m.paso.id);
      const key = stepSemanticKey(m.paso);
      existingSemanticCounts.set(key, (existingSemanticCounts.get(key) ?? 0) + 1);
    }
    for (const r of m.razonamiento ?? []) {
      const key = r.text.trim();
      if (key) existingReasoning.add(key);
    }
  }
  const seenSemanticCounts = new Map<string, number>();
  const added: M[] = [];
  for (const m of incoming) {
    if (m.paso) {
      if (m.paso.id && existingIds.has(m.paso.id)) continue;
      const key = stepSemanticKey(m.paso);
      const seen = (seenSemanticCounts.get(key) ?? 0) + 1;
      seenSemanticCounts.set(key, seen);
      if (seen <= (existingSemanticCounts.get(key) ?? 0)) continue;
      if (m.paso.id) existingIds.add(m.paso.id);
      added.push(m);
      continue;
    }
    if (m.razonamiento?.length) {
      const freshReasoning = m.razonamiento.filter((r) => {
        const key = r.text.trim();
        if (!key || existingReasoning.has(key)) return false;
        existingReasoning.add(key);
        return true;
      });
      if (freshReasoning.length) {
        added.push(freshReasoning.length === m.razonamiento.length ? m : { ...m, razonamiento: freshReasoning });
      }
      continue;
    }
    added.push(m);
  }
  return added.length ? [...base, ...added] : [...base];
}

function mergeObservedActivities<M extends LiveMessage>(
  records: readonly TurnActivity<M>[],
  extraMessages: readonly M[],
  extraDurationMs: number | null,
  failedBeforeError: boolean,
): TurnActivity<M> {
  const activeRecord = [...records].reverse().find((r) => r.active);
  const primary = activeRecord ?? records[0];
  let messages: M[] = [...records[0].messages];
  for (let idx = 1; idx < records.length; idx++) {
    messages = deduplicateActivityMessages(messages, records[idx].messages);
  }
  if (extraMessages.length) {
    messages = deduplicateActivityMessages(messages, extraMessages);
  }
  const active = records.some((r) => r.active);
  const startConfirmed = records.some((r) => r.startConfirmed);
  const startedAt = primary.startedAt ?? records.find((r) => r.startedAt != null)?.startedAt ?? null;
  const durationMs = [...records].reverse().find((r) => r.durationMs != null)?.durationMs ?? extraDurationMs;
  const outcome = active
    ? "running"
    : records.some((r) => r.outcome === "failed") || failedBeforeError
      ? "failed"
      : records.some((r) => r.outcome === "interrupted")
        ? "interrupted"
        : primary.outcome ?? "done";
  const observation = primary.observation ?? [...records].reverse().find((r) => r.observation != null)?.observation ?? null;
  if (
    records.length === 1
    && messages.length === primary.messages.length
    && durationMs === primary.durationMs
    && outcome === primary.outcome
  ) {
    return primary;
  }
  return {
    ...primary,
    active,
    startConfirmed,
    startedAt,
    durationMs,
    outcome,
    observation,
    messages,
  };
}

function collectChunkWork<M extends LiveMessage>(
  chunks: readonly ActivityChunk<M>[] | undefined,
  extraMessages: M[],
  outsideChunks: ActivityChunk<M>[],
): void {
  if (!chunks?.length) return;
  for (const chunk of chunks) {
    for (const step of chunk.pasos) extraMessages.push(stepMessage<M>(step));
    if (chunk.msg.razonamiento?.length) extraMessages.push(reasoningMessage<M>(chunk.msg.razonamiento));
    if (chunk.outside && hasVisibleAnswer(chunk.msg)) {
      outsideChunks.push({ pasos: [], msg: chunk.msg, outside: true });
    }
  }
}

function historicalActivityKey<M extends LiveMessage>(span: readonly PresentedActivityBlock<M>[], fallbackIndex: number): string {
  for (const block of span) {
    if (block.tipo === "trabajo") {
      if (block.msg.clave) return `historical:${block.msg.clave}`;
      if (block.msg.turno) return `historical:${block.msg.turno}`;
    }
    if (block.tipo === "msg") {
      if (block.msg.clave) return `historical:${block.msg.clave}`;
      if (block.msg.turno) return `historical:${block.msg.turno}`;
    }
  }
  return `historical:${span[0]?.i ?? fallbackIndex}`;
}

/**
 * Guarantees a SINGLE unified `TurnActivity` block per assistant turn span — for BOTH live
 * observed turns and historical persisted turns — eliminating every legacy dual-dropdown path:
 * 1. Multiple `TurnActivity` records in the same turn span merge into ONE single activity header.
 * 2. All unowned `pasos` and `trabajo` work/reasoning/duration (whether before OR after an
 *    activity anchor) are absorbed into that single activity header.
 * 3. Historical turns with tools, reasoning, or `duration_ms` synthesize ONE unified `TurnActivity`
 *    block; no legacy `pasos` block without `activity` and no `trabajo` block with `responseOnly !== true`
 *    ever survives consolidation.
 */
export function consolidateTurnActivities<M extends LiveMessage>(
  blocks: readonly PresentedActivityBlock<M>[],
  options?: { liveTail?: boolean },
): PresentedActivityBlock<M>[] {
  // Partition into assistant turn spans separated by user prompts, history gaps, or settled persisted answers.
  const segments: Array<{ kind: "boundary"; block: PresentedActivityBlock<M> } | { kind: "span"; blocks: PresentedActivityBlock<M>[] }> = [];
  let currentSpan: PresentedActivityBlock<M>[] = [];
  const flushSpan = () => {
    if (currentSpan.length > 0) {
      segments.push({ kind: "span", blocks: currentSpan });
      currentSpan = [];
    }
  };
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (isUserOrGapBoundary(block)) {
      flushSpan();
      segments.push({ kind: "boundary", block });
      continue;
    }
    currentSpan.push(block);
    if (isSettledPersistedAnswer(block)) {
      flushSpan();
    }
  }
  flushSpan();

  const lastSpanSegmentIndex = segments.reduce((last, seg, idx) => (seg.kind === "span" ? idx : last), -1);
  const result: PresentedActivityBlock<M>[] = [];

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const segment = segments[segIdx];
    if (segment.kind === "boundary") {
      result.push(segment.block);
      continue;
    }
    const span = segment.blocks;
    const observedRecords: TurnActivity<M>[] = [];
    const extraMessages: M[] = [];
    let extraDurationMs: number | null = null;
    let failedBeforeError = false;
    let hasCodeChanges = false;
    let anchorI: number | null = null;
    let insertAt: number | null = null;
    let spanHasAgentOrWork = false;
    const keptRows: PresentedActivityBlock<M>[] = [];

    const markAnchor = (i: number) => {
      if (anchorI === null) anchorI = i;
      if (insertAt === null) insertAt = keptRows.length;
    };

    for (const block of span) {
      if (block.activity) {
        spanHasAgentOrWork = true;
        markAnchor(block.i);
        observedRecords.push(block.activity);
        if (block.hasCodeChanges) hasCodeChanges = true;
        if (block.failedBeforeError) failedBeforeError = true;
        continue;
      }
      if (block.tipo === "pasos") {
        spanHasAgentOrWork = true;
        markAnchor(block.i);
        if (block.failedBeforeError) failedBeforeError = true;
        const outsideChunks: ActivityChunk<M>[] = [];
        collectChunkWork(block.avance, extraMessages, outsideChunks);
        for (const step of block.pasos) extraMessages.push(stepMessage<M>(step));
        if (outsideChunks.length > 0) {
          const lastChunk = outsideChunks[outsideChunks.length - 1];
          const earlier = outsideChunks.slice(0, -1);
          keptRows.push({
            tipo: "trabajo",
            pasos: [],
            msg: lastChunk.msg,
            i: block.i,
            ...(earlier.length ? { avance: earlier } : null),
            responseOnly: true,
          });
        }
        continue;
      }
      if (block.tipo === "trabajo") {
        spanHasAgentOrWork = true;
        markAnchor(block.i);
        if (block.msg.code?.length) hasCodeChanges = true;
        const outsideChunks: ActivityChunk<M>[] = [];
        collectChunkWork(block.avance, extraMessages, outsideChunks);
        for (const step of block.pasos) extraMessages.push(stepMessage<M>(step));
        if (block.msg.razonamiento?.length) extraMessages.push(reasoningMessage<M>(block.msg.razonamiento));
        if (block.msg.duration_ms !== undefined) extraDurationMs = block.msg.duration_ms;
        if (hasVisibleAnswer(block.msg)) {
          keptRows.push({
            tipo: "trabajo",
            pasos: [],
            msg: block.msg,
            i: block.i,
            ...(outsideChunks.length ? { avance: outsideChunks } : null),
            responseOnly: true,
          });
        } else if (outsideChunks.length > 0) {
          const lastChunk = outsideChunks[outsideChunks.length - 1];
          const earlier = outsideChunks.slice(0, -1);
          keptRows.push({
            tipo: "trabajo",
            pasos: [],
            msg: lastChunk.msg,
            i: block.i,
            ...(earlier.length ? { avance: earlier } : null),
            responseOnly: true,
          });
        }
        continue;
      }
      keptRows.push(block);
    }

    let unifiedBlock: PresentedActivityBlock<M> | null = null;
    if (observedRecords.length > 0) {
      const merged = mergeObservedActivities(observedRecords, extraMessages, extraDurationMs, failedBeforeError);
      unifiedBlock = {
        tipo: "pasos",
        pasos: [],
        i: anchorI ?? merged.anchorIndex,
        activity: merged,
        observedActivity: true,
        ...(hasCodeChanges ? { hasCodeChanges: true } : null),
      };
    } else {
      const isLiveTail = Boolean(options?.liveTail && segIdx === lastSpanSegmentIndex && spanHasAgentOrWork);
      const needsActivity = extraMessages.length > 0 || extraDurationMs !== null || failedBeforeError || isLiveTail;
      if (needsActivity) {
        const key = historicalActivityKey(span, anchorI ?? 0);
        const dedupedMessages = deduplicateActivityMessages<M>([], extraMessages);
        unifiedBlock = {
          tipo: "pasos",
          pasos: [],
          i: anchorI ?? span[0].i,
          activity: {
            key,
            anchor: null,
            anchorIndex: anchorI ?? span[0].i,
            active: isLiveTail,
            outcome: isLiveTail ? "running" : failedBeforeError ? "failed" : "done",
            startConfirmed: false,
            startedAt: null,
            durationMs: extraDurationMs,
            messages: dedupedMessages,
            observation: null,
          },
          observedActivity: false,
          ...(hasCodeChanges ? { hasCodeChanges: true } : null),
        };
      }
    }

    if (unifiedBlock) {
      const at = insertAt ?? 0;
      keptRows.splice(at, 0, unifiedBlock);
    }
    result.push(...keptRows);
  }
  return result;
}
