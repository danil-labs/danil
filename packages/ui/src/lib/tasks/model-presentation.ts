import { canonicalAgentId, isDanilFreeRouterModel, isFreeRouterAgent } from "./agents.ts";
import { isDanilCreditsModel, isDanilCreditsSurface } from "./danil-services.ts";

function isDanilVendor(provider: string | null | undefined): boolean {
  const normalized = provider?.trim().toLowerCase();
  if (!normalized) return false;
  return normalized === "danil credits" || isDanilCreditsSurface(normalized);
}

/**
 * La marca de quien sirvió el turno: un modelo de Danil —Free Router o
 * créditos— lleva la marca de Danil aunque lo corra otro motor. Sin modelo
 * propio, la del agente.
 */
export function providerMark(provider: string | null | undefined, model?: string | null): string | null {
  if (isFreeRouterAgent(provider) || isDanilVendor(provider) || isDanilCreditsModel(model) || model?.startsWith("danil-")) return "danil";
  return canonicalAgentId(provider, model) ?? null;
}

/** El rótulo viene del catálogo vivo del motor; sin catálogo, el id literal. */
export function modelPresentation(id: string, label?: string | null): { label: string; creator: string | null } {
  return { label: label || id, creator: null };
}

/** La aceptación no sustituye al catálogo vivo del router. */
export function routerAvailable(models: readonly { id: string; gratis?: boolean | null }[]): boolean {
  return models.some((model) => isDanilFreeRouterModel(model.id) && model.gratis === true);
}

export type RouterOfferState = "loading" | "update_engine" | "activate" | "unavailable" | "ready";

/** Qué dice la fila del Router en el selector: sin política es motor viejo; sin sí, se ofrece activar. */
export function routerOfferState(policy: { enabled: boolean; accepted: boolean } | null | undefined, routeAvailable: boolean | null): RouterOfferState {
  if (policy === undefined) return "loading";
  if (policy === null) return "update_engine";
  if (!policy.enabled) return "unavailable";
  if (!policy.accepted) return "activate";
  if (routeAvailable === null) return "loading";
  return routeAvailable ? "ready" : "unavailable";
}
