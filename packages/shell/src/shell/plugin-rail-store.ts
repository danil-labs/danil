/**
 * Preferencias reactivas por persona para las entradas de plugins en el riel izquierdo
 * (máximo 5 fijadas y su orden; el resto en «Más»).
 */
import { createRoot, createSignal } from "solid-js";
import type { PluginRailItem } from "../../../platform-client/src/extensions-cache.ts";
import {
  DEFAULT_PLUGIN_RAIL_PREFS,
  isPluginRailCustomized,
  MAX_PINNED_PLUGIN_RAIL_ITEMS,
  movePinnedPluginRailItem,
  pinPluginRailItem,
  PLUGIN_RAIL_PREFS_KEY,
  reorderPinnedPluginRailItems,
  resolvePluginRail,
  sanitizePluginRailPrefs,
  unpinPluginRailItem,
  type PluginRailPrefs,
  type ResolvedPluginRail,
} from "../../../platform-client/src/plugin-rail.ts";
import { escribirPref, leerPref } from "../../../session/src/prefs.ts";

const [revision, setRevision] = createRoot(() => createSignal(0));
const memoryFallback = new Map<string, PluginRailPrefs>();

function hasStorage(): boolean {
  try {
    return typeof localStorage !== "undefined";
  } catch {
    return false;
  }
}

export function loadPluginRailPrefs(key: string = PLUGIN_RAIL_PREFS_KEY): PluginRailPrefs {
  if (!hasStorage()) return memoryFallback.get(key) ?? DEFAULT_PLUGIN_RAIL_PREFS;
  return sanitizePluginRailPrefs(leerPref<unknown>(key, null));
}

export function pluginRailPrefs(key: string = PLUGIN_RAIL_PREFS_KEY): PluginRailPrefs {
  revision();
  return loadPluginRailPrefs(key);
}

export function setPluginRailPrefs(next: PluginRailPrefs, key: string = PLUGIN_RAIL_PREFS_KEY): void {
  const clean = sanitizePluginRailPrefs(next);
  if (hasStorage()) escribirPref(key, clean);
  else memoryFallback.set(key, clean);
  setRevision((n) => n + 1);
}

export function resolvePluginRailForUser(
  items: readonly PluginRailItem[],
  key: string = PLUGIN_RAIL_PREFS_KEY,
): ResolvedPluginRail {
  return resolvePluginRail(items, pluginRailPrefs(key), MAX_PINNED_PLUGIN_RAIL_ITEMS);
}

export function pinPluginRailEntry(
  items: readonly PluginRailItem[],
  entryKey: string,
  key: string = PLUGIN_RAIL_PREFS_KEY,
): boolean {
  const res = pinPluginRailItem(items, pluginRailPrefs(key), entryKey, MAX_PINNED_PLUGIN_RAIL_ITEMS);
  if (!res.limitReached) setPluginRailPrefs(res.prefs, key);
  return !res.limitReached;
}

export function unpinPluginRailEntry(
  items: readonly PluginRailItem[],
  entryKey: string,
  key: string = PLUGIN_RAIL_PREFS_KEY,
): void {
  const next = unpinPluginRailItem(items, pluginRailPrefs(key), entryKey, MAX_PINNED_PLUGIN_RAIL_ITEMS);
  setPluginRailPrefs(next, key);
}

export function movePinnedPluginRailEntry(
  items: readonly PluginRailItem[],
  entryKey: string,
  direction: "up" | "down",
  key: string = PLUGIN_RAIL_PREFS_KEY,
): void {
  const next = movePinnedPluginRailItem(items, pluginRailPrefs(key), entryKey, direction, MAX_PINNED_PLUGIN_RAIL_ITEMS);
  setPluginRailPrefs(next, key);
}

export function reorderPinnedPluginRailEntries(
  items: readonly PluginRailItem[],
  orderedKeys: readonly string[],
  key: string = PLUGIN_RAIL_PREFS_KEY,
): void {
  const next = reorderPinnedPluginRailItems(items, pluginRailPrefs(key), orderedKeys, MAX_PINNED_PLUGIN_RAIL_ITEMS);
  setPluginRailPrefs(next, key);
}

export function resetPluginRailPrefs(key: string = PLUGIN_RAIL_PREFS_KEY): void {
  setPluginRailPrefs(DEFAULT_PLUGIN_RAIL_PREFS, key);
}

export function isUserPluginRailCustomized(
  items: readonly PluginRailItem[],
  key: string = PLUGIN_RAIL_PREFS_KEY,
): boolean {
  return isPluginRailCustomized(items, pluginRailPrefs(key), MAX_PINNED_PLUGIN_RAIL_ITEMS);
}
