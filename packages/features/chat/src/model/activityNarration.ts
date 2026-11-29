import { narrateCommand as commandNarration, narrateStep as stepNarration, type NarrationStep } from "../../../../ui/src/lib/chat/activityNarration.ts";
import { t } from "../../../../ui/src/lib/i18n.ts";
import type { Paso } from "../../../../ui/src/lib/steps-model.ts";
export { reasoningHeadline, withEllipsis } from "../../../../ui/src/lib/chat/activityNarration.ts";

export function narrationStep(paso: Paso): NarrationStep {
  return { kind: paso.clase === "ejecutar" ? "run" : paso.clase === "web" ? "web" : "other", target: paso.objetivo ?? null, summary: paso.summary };
}

export function narrateCommand(command: string, live: boolean): string | null {
  return commandNarration(command, live, t);
}

export function narrateStep(paso: Paso, options: { live: boolean }): string | null {
  return stepNarration(narrationStep(paso), options, t);
}
