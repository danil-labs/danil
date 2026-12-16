import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import {
  DEFAULT_PLUGIN_RAIL_PREFS,
  EXTENSIONS_CHANGED_EVENT,
  MAX_PINNED_PLUGIN_RAIL_ITEMS,
  PLUGIN_RAIL_PREFS_KEY,
  movePinnedPluginRailItem,
  pinPluginRailItem,
  readCachedResolvedExtensions,
  resolveOrgExtensions,
  resolvePluginRail,
  sanitizePluginRailPrefs,
  unpinPluginRailItem,
  type PluginRailItem,
  type PluginRailPrefs,
} from "../../../../packages/platform-client/src/extensions.ts";
import { messagingEdgeOrigin } from "./messagingFrame";

const EDGE_ORIGIN = messagingEdgeOrigin({
  EXPO_PUBLIC_DANIL_EDGE_ORIGIN: process.env.EXPO_PUBLIC_DANIL_EDGE_ORIGIN,
});

const STORAGE_KEY = `danil.mobile.${PLUGIN_RAIL_PREFS_KEY}`;

function readPrefs(): PluginRailPrefs {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_PLUGIN_RAIL_PREFS;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PLUGIN_RAIL_PREFS;
    return sanitizePluginRailPrefs(JSON.parse(raw));
  } catch {
    return DEFAULT_PLUGIN_RAIL_PREFS;
  }
}

function writePrefs(prefs: PluginRailPrefs): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizePluginRailPrefs(prefs)));
  } catch {
    // Almacenamiento bloqueado o lleno: conserva el estado en memoria.
  }
}

/**
 * Resuelve las entradas de riel (`ui.rail[]`) de los plugins instalados en la organización activa
 * para el cajón móvil, más las preferencias locales por persona (máx. 5 fijados y orden).
 */
export function usePluginRail(orgId: string | null, workspaceId: string | null) {
  const [items, setItems] = useState<PluginRailItem[]>(() => {
    const cached = readCachedResolvedExtensions(orgId);
    return cached?.rail_items ?? [];
  });
  const [installedIds, setInstalledIds] = useState<string[]>(() => {
    const cached = readCachedResolvedExtensions(orgId);
    return cached?.installed_ids ?? [];
  });
  const [ready, setReady] = useState<boolean>(() => Boolean(readCachedResolvedExtensions(orgId)));
  const [source, setSource] = useState<"live" | "cache" | "degraded" | null>(() =>
    readCachedResolvedExtensions(orgId) ? "cache" : null,
  );
  const [prefs, setPrefs] = useState<PluginRailPrefs>(readPrefs);
  const [tick, setTick] = useState(0);
  const lastTickRef = useRef(0);
  const lastOrgIdRef = useRef<string | null>(orgId);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ orgId?: string | null }>).detail;
      if (detail?.orgId && orgId && detail.orgId !== orgId) return;
      setTick((n) => n + 1);
    };
    window.addEventListener(EXTENSIONS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(EXTENSIONS_CHANGED_EVENT, onChanged);
  }, [orgId]);

  useEffect(() => {
    const force = tick !== lastTickRef.current;
    lastTickRef.current = tick;

    if (Platform.OS !== "web" || !orgId) {
      lastOrgIdRef.current = null;
      setItems([]);
      setInstalledIds([]);
      setReady(false);
      setSource(null);
      return;
    }

    const orgChanged = orgId !== lastOrgIdRef.current;
    lastOrgIdRef.current = orgId;

    if (!force || orgChanged) {
      const cached = readCachedResolvedExtensions(orgId);
      if (cached) {
        setItems(cached.rail_items ?? []);
        setInstalledIds(cached.installed_ids);
        setReady(true);
        setSource("cache");
      } else {
        setItems([]);
        setInstalledIds([]);
        setReady(false);
        setSource(null);
      }
    }

    const controller = new AbortController();
    void resolveOrgExtensions(
      { orgId, workspaceId, signal: controller.signal, force },
      { origin: EDGE_ORIGIN },
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        setItems(res.railItems);
        setInstalledIds(res.installedIds);
        setReady(true);
        setSource(res.source);
      })
      .catch(() => {
        // Aborto al cambiar de organización: mantiene el último estado válido.
      });
    return () => controller.abort();
  }, [orgId, workspaceId, tick]);

  const resolved = useMemo(
    () => resolvePluginRail(items, prefs, MAX_PINNED_PLUGIN_RAIL_ITEMS),
    [items, prefs],
  );

  const persist = useCallback((next: PluginRailPrefs) => {
    const clean = sanitizePluginRailPrefs(next);
    setPrefs(clean);
    writePrefs(clean);
  }, []);

  const pin = useCallback(
    (key: string) => {
      const res = pinPluginRailItem(items, prefs, key, MAX_PINNED_PLUGIN_RAIL_ITEMS);
      if (!res.limitReached) persist(res.prefs);
      return !res.limitReached;
    },
    [items, prefs, persist],
  );

  const unpin = useCallback(
    (key: string) => {
      persist(unpinPluginRailItem(items, prefs, key, MAX_PINNED_PLUGIN_RAIL_ITEMS));
    },
    [items, prefs, persist],
  );

  const move = useCallback(
    (key: string, direction: "up" | "down") => {
      persist(movePinnedPluginRailItem(items, prefs, key, direction, MAX_PINNED_PLUGIN_RAIL_ITEMS));
    },
    [items, prefs, persist],
  );

  const reset = useCallback(() => {
    persist(DEFAULT_PLUGIN_RAIL_PREFS);
  }, [persist]);

  return { items, installedIds, ready, source, resolved, pin, unpin, move, reset };
}
