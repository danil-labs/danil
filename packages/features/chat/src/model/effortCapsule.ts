export type EffortLevelOption = { value: string; label: string | null };

export type EffortSlotKeyCandidate = { star: boolean; key: string | null };

export type EffortSlotSpec = {
  kind: "rec" | "warn";
  fit: EffortSlotKeyCandidate[];
  tipKey: string;
};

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

export function effortSlotSpec(
  levels: readonly EffortLevelOption[],
  index: number,
  recIndex: number,
  isCredits: boolean,
): EffortSlotSpec | null {
  const cur = levels[index];
  if (!cur) return null;
  const prefix = isCredits ? "credits" : "plan";

  if (recIndex >= 0) {
    if (index === recIndex) {
      return {
        kind: "rec",
        fit: [
          { star: true, key: "chat.effort.recommended" },
          { star: true, key: null },
        ],
        tipKey: "chat.effort.recommended_tip",
      };
    }
    if (index < recIndex) return null;
    const d = index - recIndex;
    const tier: "more" | "high" | "max" = index === levels.length - 1 ? "max" : d === 1 ? "more" : "high";
    return {
      kind: "warn",
      fit: [
        { star: false, key: `chat.effort.usage.${prefix}_${tier}` },
        { star: false, key: `chat.effort.usage.${tier}` },
      ],
      tipKey: `chat.effort.tip.${prefix}_${tier}`,
    };
  }

  // Respaldo si el modelo no declara `default_effort`.
  const v = cur.value.toLowerCase();
  const tier: "high" | "max" | null =
    v === "max" || v === "xhigh" || (levels.length >= 4 && index === levels.length - 1)
      ? "max"
      : v === "high"
        ? "high"
        : null;
  if (!tier) return null;
  return {
    kind: "warn",
    fit: [
      { star: false, key: `chat.effort.usage.${prefix}_${tier}` },
      { star: false, key: `chat.effort.usage.${tier}` },
    ],
    tipKey: `chat.effort.tip.${prefix}_${tier}`,
  };
}
