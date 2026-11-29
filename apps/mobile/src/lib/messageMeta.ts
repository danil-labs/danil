/**
 * Metadatos y estado optimista de los mensajes del chat móvil (sin React Native:
 * se prueba en Node). Mantiene paridad con `MessageDecorations.tsx` y
 * `nombreDeModelo` del cliente web.
 */
import type { Turn } from "@terminus/protocol";
import { danilServiceOf } from "@terminus/tasks";
import { modelLabel, selectedModelMark } from "./model-presentation.ts";

export type ProviderMetaLabels = {
  credits: string;
  router: string;
  free: string;
};

export type MessageProviderMeta = {
  mark: string | null;
  modelText: string | null;
  vendorLabel: string | null;
};

export type OptimisticSend = {
  id: string;
  prompt: string;
  startedAt: number;
  baselineCount: number;
  lastTurnId: string | null;
  acked: boolean;
};

/** «29 nov, 12:17»; incluye el año solo cuando no coincide con el actual. */
export function formatTurnTimestamp(
  at: number | undefined | null,
  locale: string,
  now: Date = new Date(),
): string | null {
  if (typeof at !== "number" || !Number.isFinite(at) || at <= 0) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const sameYear = date.getFullYear() === now.getFullYear();
  try {
    return new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
      ...(sameYear ? {} : { year: "numeric" }),
    }).format(date);
  } catch {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
}

/**
 * Formatea el modelo que contestó el turno con paridad respecto a `nombreDeModelo`
 * de web: los servicios de Danil se nombran por servicio; los ids de Claude
 * (`claude-opus-4-6-20260101`) se presentan como «Claude Opus 4.6».
 */
export function formatReplyModel(id: string, labels: { credits: string; router: string }): string {
  const clean = id.split("[")[0]?.trim() ?? "";
  if (!clean) return "";
  if (danilServiceOf(clean)) return modelLabel(clean, labels);
  const claude = /^claude-([a-z]+)((?:-\d{1,2})*)(?:-\d{8})?$/.exec(clean);
  if (claude) {
    const [, family, version] = claude;
    const name = `Claude ${family[0].toUpperCase()}${family.slice(1)}`;
    return version ? `${name} ${version.slice(1).replaceAll("-", ".")}` : name;
  }
  return modelLabel(clean, labels);
}

/**
 * Resuelve la marca del proveedor y el rótulo del modelo para el pie de un
 * mensaje de agente, sin inventar el modelo actual cuando el turno no lo trajo.
 */
export function messageProviderMeta(input: {
  authorProvider?: string | null;
  sessionProvider?: string | null;
  vendor?: string | null;
  model?: string | null;
  labels: ProviderMetaLabels;
}): MessageProviderMeta {
  const executor = input.authorProvider ?? input.sessionProvider ?? null;
  const mark = selectedModelMark(executor, input.model) ?? null;
  const modelText = input.model ? formatReplyModel(input.model, input.labels) || null : null;
  const vendorLabel = mark === "danil" ? input.labels.free : input.vendor ?? executor ?? null;
  return { mark, modelText, vendorLabel };
}

/**
 * Evita duplicar el globo optimista de la persona en cuanto la lectura real del
 * motor ya trae el turno guardado (incluyendo ventanas paginadas de tamaño fijo).
 */
export function shouldShowOptimisticUser(pending: OptimisticSend | null, turns: readonly Turn[]): boolean {
  if (!pending) return false;
  const trimmed = pending.prompt.trim();
  if (!trimmed) return false;
  if (pending.lastTurnId) {
    const anchorIndex = turns.findIndex((turn) => turn.id === pending.lastTurnId);
    if (anchorIndex >= 0) {
      const after = turns.slice(anchorIndex + 1);
      if (after.some((turn) => turn.role === "user" && (turn.text ?? "").trim() === trimmed)) return false;
      return true;
    }
    // Si el ancla ya salió de la ventana porque llegaron turnos nuevos, comprobamos el tramo final.
    if (turns.length > 0 && turns.some((turn) => turn.role === "user" && (turn.text ?? "").trim() === trimmed)) {
      return false;
    }
    return true;
  }
  const after = turns.slice(pending.baselineCount);
  if (after.some((turn) => turn.role === "user" && (turn.text ?? "").trim() === trimmed)) return false;
  return true;
}
