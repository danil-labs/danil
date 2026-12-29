import { knownCancel } from "../../../../ui/src/lib/chat/cancel.ts";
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
  respondido?: boolean;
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
  if (m.meta === "history_gap" || m.meta === "provider_handover") return true;
  return m.role === "user" && !m.permission && !m.respuestas?.length && !m.shell;
}

function isSettledPersistedAnswer<M extends LiveMessage>(block: PresentedActivityBlock<M>): boolean {
  return (
    block.tipo === "trabajo"
    && !block.activity
    && Boolean(block.msg.turno)
    && (block.msg.duration_ms !== undefined || (Boolean(block.msg.preguntas?.length) && !block.msg.nativeMessageId))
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

export function mergeMcpApp(
  existing: Paso["mcpApp"],
  incoming: Paso["mcpApp"],
): Paso["mcpApp"] {
  if (!existing) return incoming;
  if (!incoming) return existing;
  return {
    server: incoming.server || existing.server,
    tool: incoming.tool || existing.tool,
    arguments: incoming.arguments ?? existing.arguments,
    result: incoming.result ?? existing.result,
  };
}

function reconcileStep(existing: Paso, incoming: Paso): Paso {
  // Completion (`corriendo: false`), known outcome (`ok !== null`), `detalle` and `mcpApp`
  // payloads are monotonic: an incomplete observation must never revert a settled step.
  const settled = !existing.corriendo || !incoming.corriendo;
  const ok = incoming.ok !== null ? incoming.ok : existing.ok;
  const mcpApp = mergeMcpApp(existing.mcpApp, incoming.mcpApp);
  return {
    ...existing,
    ...incoming,
    id: incoming.id ?? existing.id,
    objetivo: incoming.objetivo ?? existing.objetivo,
    summary: incoming.summary ?? existing.summary,
    detalle: incoming.detalle ?? existing.detalle,
    ...(mcpApp ? { mcpApp } : null),
    corriendo: !settled,
    ok,
    // Lo que terminó bien no se canceló, aunque otra observación lo dijera.
    cancel: ok === true ? undefined : knownCancel(incoming.cancel, existing.cancel),
    permitido: incoming.permitido ?? existing.permitido,
    decidio: incoming.decidio ?? existing.decidio,
  };
}

/** El motor guarda el objetivo recortado por el medio con «…»; en vivo llega entero. */
function sameTarget(one: string, other: string): boolean {
  const [a, b] = [one.trim(), other.trim()];
  const fits = (cut: string, whole: string) => {
    const at = cut.indexOf("…");
    return at >= 0 && whole.length >= cut.length && whole.startsWith(cut.slice(0, at)) && whole.endsWith(cut.slice(at + 1));
  };
  return a === b || fits(a, b) || fits(b, a);
}

/** Codex numera desde cero en cada proceso: el mismo id con otro objetivo es otra llamada. */
const sameCall = (one: Paso, other: Paso) =>
  one.objetivo === null || other.objetivo === null ? one.clase === other.clase : sameTarget(one.objetivo, other.objetivo);

/** Un parche de Codex son varias filas en vivo (`id#0`, `id#1`) y una sola guardada (`id`), con todas las rutas. */
const patchOf = (id: string) => /^(.+)#\d+$/.exec(id)?.[1];
const inPatch = (patch: Paso, file: Paso) =>
  file.objetivo === null || patch.objetivo === null || patch.objetivo.includes("…") || patch.objetivo.split(", ").includes(file.objetivo);

/** El desenlace de una observación sobre un paso que conserva lo demás. */
const withOutcome = (step: Paso, from: Paso): Paso => {
  const ok = from.ok ?? step.ok;
  return { ...step, ok, corriendo: step.corriendo && from.corriendo, cancel: ok === true ? undefined : knownCancel(from.cancel, step.cancel) };
};

function deduplicateActivityMessages<M extends LiveMessage>(
  base: readonly M[],
  incoming: readonly M[],
): M[] {
  if (!incoming.length) return [...base];
  const result: M[] = [...base];
  const existingIdIndex = new Map<string, number>();
  const patchFiles = new Map<string, number[]>();
  const existingSemanticIndices = new Map<string, number[]>();
  const existingUnidentifiedIndices = new Map<string, number[]>();
  const existingReasoning = new Set<string>();
  const pushIndex = (map: Map<string, number[]>, key: string, idx: number) => {
    const list = map.get(key);
    if (list) list.push(idx);
    else map.set(key, [idx]);
  };
  const register = (id: string, idx: number) => {
    existingIdIndex.set(id, idx);
    const patch = patchOf(id);
    if (patch !== undefined) pushIndex(patchFiles, patch, idx);
  };
  for (let idx = 0; idx < result.length; idx++) {
    const m = result[idx];
    if (m.paso) {
      const key = stepSemanticKey(m.paso);
      pushIndex(existingSemanticIndices, key, idx);
      if (m.paso.id) register(m.paso.id, idx);
      else pushIndex(existingUnidentifiedIndices, key, idx);
    }
    for (const r of m.razonamiento ?? []) {
      const key = r.text.trim();
      if (key) existingReasoning.add(key);
    }
  }
  const seenUnidentifiedCounts = new Map<string, number>();
  let changed = false;
  for (const m of incoming) {
    if (m.paso) {
      const key = stepSemanticKey(m.paso);
      if (m.paso.id) {
        const sameIdIdx = existingIdIndex.get(m.paso.id);
        if (sameIdIdx !== undefined && sameCall(result[sameIdIdx].paso!, m.paso)) {
          const prevStep = result[sameIdIdx].paso!;
          result[sameIdIdx] = { ...result[sameIdIdx], paso: reconcileStep(prevStep, m.paso) };
          changed = true;
          continue;
        }
        const patch = patchOf(m.paso.id);
        const patchIdx = patch === undefined ? undefined : existingIdIndex.get(patch);
        const files = (patchFiles.get(m.paso.id) ?? []).filter((idx) => inPatch(m.paso!, result[idx].paso!));
        const covered = patchIdx !== undefined && inPatch(result[patchIdx].paso!, m.paso) ? [patchIdx] : files;
        if (covered.length) {
          for (const idx of covered) result[idx] = { ...result[idx], paso: withOutcome(result[idx].paso!, m.paso) };
          changed = true;
          continue;
        }
        // Explicit distinct tool IDs stay separate, while an earlier unidentified historical copy
        // reconciles 1:1 in place without losing settled outcome or persisted metadata.
        const matchIdx = existingUnidentifiedIndices.get(key)?.shift();
        if (matchIdx !== undefined) {
          const prevStep = result[matchIdx].paso!;
          result[matchIdx] = { ...result[matchIdx], paso: reconcileStep(prevStep, m.paso) };
          register(m.paso.id, matchIdx);
          changed = true;
          continue;
        }
        const nextIdx = result.length;
        result.push(m);
        register(m.paso.id, nextIdx);
        changed = true;
        continue;
      }
      const seen = (seenUnidentifiedCounts.get(key) ?? 0) + 1;
      seenUnidentifiedCounts.set(key, seen);
      const matches = existingSemanticIndices.get(key);
      if (matches && seen <= matches.length) {
        const matchIdx = matches[seen - 1];
        const prevStep = result[matchIdx].paso!;
        result[matchIdx] = { ...result[matchIdx], paso: reconcileStep(prevStep, m.paso) };
        changed = true;
        continue;
      }
      result.push(m);
      changed = true;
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
        result.push(freshReasoning.length === m.razonamiento.length ? m : { ...m, razonamiento: freshReasoning });
        changed = true;
      }
      continue;
    }
    result.push(m);
    changed = true;
  }
  return changed ? result : [...base];
}

function mergeMessageBatches<M extends LiveMessage>(batches: readonly (readonly M[])[]): M[] {
  let merged: M[] = [];
  for (const batch of batches) {
    if (!batch.length) continue;
    merged = deduplicateActivityMessages(merged, batch);
  }
  return merged;
}

function mergeObservedActivities<M extends LiveMessage>(
  records: readonly TurnActivity<M>[],
  chronologicalBatches: readonly (readonly M[])[],
  extraDurationMs: number | null,
  failedBeforeError: boolean,
): TurnActivity<M> {
  const activeRecord = [...records].reverse().find((r) => r.active);
  const primary = activeRecord ?? records[0];
  const nonEmptyBatches = chronologicalBatches.filter((batch) => batch.length > 0);
  const messages =
    records.length === 1 && nonEmptyBatches.length === 1 && nonEmptyBatches[0] === primary.messages
      ? primary.messages
      : mergeMessageBatches(nonEmptyBatches);
  const active = records.some((r) => r.active);
  const startConfirmed = records.some((r) => r.startConfirmed);
  const startedAt = primary.startedAt ?? records.find((r) => r.startedAt != null)?.startedAt ?? null;
  const durationMs = extraDurationMs ?? [...records].reverse().find((r) => r.durationMs != null)?.durationMs ?? null;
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
    && messages === primary.messages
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

type AnswerRow<M> = Extract<PresentedActivityBlock<M>, { tipo: "trabajo" }>;
type AnswerCandidate<M> = { msg: M; row: AnswerRow<M>; narration: M | null; stepsBefore: number };

const isStepMessage = (message: LiveMessage) =>
  Boolean(message.paso || message.permission || (message.role === "system" && message.meta === "usó"));

/** What an agent said mid-turn, as a thinking block for the activity fold. */
function narrationMessage<M extends LiveMessage>(text: string | undefined): M | null {
  const said = text?.trim();
  return said ? ({ role: "agent", text: "", razonamiento: [{ text: said }] } as M) : null;
}

/** Questions, images, history references and deliverables are never narration: they stay visible. */
function hasNonTextAnswer<M extends LiveMessage>(message: M): boolean {
  return Boolean(message.preguntas?.length || message.images?.length || message.historyRefs?.length || message.artefactos?.length);
}

/**
 * The turn's answer is its last visible agent text. While the turn runs, a text that work
 * already followed is narration too: the answer has not been written yet. Texts the engine
 * reported as answered (`respondido`) stay visible besides this one.
 */
function pickAnswer<M extends LiveMessage>(
  candidates: readonly AnswerCandidate<M>[],
  observedRecords: readonly TurnActivity<M>[],
  stepsSeen: number,
  live: boolean,
): AnswerCandidate<M> | null {
  const last = candidates.at(-1);
  if (!last || !live) return last ?? null;
  if (stepsSeen > last.stepsBefore) return null;
  for (const record of observedRecords) {
    const at = record.messages.indexOf(last.msg);
    if (at >= 0 && record.messages.slice(at + 1).some(isStepMessage)) return null;
  }
  return last;
}

function isSameAnswer<M extends LiveMessage>(message: M, answer: M | null): boolean {
  if (!answer) return false;
  if (message === answer) return true;
  if (message.role !== "agent" || answer.role !== "agent") return false;
  if (message.clave && answer.clave && message.clave === answer.clave) return true;
  const a = message.text?.trim(), b = answer.text?.trim();
  return Boolean(a && b && a === b);
}

/**
 * Agent texts inside the activity batches (observed records carry them raw) become thinking
 * blocks, except the answer, which keeps its row outside the fold.
 */
function narrateBatches<M extends LiveMessage>(
  batches: readonly (readonly M[])[],
  answer: M | null,
  dropped: ReadonlySet<M>,
): (readonly M[])[] {
  return batches.map((batch) => {
    let changed = false;
    const out: M[] = [];
    for (const message of batch) {
      if (dropped.has(message)) {
        changed = true;
        continue;
      }
      if (!message.respondido && !isSameAnswer(message, answer) && message.role === "agent" && message.text?.trim()) {
        changed = true;
        const narration = narrationMessage<M>(message.text)!;
        out.push({ ...message, text: "", razonamiento: [...(message.razonamiento ?? []), ...(narration.razonamiento ?? [])] });
        continue;
      }
      out.push(message);
    }
    return changed ? out : batch;
  });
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

  const result: PresentedActivityBlock<M>[] = [];

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const segment = segments[segIdx];
    if (segment.kind === "boundary") {
      result.push(segment.block);
      continue;
    }
    const span = segment.blocks;
    const observedRecords: TurnActivity<M>[] = [];
    const chronologicalBatches: (readonly M[])[] = [];
    let extraDurationMs: number | null = null;
    let failedBeforeError = false;
    let hasCodeChanges = false;
    let anchorI: number | null = null;
    let insertAt: number | null = null;
    let spanHasAgentOrWork = false;
    const keptRows: PresentedActivityBlock<M>[] = [];
    // Every visible agent text of the span is a candidate answer. Only the turn's last one stays
    // outside the fold; the earlier ones are narration («Veamos…», «Ahora lo conecto…») and go
    // into the activity as thinking, in the place where they were said.
    const candidates: AnswerCandidate<M>[] = [];
    let stepsSeen = 0;
    const addSteps = (pasos: readonly Paso[], batch: M[]) => {
      for (const step of pasos) batch.push(stepMessage<M>(step));
      stepsSeen += pasos.length;
    };
    const addCandidate = (msg: M, i: number, batch: M[]) => {
      const narration = narrationMessage<M>(msg.text);
      if (narration) batch.push(narration);
      const row: AnswerRow<M> = { tipo: "trabajo", pasos: [], msg, i, responseOnly: true };
      keptRows.push(row);
      candidates.push({ msg, row, narration, stepsBefore: stepsSeen });
    };
    const addChunks = (chunks: readonly ActivityChunk<M>[] | undefined, i: number, batch: M[]) => {
      for (const chunk of chunks ?? []) {
        addSteps(chunk.pasos, batch);
        if (chunk.msg.razonamiento?.length) batch.push(reasoningMessage<M>(chunk.msg.razonamiento));
        if (hasVisibleAnswer(chunk.msg)) addCandidate(chunk.msg, i, batch);
      }
    };

    const markAnchor = (i: number) => {
      if (anchorI === null) anchorI = i;
      if (insertAt === null) insertAt = keptRows.length;
    };

    for (const block of span) {
      if (block.activity) {
        spanHasAgentOrWork = true;
        markAnchor(block.i);
        observedRecords.push(block.activity);
        if (block.activity.messages.length) chronologicalBatches.push(block.activity.messages);
        if (block.hasCodeChanges) hasCodeChanges = true;
        if (block.failedBeforeError) failedBeforeError = true;
        continue;
      }
      if (block.tipo === "pasos") {
        spanHasAgentOrWork = true;
        markAnchor(block.i);
        if (block.failedBeforeError) failedBeforeError = true;
        const batch: M[] = [];
        addChunks(block.avance, block.i, batch);
        addSteps(block.pasos, batch);
        if (batch.length) chronologicalBatches.push(batch);
        continue;
      }
      if (block.tipo === "trabajo") {
        spanHasAgentOrWork = true;
        markAnchor(block.i);
        if (block.msg.code?.length) hasCodeChanges = true;
        const batch: M[] = [];
        addChunks(block.avance, block.i, batch);
        addSteps(block.pasos, batch);
        if (block.msg.razonamiento?.length) batch.push(reasoningMessage<M>(block.msg.razonamiento));
        if (block.msg.duration_ms !== undefined) extraDurationMs = block.msg.duration_ms;
        if (hasVisibleAnswer(block.msg)) addCandidate(block.msg, block.i, batch);
        if (batch.length) chronologicalBatches.push(batch);
        continue;
      }
      keptRows.push(block);
    }

    // Only a trailing open span (never one before a newer user boundary or already settled with duration_ms) can run live.
    const isTrailingSegment = segIdx === segments.length - 1;
    const isLiveTail = Boolean(options?.liveTail && isTrailingSegment && spanHasAgentOrWork && extraDurationMs === null);
    const spanLive = isLiveTail || observedRecords.some((record) => record.active);
    const answer = pickAnswer(candidates, observedRecords, stepsSeen, spanLive);
    const visible = candidates.filter((candidate) => candidate === answer || candidate.msg.respondido);
    const droppedNarrations = new Set<M>(visible.flatMap(({ narration }) => narration ? [narration] : []));
    const removedRows = new Set<PresentedActivityBlock<M>>();
    for (const candidate of candidates) {
      if (visible.includes(candidate)) continue;
      if (hasNonTextAnswer(candidate.msg)) candidate.row.msg = { ...candidate.msg, text: "" };
      else removedRows.add(candidate.row);
    }
    if (removedRows.size) {
      for (let k = keptRows.length - 1; k >= 0; k--) if (removedRows.has(keptRows[k])) keptRows.splice(k, 1);
    }
    const batches = narrateBatches(chronologicalBatches, answer?.msg ?? null, droppedNarrations);

    let unifiedBlock: PresentedActivityBlock<M> | null = null;
    if (observedRecords.length > 0) {
      const merged = mergeObservedActivities(observedRecords, batches, extraDurationMs, failedBeforeError);
      const hasInspectableWork = merged.messages.some((message) => isStepMessage(message) || Boolean(message.razonamiento?.length));
      if (merged.active || hasInspectableWork || hasCodeChanges) {
        unifiedBlock = {
          tipo: "pasos",
          pasos: [],
          i: anchorI ?? merged.anchorIndex,
          activity: merged,
          observedActivity: true,
          ...(hasCodeChanges ? { hasCodeChanges: true } : null),
        };
      }
    } else {
      const hasCollectedWork = batches.some((batch) => batch.length > 0);
      const needsActivity = hasCollectedWork || hasCodeChanges || failedBeforeError || isLiveTail;
      if (needsActivity) {
        const key = historicalActivityKey(span, anchorI ?? 0);
        const dedupedMessages = mergeMessageBatches(batches);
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
