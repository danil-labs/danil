/**
 * El conjunto de la cookie (`GET /v1/identity/sessions`), igual que la web.
 * Sin React Native: se prueba en Node.
 */
import { startingContext } from "../../../../packages/session/src/starting-context.ts";

export type EdgeContext = { id: string; org: string; personal: boolean };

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
      contexts.push({ id, org, personal: context?.personal === true });
    }
  }
  const named = typeof raw?.default_context === "string" ? raw.default_context : null;
  return { defaultContext: named && contexts.some((context) => context.id === named) ? named : null, contexts, people };
}

/** Qué contexto llevan las llamadas: el de la organización activa y, sin ella, el que elegiría la web (`startingContext`). */
export function contextFor(set: EdgeSessionSet, activeOrg: string | null): string | null {
  if (activeOrg) {
    const match = set.contexts.find((context) => context.org === activeOrg);
    if (match) return match.id;
  }
  return startingContext(set.contexts, { server: set.contexts.find((context) => context.id === set.defaultContext) })?.id ?? null;
}
