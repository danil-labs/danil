/**
 * Adaptador puro de presentación de actividad para móvil sobre `@danil/chat`
 * y `@danil/design`. Sin React Native ni `expo-localization`: se prueba en Node
 * y garantiza la misma narración y prioridad de rótulos que la web de escritorio.
 */
import {
  type ActivityAction,
  type ActivityStep,
  type CommandSource,
  type ToolSource,
  type Translator,
  attemptKey,
  commandSource,
  commandSummary,
  currentActivityAction,
  fileName,
  isConcreteActivityLabel,
  narrateStep,
  presentActivity,
  readableToolName,
  reasoningHeadline,
  stepCounts,
  toolSource,
  withEllipsis,
} from "@danil/chat";
import { WORDS, type WordKey, word } from "@danil/design";
import type { ActivityObservation, Step, StepRow } from "./steps.ts";

export type ActivityLocale = "es" | "en";

export function activityTranslator(locale: ActivityLocale): Translator {
  return (key, vars) => (key in WORDS[locale] ? word(locale, key as WordKey, vars ?? {}) : key);
}

const toolOrigin = (step: Step | undefined): ToolSource | null => (step ? toolSource(step.name) : null);

/** Lo que lleva o tardó, como en la ventana: el mismo formato en vivo y al cerrar. */
export function formatDurationFor(ms: number, locale: ActivityLocale): string {
  const total = Math.floor(ms / 1000);
  if (total < 1) return word(locale, "common.duration.under_second");
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0
    ? word(locale, "common.duration.min_sec", { minutes, seconds })
    : word(locale, "common.duration.sec", { seconds });
}

