import { knownCancel } from "../../../../ui/src/lib/chat/cancel.ts";
import type { ObservedTurnActivity as TurnActivity } from "./activityObservation.ts";
import type { Paso } from "../../../../ui/src/lib/steps.ts";
import type { Razonamiento } from "./messageTypes.ts";

export type LiveMessage = {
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

const stepSemanticKey = (step: Paso) =>
  `${step.clase}\u0000${step.nombre}\u0000${step.objetivo ?? ""}`;

export function stepMessage<M extends LiveMessage>(step: Paso): M {
  return { role: "system", text: step.nombre, meta: "usó", paso: step } as M;
}

export function reasoningMessage<M extends LiveMessage>(blocks: readonly Razonamiento[]): M {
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

export function mergeMessageBatches<M extends LiveMessage>(batches: readonly (readonly M[])[]): M[] {
  let merged: M[] = [];
  for (const batch of batches) {
    if (!batch.length) continue;
    merged = deduplicateActivityMessages(merged, batch);
  }
  return merged;
}

export function mergeObservedActivities<M extends LiveMessage>(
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

export const isStepMessage = (message: LiveMessage) =>
  Boolean(message.paso || message.permission || (message.role === "system" && message.meta === "usó"));

/** What an agent said mid-turn, as a thinking block for the activity fold. */
export function narrationMessage<M extends LiveMessage>(text: string | undefined): M | null {
  const said = text?.trim();
  return said ? ({ role: "agent", text: "", razonamiento: [{ text: said }] } as M) : null;
}

/** Questions, images, history references and deliverables are never narration: they stay visible. */
export function hasNonTextAnswer<M extends LiveMessage>(message: M): boolean {
  return Boolean(message.preguntas?.length || message.images?.length || message.historyRefs?.length || message.artefactos?.length);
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
export function narrateBatches<M extends LiveMessage>(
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
