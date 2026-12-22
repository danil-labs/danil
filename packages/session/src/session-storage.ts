import { legacyStorageKey } from "../../ui/src/lib/legacyCompat.ts";

type BrowserCacheStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

/** A revoked browser session cannot repopulate its cache from a late callback. */
function clearPrefix(store: BrowserCacheStorage, prefix: string) {
  try {
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((key): key is string => key !== null && key.startsWith(prefix));
    for (const key of keys) store.removeItem(key);
  } catch { /* Storage may be disabled by the browser. */ }
}

const clearListeners = new Set<() => void>();

/** Registers an in-memory cache clearer invoked alongside `clearSessionCopies`. */
export function onWebCachesCleared(listener: () => void) {
  clearListeners.add(listener);
  return () => { clearListeners.delete(listener); };
}

/** Copias de conversaciones para leer sin conexión (`features/chat/queries/offline-copies.ts`). */
export const OFFLINE_COPIES_DB = 'danil-offline-copies';
/** Lo que la web y `/m/` (mismo origen) guardan sin el nombre de la persona: riel, agentes, proyectos y máquinas. */
const UNSCOPED = ['harness:shell-cache', 'harness.layout.rail.', 'harness:roster:', 'danil.workspace_projects.', 'danil.fleet.slices', 'danil.mobile.composer.catalog'];
/** Borradores apartados para una recarga (`features/drafts`), en la pestaña. */
export const DRAFTS_KEPT_KEY = 'danil.web.drafts-kept';

/**
 * Lo que la sesión deja en este equipo, para cerrar sesión y para una sesión que terminó. Con `scope`, la persona de esa
 * caché; sin él, todas las llaves `danil.web.`. Lo que no dice de quién es se borra entero. Los borradores y los mensajes
 * sin enviar también: en claro los leería la siguiente persona.
 */
export function clearSessionCopies(scope?: { clear(): void }) {
  if (scope) scope.clear(); else clearPrefix(localStorage, 'danil.web.');
  for (const prefix of UNSCOPED) for (const key of [prefix, legacyStorageKey(prefix)]) if (key) clearPrefix(localStorage, key);
  try { sessionStorage.removeItem(DRAFTS_KEPT_KEY); } catch { /* Storage may be disabled by the browser. */ }
  try { globalThis.indexedDB?.deleteDatabase(OFFLINE_COPIES_DB); } catch { /* sin IndexedDB no hay copias */ }
  for (const listener of clearListeners) listener();
}

export function sessionStorageScope(store: BrowserCacheStorage, person: string, workspace: string) {
  const personPrefix = `danil.web.${person}.`;
  const prefix = `${personPrefix}${workspace}.`;
  let revoked = false;
  return {
    storage: {
      getItem: (key: string) => revoked ? null : store.getItem(prefix + key),
      setItem: (key: string, value: string) => { if (!revoked) store.setItem(prefix + key, value); },
      removeItem: (key: string) => store.removeItem(prefix + key),
    },
    clear() { revoked = true; clearPrefix(store, personPrefix); },
  };
}
