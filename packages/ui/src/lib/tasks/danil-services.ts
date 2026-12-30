import { isDanilFreeRouterModel } from "./agents.ts";

/** Niveles canónicos del catálogo de inferencia de Danil Credits (`GET /v1/credits/inference/v1/models`). */
/** Orden de presentación de menor a mayor capacidad; el predeterminado sigue siendo `DANIL_CREDITS_MODEL`. */
export const DANIL_CREDITS_TIERS = [
  "danil-credits/danil/ligero",
  "danil-credits/danil/equilibrado",
  "danil-credits/danil/avanzado",
] as const;

export type DanilCreditsTierId = (typeof DANIL_CREDITS_TIERS)[number];

const DANIL_CREDITS_TIER_LABELS: Record<"es" | "en", Record<DanilCreditsTierId, string>> = {
  es: {
    "danil-credits/danil/ligero": "Ligero",
    "danil-credits/danil/equilibrado": "Equilibrado",
    "danil-credits/danil/avanzado": "Avanzado",
  },
  en: {
    "danil-credits/danil/ligero": "Light",
    "danil-credits/danil/equilibrado": "Balanced",
    "danil-credits/danil/avanzado": "Advanced",
  },
};

/** Superficies del motor que sirven Danil Credits (`opencode` histórica y `claude`). */
export const DANIL_CREDITS_SURFACE = "danil-credits";
export const DANIL_CREDITS_CLAUDE_SURFACE = "danil-credits-claude";

export function isDanilCreditsSurface(surfaceId: string | null | undefined): boolean {
  return surfaceId === DANIL_CREDITS_SURFACE || surfaceId === DANIL_CREDITS_CLAUDE_SURFACE;
}

/** Modelo predeterminado de Danil Credits; el motor solo anuncia los niveles vigentes del servicio. */
export const DANIL_CREDITS_MODEL: DanilCreditsTierId = "danil-credits/danil/equilibrado";

export function normalizeDanilCreditsModelId(modelId: string | null | undefined): DanilCreditsTierId | null {
  if (typeof modelId !== "string") return null;
  const trimmed = modelId.trim();
  if ((DANIL_CREDITS_TIERS as readonly string[]).includes(trimmed)) return trimmed as DanilCreditsTierId;
  const prefixed = `danil-credits/${trimmed}`;
  if ((DANIL_CREDITS_TIERS as readonly string[]).includes(prefixed)) return prefixed as DanilCreditsTierId;
  return null;
}

export function isDanilCreditsModel(modelId: string | null | undefined): modelId is DanilCreditsTierId {
  return typeof modelId === "string" && (DANIL_CREDITS_TIERS as readonly string[]).includes(modelId);
}

/** Rótulo del nivel de Danil Credits para mostrarlo en el selector incluso antes de cargar el catálogo. */
export function danilCreditsTierLabel(modelId: string | null | undefined, lang: "es" | "en" = "es"): string | null {
  const normalized = normalizeDanilCreditsModelId(modelId);
  return normalized ? DANIL_CREDITS_TIER_LABELS[lang][normalized] : null;
}

/** Niveles que el servidor puede sugerir en `affordable_model` (lista cerrada; la app nunca deduce niveles). */
export const DANIL_CREDITS_AFFORDABLE_MODELS = [
  "danil/ligero",
  "danil/equilibrado",
] as const;

export type DanilCreditsAffordableModel = (typeof DANIL_CREDITS_AFFORDABLE_MODELS)[number];

export function isDanilCreditsAffordableModel(
  modelId: unknown,
): modelId is DanilCreditsAffordableModel {
  return (
    typeof modelId === "string" &&
    (DANIL_CREDITS_AFFORDABLE_MODELS as readonly string[]).includes(modelId.trim())
  );
}

/** Valida `affordable_model` contra la lista cerrada del contrato y devuelve su id de catálogo, o `null`. */
export function parseAffordableDanilCreditsModel(
  modelId: string | null | undefined,
): DanilCreditsTierId | null {
  if (typeof modelId !== "string") return null;
  const trimmed = modelId.trim();
  if (!(DANIL_CREDITS_AFFORDABLE_MODELS as readonly string[]).includes(trimmed)) return null;
  return `danil-credits/${trimmed}` as DanilCreditsTierId;
}

/** `true` solo si `currentModel` es un nivel de Danil Credits estrictamente más capaz que `suggestedModel`. */
export function isDanilCreditsTierMoreCapable(
  currentModel: string | null | undefined,
  suggestedModel: string | null | undefined,
): boolean {
  const current = normalizeDanilCreditsModelId(currentModel);
  const suggested = normalizeDanilCreditsModelId(suggestedModel);
  if (!current || !suggested) return false;
  return DANIL_CREDITS_TIERS.indexOf(current) > DANIL_CREDITS_TIERS.indexOf(suggested);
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

const AMOUNT_MICRO_RE = /^(0|[1-9][0-9]{0,17})$/;

/**
 * Formatea una cantidad exacta en micro-MXN (`1 crédito = 1_000_000 micro-MXN`) sin perder precisión
 * ni redondear un saldo positivo a `0`. Devuelve `null` si el valor no cumple el formato del contrato.
 */
export function formatCreditsFromMicro(micro: string | null | undefined): string | null {
  if (typeof micro !== "string") return null;
  const trimmed = micro.trim();
  if (!AMOUNT_MICRO_RE.test(trimmed)) return null;
  const value = BigInt(trimmed);
  if (value === 0n) return "0";
  if (value < 10_000n) return "<0.01";
  const centicredits = (value * 100n + 500_000n) / 1_000_000n;
  const whole = centicredits / 100n;
  const frac = centicredits % 100n;
  if (frac === 0n) return whole.toString();
  const fracStr = frac.toString().padStart(2, "0").replace(/0$/, "");
  return `${whole.toString()}.${fracStr}`;
}
