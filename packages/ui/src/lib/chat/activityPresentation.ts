import { narrateStep, reasoningHeadline, withEllipsis, type NarrationStep, type ReasoningBlock, type Translator } from "./activityNarration.ts";

export type ActivityStep = NarrationStep & { running: boolean; fallbackLabel: string };
export type ActivityAction = { kind: "step"; step: ActivityStep } | { kind: "thinking"; detail?: string } | { kind: "responding" } | { kind: "delegated"; title: string };
export type TurnOutcome = "running" | "done" | "failed" | "interrupted";

export function currentActivityAction(latest: ActivityAction | null | undefined, steps: readonly ActivityStep[]): ActivityAction | null {
  if (latest?.kind !== "step" || latest.step.running) return latest ?? null;
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index];
    if (step?.running) return { kind: "step", step };
  }
  return { kind: "thinking" };
}

export function isConcreteActivityLabel(label: string | null | undefined, translate: Translator): boolean {
  return Boolean(
    label &&
    label !== translate("chat.reasoning.thinking") &&
    label !== translate("chat.activity.preparing") &&
    label !== translate("chat.activity.title"),
  );
}

export function presentActivity(input: {
  active: boolean;
  outcome?: TurnOutcome;
  stopping?: boolean;
  blocked?: boolean;
  paused?: boolean;
  duration?: string | null;
  action?: ActivityAction | null;
  reasoning?: readonly ReasoningBlock[];
  runningSteps?: number;
  label?: string;
  /** Última descripción concreta ya mostrada en este turno para no volver a «Hilando fino…». */
  fallbackLabel?: string | null;
}, translate: Translator): { label: string; animate: boolean } {
  // Parar no cambia el rótulo: el loader sigue hasta que suelta `stopping`.
  // «Deteniendo…» y «Trabajó» saltan el alto que el hilo venía sosteniendo.
  if (!input.active && !input.stopping) {
    if (input.outcome === "failed") return { label: translate("chat.activity.before_error"), animate: false };
    if (input.outcome === "interrupted") return { label: translate("chat.work.title"), animate: false };
    return { label: input.duration ? translate("chat.work.duration", { duration: input.duration }) : translate("chat.work.title"), animate: false };
  }
  const animate = !input.paused && (!input.blocked || Boolean(input.stopping));
  if (input.blocked && !input.stopping) return { label: translate("chat.activity.title"), animate: false };
  const action = input.action;
  if (!action) return { label: (input.stopping && input.fallbackLabel) || input.label || translate("chat.activity.preparing"), animate };
  const thinkingLabel = (detail?: string) => {
    const headline = detail ?? reasoningHeadline(input.reasoning, { latest: true, allowSentence: true });
    if (headline) return withEllipsis(headline);
    if (input.fallbackLabel) return input.fallbackLabel;
    return translate("chat.reasoning.thinking");
  };
  switch (action.kind) {
    case "step": {
      if (!action.step.running) return { label: thinkingLabel(), animate };
      const narrated = narrateStep(action.step, { live: true }, translate);
      const base = narrated ?? action.step.fallbackLabel;
      const extra = (input.runningSteps ?? 0) > 1 ? ` (+${input.runningSteps! - 1})` : "";
      return { label: `${base}${extra}`, animate };
    }
    case "thinking": return { label: thinkingLabel(action.detail), animate };
    case "responding": return { label: translate("chat.activity.responding"), animate };
    case "delegated": return { label: translate("chat.activity.delegated", { title: action.title }), animate };
  }
}
