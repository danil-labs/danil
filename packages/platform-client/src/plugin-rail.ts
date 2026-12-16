/**
 * Modelo puro y compartido (Desk, Web y Móvil) para las entradas de plugins en el riel izquierdo:
 * máximo 5 entradas fijadas por persona (fijar y ordenar), el resto va a «Más».
 */
import type { PluginRailItem } from "./extensions-cache.ts";

export const MAX_PINNED_PLUGIN_RAIL_ITEMS = 5;
export const PLUGIN_RAIL_PREFS_KEY = "sidebar.plugins.rail.v1";

export type PluginRailPrefs = {
  /** Orden explícito de entradas fijadas (`<extensionId>:<entryId>`), tope 5. */
  pinned: string[];
  /** Entradas desfijadas explícitamente por la persona para no volver a fijarse solas. */
  unpinned: string[];
};

export const DEFAULT_PLUGIN_RAIL_PREFS: PluginRailPrefs = {
  pinned: [],
  unpinned: [],
};

export type ResolvedPluginRail = {
  pinned: PluginRailItem[];
  more: PluginRailItem[];
  maxPinned: number;
  canPinMore: boolean;
};

export type ParsedPluginEntryTarget = {
  baseUrl: string;
  origin: string | null;
  module?: string;
  agentId?: string | null;
  hideAgentList?: boolean;
};

function sanitizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of raw) {
    if (typeof value === "string" && value.trim().length > 0 && !seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

export function sanitizePluginRailPrefs(raw: unknown): PluginRailPrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { pinned: [], unpinned: [] };
  }
  const src = raw as Record<string, unknown>;
  const pinned = sanitizeStringList(src.pinned);
  const pinnedSet = new Set(pinned);
  const unpinned = sanitizeStringList(src.unpinned).filter((key) => !pinnedSet.has(key));
  return { pinned, unpinned };
}

/**
 * Parte las entradas de riel declaradas por los plugins instalados en:
 * - `pinned`: hasta `maxPinned` (5) en el orden elegido por la persona.
 *   Las entradas nuevas que la persona no desfijó entran automáticamente mientras haya espacio.
 * - `more`: el resto (desfijadas o excedentes más allá de 5).
 */
export function resolvePluginRail(
  items: readonly PluginRailItem[],
  prefs: PluginRailPrefs,
  maxPinned: number = MAX_PINNED_PLUGIN_RAIL_ITEMS,
): ResolvedPluginRail {
  const cap = Math.max(1, maxPinned);
  const byKey = new Map<string, PluginRailItem>();
  for (const item of items) {
    if (!byKey.has(item.key)) byKey.set(item.key, item);
  }

  const unpinnedSet = new Set(prefs.unpinned);
  const pinned: PluginRailItem[] = [];
  const placed = new Set<string>();

  for (const key of prefs.pinned) {
    if (pinned.length >= cap) break;
    const item = byKey.get(key);
    if (item && !placed.has(key) && !unpinnedSet.has(key)) {
      placed.add(key);
      pinned.push(item);
    }
  }

  for (const item of items) {
    if (pinned.length >= cap) break;
    if (!placed.has(item.key) && !unpinnedSet.has(item.key)) {
      placed.add(item.key);
      pinned.push(item);
    }
  }

  const more: PluginRailItem[] = [];
  for (const item of items) {
    if (!placed.has(item.key)) {
      placed.add(item.key);
      more.push(item);
    }
  }

  return {
    pinned,
    more,
    maxPinned: cap,
    canPinMore: pinned.length < cap,
  };
}

export function pinPluginRailItem(
  items: readonly PluginRailItem[],
  prefs: PluginRailPrefs,
  key: string,
  maxPinned: number = MAX_PINNED_PLUGIN_RAIL_ITEMS,
): { prefs: PluginRailPrefs; limitReached: boolean } {
  const resolved = resolvePluginRail(items, prefs, maxPinned);
  if (resolved.pinned.some((item) => item.key === key)) {
    return { prefs, limitReached: false };
  }
  if (!items.some((item) => item.key === key)) {
    return { prefs, limitReached: false };
  }
  if (resolved.pinned.length >= resolved.maxPinned) {
    return { prefs, limitReached: true };
  }

  const activeKeys = new Set(items.map((item) => item.key));
  const preservedOffline = prefs.pinned.filter((k) => !activeKeys.has(k) && k !== key);
  const nextPinned = [...resolved.pinned.map((item) => item.key), key, ...preservedOffline];
  const nextUnpinned = prefs.unpinned.filter((k) => k !== key);
  return {
    prefs: { pinned: nextPinned, unpinned: nextUnpinned },
    limitReached: false,
  };
}

export function unpinPluginRailItem(
  items: readonly PluginRailItem[],
  prefs: PluginRailPrefs,
  key: string,
  maxPinned: number = MAX_PINNED_PLUGIN_RAIL_ITEMS,
): PluginRailPrefs {
  if (!items.some((item) => item.key === key)) return prefs;
  const resolved = resolvePluginRail(items, prefs, maxPinned);
  const activeKeys = new Set(items.map((item) => item.key));
  const preservedOffline = prefs.pinned.filter((k) => !activeKeys.has(k) && k !== key);
  const nextPinned = [...resolved.pinned.map((item) => item.key).filter((k) => k !== key), ...preservedOffline];
  const nextUnpinnedSet = new Set(prefs.unpinned);
  nextUnpinnedSet.add(key);
  // Mantiene en «Más» lo que ya estaba fuera de los fijados para que desfijar libere un hueco real.
  for (const item of resolved.more) {
    nextUnpinnedSet.add(item.key);
  }
  return { pinned: nextPinned, unpinned: [...nextUnpinnedSet] };
}

