/**
 * El último estado conocido del riel de Desk, por (persona, organización): los cuadros que la persona agregó y
 * el catálogo dijo que existen. Regla de la persona dueña (2026-12-09): un workspace agregado solo sale del riel
 * si la persona lo quita o si la cuenta dice de forma definitiva que ya no existe o que no hay acceso.
 *
 * - Una falla pasajera (el contexto de la organización falta en el conjunto, el catálogo no contesta o aún no
 *   contesta al arrancar) no quita cuadros: el riel pinta lo último conocido. Un grupo sin contexto queda
 *   «sin conexión» y, al abrirlo, se intenta recuperar la sesión de esa organización.
 * - Definitivo: un catálogo `200` que ya no lista el workspace (archivado, transferido, sin acceso), la lista de la
 *   cuenta sin él, el motor que quita el contexto por `organization_access_denied` o la persona que cierra la
 *   sesión de esa organización.
 * - Solo se guarda lo público del riel (ids, nombres, logos): nada de la sesión.
 */
import { createSignal, untrack } from "solid-js";
import type { SessionRailGroup } from "./session-groups.ts";

export const KNOWN_GROUPS_KEY = "rail.organizations.known";
const OFFLINE = "offline:";

type KnownRow = { id: string; name: string; logo?: string | null; account?: string | null; role?: string | null };
export type KnownGroup = { person: string; org: string; org_name: string | null; email: string | null; plan: string | null; role: string | null; context: string; workspaces: KnownRow[] };
export type KnownGroups = Readonly<Record<string, KnownGroup>>;

const keyOf = (person: string, org: string) => `${person}:${org}`;
export const offlineContext = (person: string, org: string) => `${OFFLINE}${keyOf(person, org)}`;
export const isOfflineContext = (context: string | null | undefined): boolean => !!context?.startsWith(OFFLINE);
const text = (value: unknown) => (typeof value === "string" && value ? value : null);

/** Lo guardado en `lib/prefs`; lo ilegible no cuenta. */
export function parseKnownGroups(raw: unknown): KnownGroups {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, KnownGroup> = {};
  for (const value of Object.values(raw as Record<string, unknown>)) {
    const entry = value as Partial<KnownGroup> | null;
    const person = text(entry?.person), org = text(entry?.org), context = text(entry?.context);
    if (!person || !org || !context || !Array.isArray(entry?.workspaces)) continue;
    const workspaces = entry.workspaces.flatMap((w) => (text(w?.id) && typeof w.name === "string" ? [{ id: w.id, name: w.name, logo: text(w.logo), account: text(w.account), role: text(w.role) }] : []));
    if (!workspaces.length) continue;
    out[keyOf(person, org)] = { person, org, context, workspaces, org_name: text(entry.org_name), email: text(entry.email), plan: text(entry.plan), role: text(entry.role) };
  }
  return out;
}

/**
 * Lo que el riel acaba de saber de cada grupo con sesión, persona, catálogo leído y agregados conocidos.
 * Devuelve el mismo objeto si nada cambió (para no reescribir la preferencia en cada pintado).
 */
export function rememberGroups(known: KnownGroups, rows: readonly SessionRailGroup[]): KnownGroups {
  let next: Record<string, KnownGroup> | null = null;
  for (const g of rows) {
    if (g.offline || !g.person || g.empty_reason || !g.available || !g.added) continue;
    const key = keyOf(g.person, g.org);
    const workspaces = g.available.filter((w) => g.added?.has(w.id)).map((w) => ({ id: w.id, name: w.name, logo: w.logo ?? null, account: w.account ?? null, role: w.role ?? null }));
    const entry: KnownGroup = { person: g.person, org: g.org, org_name: g.org_name ?? null, email: g.email ?? null, plan: g.plan ?? null, role: g.role ?? null, context: g.context_id, workspaces };
    const current = known[key];
    if (!workspaces.length) {
      if (current) (next ??= { ...known }), delete next[key];
      continue;
    }
    if (current && JSON.stringify(current) === JSON.stringify(entry)) continue;
    (next ??= { ...known })[key] = entry;
  }
  return next ?? known;
}

