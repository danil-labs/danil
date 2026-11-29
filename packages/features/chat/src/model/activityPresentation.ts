import { activityMessageKind, type ActivityObservationKind } from "./activityObservation.ts";
import { reasoningHeadline, narrationStep } from "./activityNarration.ts";
import { currentActivityAction as sharedAction, isConcreteActivityLabel as sharedConcrete, presentActivity as sharedPresentation, type ActivityAction as SharedAction, type ActivityStep } from "../../../../ui/src/lib/chat/activityPresentation.ts";
import { t } from "../../../../ui/src/lib/i18n.ts";
import { pasoDe, rotuloDeFila, type Paso } from "../../../../ui/src/lib/steps.ts";
import type { Msg, Razonamiento } from "./messageTypes.ts";
import type { TurnOutcome } from "./turnActivity.ts";
export type ActivityAction =
  | { kind: "step"; step: Paso }
  | { kind: "thinking"; detail?: string }
  | { kind: "responding" }
  | { kind: "delegated"; title: string };

function normalizeStep(step: Paso): ActivityStep {
  const row = rotuloDeFila({ clase: step.clase, pasos: [step] });
  return { ...narrationStep(step), running: step.corriendo, fallbackLabel: [row.verbo, row.sujeto].filter(Boolean).join(" ") };
}

function normalizeAction(action: ActivityAction | null | undefined): SharedAction | null | undefined {
  return action?.kind === "step" ? { kind: "step", step: normalizeStep(action.step) } : action;
}

export function currentActivityAction(latest: ActivityAction | null | undefined, steps: readonly Paso[]): ActivityAction | null {
  const pairs = steps.map(step => ({ original: step, normalized: normalizeStep(step) }));
  const latestStep = latest?.kind === "step" ? { original: latest.step, normalized: normalizeStep(latest.step) } : null;
  const result = sharedAction(latestStep ? { kind: "step", step: latestStep.normalized } : normalizeAction(latest), pairs.map(pair => pair.normalized));
  if (result?.kind !== "step") return result;
  const source = [...pairs, ...(latestStep ? [latestStep] : [])].find(pair => pair.normalized === result.step)!;
  return { kind: "step", step: source.original };
}

/** The projection supplies the actual last update, including edits to older native messages. */
export function observedActivityAction(message: Msg | null | undefined, observedKind?: ActivityObservationKind | null): ActivityAction | null {
  if (!message) return null;
  const kind = observedKind ?? activityMessageKind(message);
  switch (kind) {
    case "step": return { kind, step: message.paso ?? pasoDe(message.text) };
    case "delegated": return message.fromTask ? { kind, title: message.fromTask.title } : null;
    case "thinking": {
      const detail = reasoningHeadline(message.razonamiento, { latest: true, allowSentence: true });
      return detail ? { kind, detail } : { kind };
    }
    case "responding": return { kind };
    default: return null;
  }
}

export function isConcreteActivityLabel(label: string | null | undefined): boolean {
  return sharedConcrete(label, t);
}

export function presentActivity(input: {
  active: boolean;
  outcome?: TurnOutcome;
  stopping?: boolean;
  blocked?: boolean;
  paused?: boolean;
  duration?: string | null;
  action?: ActivityAction | null;
  reasoning?: readonly Razonamiento[];
  runningSteps?: number;
  label?: string;
  /** Última descripción concreta ya mostrada en este turno para no volver a «Hilando fino…». */
  fallbackLabel?: string | null;
}): { label: string; animate: boolean } {
  return sharedPresentation({ ...input, action: normalizeAction(input.action) }, t);
}