/** El resumen de un tramo: cuántos actos de cada clase, en prosa. */
export function workSummaryFor(steps: readonly Step[], live: boolean, locale: ActivityLocale): string {
  const parts = stepCounts(steps).map(({ kind, count }) => {
    if (kind === "allowed") return word(locale, "common.steps.summary.allowed", { count });
    if (kind === "cancelled") return word(locale, "common.steps.summary.cancelled", { count });
    if (kind === "denied") return word(locale, "common.steps.summary.denied", { count });
    return live
      ? word(locale, `common.steps.summary_live.${kind}` as WordKey, { count })
      : word(locale, `common.steps.summary.${kind}` as WordKey, { count });
  });
  const text = parts.join(word(locale, "common.steps.summary.separator"));
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

function pastEdit(name: string, locale: ActivityLocale): string {
  if (name === "Write") return word(locale, "common.steps.write.one");
  return name === "file_change" ? word(locale, "common.steps.change.one") : word(locale, "common.steps.edit.one");
}

function runningEdit(name: string, locale: ActivityLocale): string {
  if (name === "Write") return word(locale, "common.steps.writing");
  return name === "file_change" ? word(locale, "common.steps.changing") : word(locale, "common.steps.editing");
}

/** En presente lo que sigue corriendo, como `enCurso` del escritorio. */
export function runningLabelFor(step: Step, locale: ActivityLocale): { verb: string; subject: string | null; origin?: ToolSource } {
  const target = step.target;
  switch (step.kind) {
    case "read":
      return { verb: word(locale, "common.steps.reading"), subject: target && fileName(target) };
    case "search":
      return { verb: word(locale, "common.steps.searching"), subject: target };
    case "edit":
      return { verb: runningEdit(step.name, locale), subject: target && fileName(target) };
    case "run":
      return { verb: word(locale, "common.steps.running"), subject: target && commandSummary(target) };
    case "web":
      return { verb: word(locale, "common.steps.web_searching"), subject: target };
    case "plan":
      return { verb: word(locale, "common.steps.planning"), subject: null };
    default: {
      const origin = toolOrigin(step);
      return origin
        ? { verb: word(locale, "common.steps.using", { tool: readableToolName(origin.tool) }), subject: target, origin }
        : { verb: word(locale, "common.steps.using", { tool: step.name }), subject: target };
    }
  }
}

export type RowLabel = {
  verb: string;
  subject: string | null;
  /** Frase humana del núcleo compartido (`narrateStep`), cuando existe para la fila individual. */
  narrated: string | null;
  origin?: ToolSource;
  command?: CommandSource;
};

/** Lo que se intentó, en infinitivo: «Editó pago.ts · rechazada» afirmaría un cambio que no se hizo. */
function attemptLabel(step: Step, locale: ActivityLocale): RowLabel {
  const target = step.target;
  const { subject, origin } = runningLabelFor(step, locale);
  const command = step.kind === "run" ? commandSource(target) : null;
  const key = attemptKey(step.kind === "permission" ? "other" : step.kind, step.name);
  const verb = word(locale, key, { tool: origin ? readableToolName(origin.tool) : step.name });
  return { verb, subject, narrated: null, ...(origin ? { origin } : {}), ...(command ? { command } : {}) };
}

/** La cabecera de una fila, con la misma narración humana que `Timeline.tsx` del escritorio. */
export function rowLabelFor(row: StepRow, locale: ActivityLocale, active = true): RowLabel {
  const n = row.steps.length;
  const first = row.steps[0];
  const target = first.target;
  const translate = activityTranslator(locale);
  const firstRunning = active && first.running;
  const narrated = n === 1 ? narrateStep(first, { live: firstRunning }, translate) : null;

  if (n === 1 && first.cancel && first.kind !== "permission") return attemptLabel(first, locale);
  if (n === 1 && firstRunning) return { ...runningLabelFor(first, locale), narrated };
  switch (row.kind) {
    case "permission": {
      const subject = target && commandSummary(target);
      const vars = { tool: first.name, who: first.by ?? "" };
      if (first.by) {
        return {
          verb: word(locale, first.allowed ? "common.steps.permission.allowed_by" : "common.steps.permission.denied_by", vars),
          subject,
          narrated: null,
        };
      }
      return {
        verb: word(locale, first.allowed ? "common.steps.permission.allowed" : "common.steps.permission.denied", vars),
        subject,
        narrated: null,
      };
    }
    case "read":
      return n === 1
        ? { verb: word(locale, "common.steps.read.one"), subject: target && fileName(target), narrated }
        : { verb: word(locale, "common.steps.read.many", { count: n }), subject: null, narrated: null };
    case "search":
      return n === 1
        ? { verb: word(locale, "common.steps.search.one"), subject: target, narrated }
        : { verb: word(locale, "common.steps.search.many", { count: n }), subject: null, narrated: null };
    case "edit": {
      const files = new Set(row.steps.map((s, i) => s.target ?? `#${i}`)).size;
      return n === 1
        ? { verb: pastEdit(first.name, locale), subject: target && fileName(target), narrated }
        : { verb: word(locale, "common.steps.edit.many", { count: files }), subject: null, narrated: null };
    }
    case "run": {
      const command = n === 1 ? commandSource(target) : null;
      return { verb: word(locale, "common.steps.run"), subject: target && commandSummary(target), narrated, ...(command ? { command } : {}) };
    }
    case "web":
      return n === 1
        ? { verb: word(locale, "common.steps.web.one"), subject: target, narrated }
        : { verb: word(locale, "common.steps.web.many", { count: n }), subject: null, narrated: null };
    case "plan":
      return { verb: n === 1 ? word(locale, "common.steps.plan.one") : word(locale, "common.steps.plan.many", { count: n }), subject: null, narrated };
    default: {
      const origin = n === 1 ? toolOrigin(first) : null;
      if (origin) {
        return { verb: word(locale, "common.steps.other.one", { tool: readableToolName(origin.tool) }), subject: target, narrated, origin };
      }
      return n === 1
        ? { verb: word(locale, "common.steps.other.one", { tool: first.name }), subject: target, narrated }
        : { verb: word(locale, "common.steps.other.many", { count: n }), subject: null, narrated: null };
    }
  }
}

function normalizeStep(step: Step, locale: ActivityLocale): ActivityStep {
  const label = runningLabelFor(step, locale);
  const verb = label.origin ? `${label.origin.label} · ${label.verb}` : label.verb;
  return {
    kind: step.kind,
    target: step.target,
    running: step.running,
    fallbackLabel: [verb, label.subject].filter(Boolean).join(" "),
  };
}

export function presentMobileActivity(
  data: {
    steps: readonly Step[];
    latest?: ActivityObservation;
    reasoning?: readonly { text: string }[];
    paused?: boolean;
    fallbackLabel?: string | null;
  },
  locale: ActivityLocale,
): { label: string; animate: boolean; isGenericThinking: boolean } {
  const translate = activityTranslator(locale);
  const normalizedSteps = data.steps.map((step) => normalizeStep(step, locale));
  const runningSteps = data.steps.filter((step) => step.running).length;
  const latest = data.latest;
  const rawAction: ActivityAction =
    latest?.kind === "step"
      ? { kind: "step", step: normalizeStep(latest.step, locale) }
      : latest?.kind === "thinking"
        ? {
            kind: "thinking",
            detail: latest.text ? (reasoningHeadline([{ text: latest.text }], { latest: true, allowSentence: true }) ?? undefined) : undefined,
          }
        : latest ?? { kind: "thinking" };
  const action = currentActivityAction(rawAction, normalizedSteps);
  const result = presentActivity(
    {
      active: true,
      paused: data.paused,
      action,
      reasoning: data.reasoning,
      runningSteps,
      fallbackLabel: data.fallbackLabel,
    },
    translate,
  );
  return {
    ...result,
    isGenericThinking: action?.kind === "thinking" && result.label === translate("chat.reasoning.thinking"),
  };
}

/** Retiene por ejecución el último rótulo concreto para evitar parpadeos hacia «Pensando…». */
export function nextConcreteCaption(
  previous: string | undefined,
  live: boolean,
  label: string,
  locale: ActivityLocale,
): string | undefined {
  if (!live) return undefined;
  return isConcreteActivityLabel(label, activityTranslator(locale)) ? label : previous;
}

/** Rótulo de una fila de razonamiento dentro del grupo, igual que `Reasoning.tsx` del escritorio. */
export function reasoningRowPresentation(
  text: string,
  live: boolean,
  durationMs: number | null,
  locale: ActivityLocale,
  labels: { row: string; rowDuration: (duration: string) => string; thinking: string },
): { label: string; durationBadge: string | null; isGenericThinking: boolean } {
  const headline = reasoningHeadline([{ text }], { latest: live, allowSentence: false });
  const duration = durationMs !== null && durationMs > 0 ? formatDurationFor(durationMs, locale) : null;
  if (headline) {
    return {
      label: live ? withEllipsis(headline) : headline,
      durationBadge: !live && duration ? duration : null,
      isGenericThinking: false,
    };
  }
  if (live) {
    return { label: labels.thinking, durationBadge: null, isGenericThinking: true };
  }
  return {
    label: duration ? labels.rowDuration(duration) : labels.row,
    durationBadge: null,
    isGenericThinking: false,
  };
}

/** Igualdad estructural rápida de filas para `React.memo`, sin `JSON.stringify`. */
export function sameStepRow(a: StepRow, b: StepRow): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind || a.steps.length !== b.steps.length) return false;
  for (let i = 0; i < a.steps.length; i++) {
    const x = a.steps[i];
    const y = b.steps[i];
    if (
      x !== y &&
      (x.id !== y.id ||
        x.kind !== y.kind ||
        x.name !== y.name ||
        x.target !== y.target ||
        x.ok !== y.ok ||
        x.cancel?.cause !== y.cancel?.cause ||
        x.cancel?.phase !== y.cancel?.phase ||
        x.running !== y.running ||
        x.allowed !== y.allowed ||
        x.by !== y.by)
    ) {
      return false;
    }
  }
  return true;
}