/** Olvida lo conocido de los contextos que se fueron de forma definitiva o de las personas que cerraron sesión. */
export function forgetKnown(known: KnownGroups, gone: { contexts?: Iterable<string>; persons?: Iterable<string> }): KnownGroups {
  const contexts = new Set(gone.contexts ?? []), persons = new Set(gone.persons ?? []);
  const keys = Object.keys(known).filter((key) => contexts.has(known[key].context) || persons.has(known[key].person));
  if (!keys.length) return known;
  const next = { ...known };
  for (const key of keys) delete next[key];
  return next;
}

/** Los cuadros conocidos de un grupo con sesión cuyo catálogo o lista de agregados todavía no contesta. */
export function keptTiles(known: KnownGroups, group: Pick<SessionRailGroup, "person" | "org">): readonly KnownRow[] | undefined {
  return group.person ? known[keyOf(group.person, group.org)]?.workspaces : undefined;
}

/**
 * Desk: los cuadros conocidos de un grupo con persona. El de una familia vencida toma la persona del motor (su `/me`
 * ya no contesta) y se pinta «sin conexión»; abrirlo vuelve a entrar.
 */
export function keptFields(known: KnownGroups, group: Pick<SessionRailGroup, "org" | "expired" | "sub">, person: string | null): Partial<Pick<SessionRailGroup, "kept" | "person" | "offline">> {
  const who = person ?? (group.expired ? group.sub ?? null : null);
  if (!who) return {};
  return { kept: keptTiles(known, { person: who, org: group.org }), ...(group.expired ? { person: who, offline: true } : {}) };
}

/**
 * Los grupos conocidos cuya organización ya no tiene contexto mientras la misma persona sigue con sesión: se pintan
 * «sin conexión» con sus últimos cuadros. Sin ninguna sesión de esa persona no hay por dónde recuperarlos.
 */
export function offlineGroups(known: KnownGroups, rows: readonly SessionRailGroup[]): SessionRailGroup[] {
  return Object.values(known).flatMap((entry) => {
    if (rows.some((g) => g.org === entry.org && (!g.person || g.person === entry.person))) return [];
    const via = rows.find((g) => g.person === entry.person && !g.offline);
    if (!via) return [];
    return [{
      context_id: offlineContext(entry.person, entry.org), org: entry.org, org_name: entry.org_name, plan: entry.plan, role: entry.role,
      family: via.family, email: entry.email ?? via.email, person: entry.person, available: entry.workspaces, added: new Set(entry.workspaces.map((w) => w.id)),
      empty_reason: null, settled: true, offline: true,
    }];
  });
}

/** El grupo con sesión por el que se recupera uno sin conexión: la misma persona, y la organización que falta. */
export function recoveryRoute(context: string, rows: readonly SessionRailGroup[]): { via: string; org: string; person: string } | null {
  const ghost = rows.find((g) => g.context_id === context && g.offline);
  const via = ghost && rows.find((g) => !g.offline && g.person === ghost.person && !g.empty_reason);
  return ghost?.person && via ? { via: via.context_id, org: ghost.org, person: ghost.person } : null;
}

/** Lo conocido como señal, guardado en `lib/prefs` solo cuando cambia. */
export function createKnownGroups(read: () => unknown, write: (value: KnownGroups) => void) {
  const [value, set] = createSignal<KnownGroups>(parseKnownGroups(read()));
  const update = (change: (known: KnownGroups) => KnownGroups) => {
    const before = untrack(value);
    const after = change(before);
    if (after !== before) (set(after), write(after));
  };
  return { value, update };
}

/**
 * Abrir un grupo sin conexión: se elige su organización por un contexto vivo de la misma persona
 * (`POST /v1/identity/organizations/select` admite el contexto que falta) y se relee el conjunto.
 * Devuelve el contexto recuperado o `null` si la organización no volvió.
 */
export async function recoverOffline(context: string, deps: { rows: () => readonly SessionRailGroup[] | null; select: (via: string, org: string) => Promise<{ status: number }>; refresh: () => Promise<void> }): Promise<string | null> {
  const route = recoveryRoute(context, deps.rows() ?? []);
  if (!route) return null;
  const reply = await deps.select(route.via, route.org).catch(() => null);
  if (!reply || reply.status < 200 || reply.status >= 300) return null;
  await deps.refresh();
  return deps.rows()?.find((g) => !g.offline && g.org === route.org)?.context_id ?? null;
}
