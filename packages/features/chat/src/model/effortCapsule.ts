export type EffortLevelOption = { value: string; label: string | null };

export type EffortSlotKeyCandidate = { star: boolean; key: string | null };

export type EffortSlotSpec = {
  /** `info` gris, `warn` ámbar. La estrella marca el nivel recomendado del modelo. */
  kind: "info" | "warn";
  fit: EffortSlotKeyCandidate[];
  /** Claves del tooltip, en orden: «Recomendado…» (si toca) y el contexto del nivel. */
  tipKeys: string[];
};

/** El mensaje de cada nivel es fijo por nivel: nunca se repite entre dos puntos. */
export type EffortTier = "fastest" | "fast" | "balanced" | "more" | "high" | "max";

/** Parte del tramo que hay que recorrer para cambiar de punto (70 % evita saltos en la mitad). */
export const EFFORT_DRAG_THRESHOLD = 0.7;
/** El círculo sigue al dedo al 30 % mientras se arrastra dentro del tramo. */
export const EFFORT_LEAN_FACTOR = 0.3;
/** Estirón elástico máximo en los extremos (px). */
export const EFFORT_END_MAX_LEAN = 6;

export function effortStepPct(index: number, count: number): number {
  const max = count - 1;
  if (max <= 0) return 100;
  return 24 + (index / max) * 76;
}

export function effortDotRows(index: number, count: number): 1 | 2 | 3 {
  const max = count - 1;
  if (max <= 0 || index === 0) return 1;
  if (index >= max || index / max >= 0.65) return 3;
  return 2;
}

export function effortNearestIndex(px: number, xs: readonly number[]): number {
  return xs.reduce((best, x, k) => (Math.abs(x - px) < Math.abs(xs[best] - px) ? k : best), 0);
}

/** Avanza o regresa solo al recorrer `threshold` del tramo entre puntos consecutivos. */
export function effortIndexAfterDrag(
  current: number,
  px: number,
  xs: readonly number[],
  threshold = EFFORT_DRAG_THRESHOLD,
): number {
  let i = current;
  for (;;) {
    if (i < xs.length - 1 && px - xs[i] >= threshold * (xs[i + 1] - xs[i])) {
      i++;
      continue;
    }
    if (i > 0 && xs[i] - px >= threshold * (xs[i] - xs[i - 1])) {
      i--;
      continue;
    }
    break;
  }
  return i;
}

export function effortLeanPx(index: number, px: number, xs: readonly number[]): number {
  const d = px - xs[index];
  const hasNeighbor = d > 0 ? index < xs.length - 1 : index > 0;
  return hasNeighbor
    ? d * EFFORT_LEAN_FACTOR
    : Math.sign(d) * EFFORT_END_MAX_LEAN * (1 - Math.exp(-Math.abs(d) / 30));
}

export function effortTier(levels: readonly EffortLevelOption[], index: number): EffortTier | null {
  const cur = levels[index];
  if (!cur) return null;
  const v = cur.value.toLowerCase();
  const has = (x: string) => levels.some((o) => o.value.toLowerCase() === x);
  if (v === "minimal") return "fastest";
  if (v === "low") return has("minimal") ? "fast" : "fastest";
  if (v === "medium") return "balanced";
  if (v === "high") return "more";
  if (v === "xhigh") return "high";
  if (v === "max") return "max";
  // Valores que no conocemos: por posición, el último es el máximo y el primero el más rápido.
  if (index === levels.length - 1 && levels.length > 1) return "max";
  if (index === 0) return "fastest";
  return null;
}

export function effortSlotSpec(
  levels: readonly EffortLevelOption[],
  index: number,
  recIndex: number,
  isCredits: boolean,
): EffortSlotSpec | null {
  const tier = effortTier(levels, index);
  const recommended = recIndex >= 0 && index === recIndex;
  if (!tier) {
    return recommended
      ? { kind: "info", fit: [{ star: true, key: "chat.effort.recommended" }, { star: true, key: null }], tipKeys: ["chat.effort.recommended_tip"] }
      : null;
  }
  const warn = tier === "more" || tier === "high" || tier === "max";
  const tipKey = warn ? `chat.effort.level_tip.${isCredits ? "credits" : "plan"}_${tier}` : `chat.effort.level_tip.${tier}`;
  return {
    kind: warn ? "warn" : "info",
    fit: [
      { star: recommended, key: `chat.effort.level_text.${tier}` },
      ...(recommended ? [{ star: true, key: null }] : []),
    ],
    tipKeys: recommended ? ["chat.effort.recommended_tip", tipKey] : [tipKey],
  };
}
