/**
 * El conjunto de la cookie (`GET /v1/identity/sessions`), igual que la web.
 * Sin React Native: se prueba en Node.
 */
import { startingContext } from "../../../../packages/session/src/starting-context.ts";

/** `sub`: la cuenta de la cookie a la que pertenece. */
export type EdgeContext = { id: string; org: string; personal: boolean; sub?: string; role?: string };

/** La última organización elegida en esta pestaña y la cuenta que la eligió: dos cuentas pueden compartir organización. */
export type ChosenOrg = { org: string; sub: string };

export const chosenOrgText = (chosen: ChosenOrg): string => JSON.stringify([chosen.sub, chosen.org]);

export function chosenOrgOf(text: string | null): ChosenOrg | null {
  try {
    const [sub, org] = JSON.parse(text ?? "[]") as unknown[];
    return typeof sub === "string" && typeof org === "string" ? { sub, org } : null;
  } catch {
    return null;
  }
}

/**
 * Tras elegir, la página se relee entera. No si la única organización se elige sola y ya se había elegido: identity no la
 * dejó puesta y recargar otra vez no lo cambia.
 */
export const reloadsAfterChoosing = (chosen: ChosenOrg, before: ChosenOrg | null, organizations: number): boolean =>
  organizations !== 1 || before?.org !== chosen.org || before.sub !== chosen.sub;

export type EdgeSessionSet = {
  defaultContext: string | null;
  contexts: EdgeContext[];
  /** El `sub` de cada cuenta de la cookie. */
  people: string[];
};

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : null;

/** Una cookie sin ninguna sesión viva: solo se sale de ahí entrando otra vez. */
export const NO_SESSIONS: EdgeSessionSet = { defaultContext: null, contexts: [], people: [] };

/**
 * Lo que dice una respuesta 200 del conjunto, o `null` si no se entiende. `items: []` sí se entiende: el conjunto sigue,
 * pero identity cerró todas sus sesiones (WorkOS rechazó la renovación o se cerraron). Es «sin sesión», no una caída.
 */
export function readSessionSet(body: unknown): EdgeSessionSet | null {
  const items = record(body)?.items;
  if (Array.isArray(items) && !items.length) return NO_SESSIONS;
  const set = sessionSetOf(body);
  return set.people.length ? set : null;
}

/** Ignora familias y contextos incompletos. Un `default_context` que no está en el conjunto no se usa. */
export function sessionSetOf(body: unknown): EdgeSessionSet {
  const raw = record(body);
  const contexts: EdgeContext[] = [];
  const people: string[] = [];
  for (const item of Array.isArray(raw?.items) ? raw.items : []) {
    const family = record(item);
    if (typeof family?.sub === "string" && family.sub) people.push(family.sub);
    for (const entry of Array.isArray(family?.contexts) ? family.contexts : []) {
      const context = record(entry);
      const id = typeof context?.context_id === "string" ? context.context_id : "";
      const org = typeof context?.org === "string" ? context.org : "";
      if (!id || !org) continue;
      contexts.push({ id, org, personal: context?.personal === true, ...(typeof context?.role === "string" && context.role ? { role: context.role } : {}), ...(typeof family?.sub === "string" && family.sub ? { sub: family.sub } : {}) });
    }
  }
  const named = typeof raw?.default_context === "string" ? raw.default_context : null;
  return { defaultContext: named && contexts.some((context) => context.id === named) ? named : null, contexts, people };
}

/**
 * Qué contexto llevan las llamadas: el de la organización activa y, sin ella, el que elegiría la web (`startingContext`).
 * `remembered`: la última elegida en esta pestaña, con su cuenta.
 */
export function contextFor(set: EdgeSessionSet, activeOrg: string | null, remembered: ChosenOrg | null = null): string | null {
  if (activeOrg) {
    const match = set.contexts.find((context) => context.org === activeOrg);
    if (match) return match.id;
  }
  return startingContext(set.contexts, {
    server: set.contexts.find((context) => context.id === set.defaultContext),
    remembered: set.contexts.find((context) => context.org === remembered?.org && context.sub === remembered.sub),
  })?.id ?? null;
}

/**
 * El contexto de las llamadas de `person` ya dentro. Con el de omisión cerrado (`entered`), el que identity aceptó al
 * entrar: el conjunto también lista los vencidos. Nunca el de otra cuenta de la cookie. `set` nulo: no se pudo leer.
 */
export function callContext(set: EdgeSessionSet | null, at: { person: string; activeOrg: string | null; entered: EdgeContext | null }): string | null {
  const { entered, activeOrg } = at;
  if (entered && (!activeOrg || activeOrg === entered.org) && (!set || set.contexts.some((context) => context.id === entered.id))) return entered.id;
  return set && contextFor({ ...set, contexts: set.contexts.filter((context) => !context.sub || context.sub === at.person) }, activeOrg);
}
