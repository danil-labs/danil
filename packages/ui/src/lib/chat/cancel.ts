import type { StepKind } from "./steps.ts";

/**
 * Por qué no terminó una herramienta, según el motor (`docs/API.md` de `danil-engine`). Que la persona la rechace o
 * que un mensaje la corte no es un fallo de la herramienta, y decir «rechazada» de lo que cortó el motor le atribuye
 * a la persona una decisión que no tomó.
 */
export type ToolCancel = {
  /** Falta mientras el turno sigue: el motor la fija al cerrarlo. */
  cause: string | null;
  phase: string | null;
};

/** Los campos opcionales de `sessions::Tool` y de `tool_done`; un motor anterior no los manda. */
export type ToolCancelFields = { cancel_cause?: string | null; cancel_phase?: string | null };

export function toolCancel(from: ToolCancelFields): ToolCancel | undefined {
  const cause = from.cancel_cause ?? null;
  const phase = from.cancel_phase ?? null;
  return cause || phase ? { cause, phase } : undefined;
}

/** De dos observaciones del mismo paso, la que ya trae la causa. */
export const knownCancel = (one: ToolCancel | undefined, other: ToolCancel | undefined) =>
  [one, other].find((cancel) => cancel?.cause) ?? one ?? other;

/** La clave de lo que se lee en la fila. Una causa que este cliente no conoce no se le atribuye a nadie. */
export function cancelKey({ cause, phase }: ToolCancel) {
  switch (cause) {
    case null:
      return "chat.timeline.cancel.pending";
    case "rechazada_por_persona":
      return "chat.timeline.cancel.rejected";
    case "bloqueada_por_politica":
      return "chat.timeline.cancel.blocked";
    case "interrumpida_por_persona":
    case "cortada_por_mensaje":
    case "cortada_por_motor":
      return phase === "nunca_corrio" ? "chat.timeline.cancel.interrupted_before" : "chat.timeline.cancel.interrupted";
    default:
      return "chat.timeline.cancel.unknown";
  }
}

/** El verbo de una cancelada, en infinitivo: en pasado afirmaría lo que quizá no ocurrió. */
export function attemptKey(kind: StepKind, name: string) {
  if (kind !== "edit") return `common.steps.attempt.${kind}` as const;
  return name === "Write" ? "common.steps.attempt.write" : name === "file_change" ? "common.steps.attempt.change" : "common.steps.attempt.edit";
}
