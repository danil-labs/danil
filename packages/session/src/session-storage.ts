import { legacyStorageKey } from "../../ui/src/lib/legacyCompat.ts";
import { sealSessionCopies } from "../../ui/src/lib/session-copies.ts";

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
/** Lo que la web y `/m/` (mismo origen) guardan sin el nombre de la persona y se vuelve a leer del servidor. */
const UNSCOPED = ['harness:shell-cache', 'harness.layout.rail.', 'harness.layout.machines.last_answer', 'harness:roster:', 'danil.workspace_projects.', 'danil.fleet.slices', 'danil.mobile.composer.catalog', 'danil.agents.catalog.', 'danil.extensions.resolved.', 'danil.approvals.untold'];
/** Solo al terminar la sesión: todas las personas y la cola de `/m/`, que no vuelven del servidor. */
const OWNED = ['danil.web.', 'danil.taskQueue'];
/** Borradores apartados para una recarga (`features/drafts`), en la pestaña. */
export const DRAFTS_KEPT_KEY = 'danil.web.drafts-kept';

const named = (prefixes: readonly string[]) => prefixes.flatMap((prefix) => [prefix, legacyStorageKey(prefix)]).filter((key): key is string => key !== null);

/** ¿Hay algo que se perdería al borrar? Decide si un 401 al abrir espera antes de su segunda pregunta. */
export function hasSessionCopies() {
  try {
    const owned = named(OWNED);
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).some((key) => key !== null && owned.some((prefix) => key.startsWith(prefix)));
  } catch { return false; }
}

/**
 * Lo que la sesión deja en este equipo. Sin `person`, la sesión terminó: se borra lo de todas las personas (comparten la
 * cookie) y la ventana no vuelve a guardar copias. Con `person`, entró otra: se borra lo suyo y lo que no dice de quién es,
 * y lo de la persona viva se conserva. Los borradores y los mensajes sin enviar también se van: en claro los leería la siguiente.
 */
export function clearSessionCopies(person?: string) {
  if (person === undefined) sealSessionCopies(true);
  for (const prefix of named([...(person === undefined ? OWNED : [`danil.web.${person}.`]), ...UNSCOPED])) clearPrefix(localStorage, prefix);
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
