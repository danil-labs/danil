import { isDanilFreeRouterModel } from "./agents.ts";

/** Niveles canónicos del catálogo de inferencia de Danil Credits (`GET /v1/credits/inference/v1/models`). */
/** Orden de presentación de menor a mayor capacidad; el predeterminado sigue siendo `DANIL_CREDITS_MODEL`. */
export const DANIL_CREDITS_TIERS = [
  "danil-credits/danil/ligero",
  "danil-credits/danil/equilibrado",
  "danil-credits/danil/avanzado",
] as const;

export type DanilCreditsTierId = (typeof DANIL_CREDITS_TIERS)[number];

const DANIL_CREDITS_TIER_LABELS: Record<DanilCreditsTierId, string> = {
  "danil-credits/danil/ligero": "Ligero",
  "danil-credits/danil/equilibrado": "Equilibrado",
  "danil-credits/danil/avanzado": "Avanzado",
};

/** Superficies del motor que sirven Danil Credits (`opencode` histórica y `claude`). */
export const DANIL_CREDITS_SURFACE = "danil-credits";
export const DANIL_CREDITS_CLAUDE_SURFACE = "danil-credits-claude";

export function isDanilCreditsSurface(surfaceId: string | null | undefined): boolean {
  return surfaceId === DANIL_CREDITS_SURFACE || surfaceId === DANIL_CREDITS_CLAUDE_SURFACE;
}

/** Modelo predeterminado de Danil Credits; el motor solo anuncia los niveles vigentes del servicio. */
export const DANIL_CREDITS_MODEL: DanilCreditsTierId = "danil-credits/danil/equilibrado";

export function isDanilCreditsModel(modelId: string | null | undefined): modelId is DanilCreditsTierId {
  return typeof modelId === "string" && (DANIL_CREDITS_TIERS as readonly string[]).includes(modelId);
}

/** Rótulo del nivel de Danil Credits para mostrarlo en el selector incluso antes de cargar el catálogo. */
export function danilCreditsTierLabel(modelId: string | null | undefined): string | null {
  return isDanilCreditsModel(modelId) ? DANIL_CREDITS_TIER_LABELS[modelId] : null;
}

export type DanilService = "credits" | "router";

/**
 * Los servicios de Danil eligen el modelo por su cuenta: se presentan por servicio,
 * nunca por el nombre del modelo subyacente. Solo los niveles de Credits y la ruta
 * del Free Router; otros gratuitos siguen en la lista.
 */
export function danilServiceOf(modelId: string | null | undefined): DanilService | null {
  if (isDanilCreditsModel(modelId)) return "credits";
  if (isDanilFreeRouterModel(modelId)) return "router";
  return null;
}

export type CreditsBalanceState = { kind: "loading" } | { kind: "unavailable" } | { kind: "amount"; count: number };

/**
 * Qué dice el saldo: `undefined` es que se está consultando; `null`, que no se sabe
 * (sin capacidad, sin cuenta o respuesta rara). Un saldo desconocido nunca es cero.
 */
export function creditsBalanceState(amount: number | null | undefined): CreditsBalanceState {
  if (amount === undefined) return { kind: "loading" };
  if (amount === null || !Number.isFinite(amount)) return { kind: "unavailable" };
  return { kind: "amount", count: amount };
}

/** Formato compacto del saldo (máximo 2 decimales sin ceros sobrantes; nunca redondea un saldo positivo a 0). */
export function formatCreditsCount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (value > 0 && value < 0.01) return "<0.01";
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0$/, "");
}

/** Saldo entero para espacios compactos (trunca decimales para no prometer créditos de más). */
export function formatCreditsInteger(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  return String(Math.floor(value));
}
