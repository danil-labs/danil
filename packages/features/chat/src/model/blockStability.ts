import type { Paso } from "../../../../ui/src/lib/steps.ts";
import type { ActivityChunk, PresentedActivityBlock } from "./activityBlocks.ts";
import type { ObservedTurnActivity } from "./activityObservation.ts";
import type { Msg, Razonamiento } from "./messageTypes.ts";

export function sameShallowArray<T>(a: readonly T[], b: readonly T[]): boolean {
  return a === b || (a.length === b.length && a.every((item, index) => item === b[index]));
}

function sameMcpApp(a: Paso["mcpApp"], b: Paso["mcpApp"]): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.server === b.server && a.tool === b.tool && a.arguments === b.arguments && a.result === b.result;
}

function sameStep(a: Paso | undefined, b: Paso | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.clase === b.clase &&
    a.nombre === b.nombre &&
    a.objetivo === b.objetivo &&
    a.summary === b.summary &&
    a.corriendo === b.corriendo &&
    a.ok === b.ok &&
    a.permitido === b.permitido &&
    a.decidio === b.decidio &&
    a.detalle === b.detalle &&
    sameMcpApp(a.mcpApp, b.mcpApp)
  );
}

function sameReasoning(a: readonly Razonamiento[] | undefined, b: readonly Razonamiento[] | undefined): boolean {
  if (a === b) return true;
  const left = a ?? [];
  const right = b ?? [];
  return (
    left.length === right.length &&
    left.every((item, i) => {
      const other = right[i]!;
      return item === other || (
        item.text === other.text &&
        item.summary === other.summary &&
        item.durationMs === other.durationMs &&
        item.truncated === other.truncated
      );
    })
  );
}

function sameMsg(a: Msg, b: Msg): boolean {
  if (a === b) return true;
  return (
    a.role === b.role &&
    a.text === b.text &&
    a.meta === b.meta &&
    a.turno === b.turno &&
    a.clave === b.clave &&
    a.duration_ms === b.duration_ms &&
    a.at === b.at &&
    a.agent === b.agent &&
    a.author === b.author &&
    a.reported_model === b.reported_model &&
    a.model_vendor === b.model_vendor &&
    a.preguntas === b.preguntas &&
    a.questionRequestId === b.questionRequestId &&
    a.images === b.images &&
    a.historyRefs === b.historyRefs &&
    a.artefactos === b.artefactos &&
    a.shell === b.shell &&
    a.respuestas === b.respuestas &&
    a.attachments === b.attachments &&
    a.task_mentions === b.task_mentions &&
    a.recipients === b.recipients &&
    a.code === b.code &&
    a.fromTask === b.fromTask &&
    a.permission === b.permission &&
    a.contexto === b.contexto &&
    a.fallo === b.fallo &&
    a.quota === b.quota &&
    a.woke_by === b.woke_by &&
    a.encargado === b.encargado &&
    a.channel === b.channel &&
    a.inyectado === b.inyectado &&
    a.relevo === b.relevo &&
    sameStep(a.paso, b.paso) &&
    sameReasoning(a.razonamiento, b.razonamiento)
  );
}

function sameActivity(a: ObservedTurnActivity<Msg> | undefined, b: ObservedTurnActivity<Msg> | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.key !== b.key ||
    a.anchor !== b.anchor ||
    a.anchorIndex !== b.anchorIndex ||
    a.active !== b.active ||
    a.outcome !== b.outcome ||
    Boolean(a.startConfirmed) !== Boolean(b.startConfirmed) ||
    a.startedAt !== b.startedAt ||
    a.durationMs !== b.durationMs ||
    a.observation?.kind !== b.observation?.kind
  ) {
    return false;
  }
  if (a.observation?.message !== b.observation?.message) {
    if (!a.observation || !b.observation || !sameMsg(a.observation.message, b.observation.message)) return false;
  }
  return a.messages.length === b.messages.length && a.messages.every((msg, idx) => sameMsg(msg, b.messages[idx]!));
}

function samePasos(a: readonly Paso[], b: readonly Paso[]): boolean {
  return a === b || (a.length === b.length && a.every((step, idx) => sameStep(step, b[idx])));
}

function sameAvance(a: readonly ActivityChunk<Msg>[] | undefined, b: readonly ActivityChunk<Msg>[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((chunk, idx) => {
    const other = b[idx]!;
    return sameMsg(chunk.msg, other.msg) && chunk.outside === other.outside && samePasos(chunk.pasos, other.pasos);
  });
}

export function sameBlock(a: PresentedActivityBlock<Msg>, b: PresentedActivityBlock<Msg>): boolean {
  if (a === b) return true;
  if (
    a.tipo !== b.tipo ||
    a.i !== b.i ||
    Boolean(a.observedActivity) !== Boolean(b.observedActivity) ||
    Boolean(a.hasCodeChanges) !== Boolean(b.hasCodeChanges) ||
    Boolean(a.responseOnly) !== Boolean(b.responseOnly) ||
    Boolean(a.failedBeforeError) !== Boolean(b.failedBeforeError) ||
    !sameActivity(a.activity, b.activity)
  ) {
    return false;
  }
  if (a.tipo === "msg" && b.tipo === "msg") return sameMsg(a.msg, b.msg);
  if (a.tipo === "pasos" && b.tipo === "pasos") return samePasos(a.pasos, b.pasos) && sameAvance(a.avance, b.avance);
  if (a.tipo === "trabajo" && b.tipo === "trabajo") {
    return sameMsg(a.msg, b.msg) && samePasos(a.pasos, b.pasos) && sameAvance(a.avance, b.avance);
  }
  return false;
}

export function reuseUnchangedBlocks<B>(previous: readonly B[] | undefined, next: B[], equal: (a: B, b: B) => boolean): B[] {
  if (!previous || previous.length === 0) return next;
  let allSame = next.length === previous.length;
  for (let i = 0; i < next.length; i++) {
    const prev = i < previous.length ? previous[i] : undefined;
    if (prev !== undefined && equal(prev, next[i]!)) {
      next[i] = prev;
    } else {
      allSame = false;
    }
  }
  return allSame ? (previous as B[]) : next;
}