export function movePinnedPluginRailItem(
  items: readonly PluginRailItem[],
  prefs: PluginRailPrefs,
  key: string,
  direction: "up" | "down",
  maxPinned: number = MAX_PINNED_PLUGIN_RAIL_ITEMS,
): PluginRailPrefs {
  const resolved = resolvePluginRail(items, prefs, maxPinned);
  const ids = resolved.pinned.map((item) => item.key);
  const index = ids.indexOf(key);
  if (index === -1) return prefs;
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= ids.length) return prefs;
  const swapped = [...ids];
  [swapped[index], swapped[target]] = [swapped[target], swapped[index]];
  return reorderPinnedPluginRailItems(items, prefs, swapped, maxPinned);
}

export function reorderPinnedPluginRailItems(
  items: readonly PluginRailItem[],
  prefs: PluginRailPrefs,
  orderedKeys: readonly string[],
  maxPinned: number = MAX_PINNED_PLUGIN_RAIL_ITEMS,
): PluginRailPrefs {
  const resolved = resolvePluginRail(items, prefs, maxPinned);
  const currentPinned = resolved.pinned.map((item) => item.key);
  const pinnedSet = new Set(currentPinned);
  const nextActive: string[] = [];
  const seen = new Set<string>();
  for (const key of orderedKeys) {
    if (pinnedSet.has(key) && !seen.has(key)) {
      seen.add(key);
      nextActive.push(key);
    }
  }
  for (const key of currentPinned) {
    if (!seen.has(key)) {
      seen.add(key);
      nextActive.push(key);
    }
  }
  const activeKeys = new Set(items.map((item) => item.key));
  const preservedOffline = prefs.pinned.filter((k) => !activeKeys.has(k) && !seen.has(k));
  return {
    pinned: [...nextActive, ...preservedOffline],
    unpinned: prefs.unpinned,
  };
}

export function isPluginRailCustomized(
  items: readonly PluginRailItem[],
  prefs: PluginRailPrefs,
  maxPinned: number = MAX_PINNED_PLUGIN_RAIL_ITEMS,
): boolean {
  const defaults = resolvePluginRail(items, DEFAULT_PLUGIN_RAIL_PREFS, maxPinned);
  const current = resolvePluginRail(items, prefs, maxPinned);
  if (defaults.pinned.length !== current.pinned.length) return true;
  return current.pinned.some((item, i) => item.key !== defaults.pinned[i]?.key);
}

/**
 * Extrae el destino de navegación de una URL `entry` declarada por un manifiesto.
 * Cuando la URL declara parámetros del puente (`module`, `agent_id`, `hide_agent_list`),
 * los separa de la URL base para navegar sin recargar el `<iframe>` del mismo origen.
 */
export function parsePluginEntryTarget(entryUrl: string): ParsedPluginEntryTarget {
  try {
    const parsed = new URL(entryUrl);
    const mod = parsed.searchParams.get("module")?.trim() || undefined;
    const agentId = parsed.searchParams.get("agent_id")?.trim() || undefined;
    const hideRaw = parsed.searchParams.get("hide_agent_list");
    const hideAgentList = hideRaw === "1" || hideRaw === "true" ? true : undefined;

    if (!mod && !agentId && !hideAgentList) {
      return { baseUrl: parsed.toString(), origin: parsed.origin };
    }

    const base = new URL(parsed.toString());
    base.searchParams.delete("module");
    base.searchParams.delete("agent_id");
    base.searchParams.delete("hide_agent_list");
    return {
      baseUrl: base.toString(),
      origin: parsed.origin,
      ...(mod ? { module: mod } : {}),
      ...(agentId ? { agentId } : {}),
      ...(hideAgentList ? { hideAgentList } : {}),
    };
  } catch {
    return { baseUrl: entryUrl, origin: null };
  }
}

/** Resuelve el contador numérico visible para una entrada `ui.rail[]`. */
export function resolvePluginRailBadge(
  item: PluginRailItem,
  messagingUnread: number | undefined,
  bridgeBadges?: Record<string, number>,
): number {
  if (!item.badge) return 0;
  if (item.badge.source === "messaging_unread") {
    const count = messagingUnread ?? bridgeBadges?.[item.key] ?? 0;
    return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  }
  const count = bridgeBadges?.[item.key] ?? 0;
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

/**
 * Clave estable de montaje para un `<iframe>` de plugin:
 * - Unifica barra final (`https://messaging.danil.ai` == `https://messaging.danil.ai/`) para navegar
 *   entre módulos del mismo marco sin recargar.
 * - Distingue rutas o consultas distintas del mismo origen (`/a` vs `/b`) para remontar limpiamente.
 */
export function pluginFrameBaseKey(url: string, fallback: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.origin}${path}${parsed.search}`;
  } catch {
    return fallback;
  }
}
