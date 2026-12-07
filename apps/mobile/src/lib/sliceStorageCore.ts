import type { StorageLike } from "@terminus/fleet";

export const SLICE_KEY_PREFIX = "terminus.fleet.slices";
const SCOPES_INDEX_KEY = `${SLICE_KEY_PREFIX}.__scopes`;

export interface SliceStoreBackend {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
}

async function readScopeIndex(backend: SliceStoreBackend): Promise<string[]> {
  const raw = await backend.get(SCOPES_INDEX_KEY).catch(() => null);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  } catch {
    return [];
  }
}

async function rememberScope(backend: SliceStoreBackend, scope: string): Promise<void> {
  const list = await readScopeIndex(backend);
  if (list.includes(scope)) return;
  list.push(scope);
  await backend.set(SCOPES_INDEX_KEY, JSON.stringify(list)).catch(() => {});
}

export function clearSliceStorageWith(backend: SliceStoreBackend, scope?: string | null): Promise<void> {
  const storageKey = scope ? `${SLICE_KEY_PREFIX}:${scope}` : SLICE_KEY_PREFIX;
  return backend.remove(storageKey).catch(() => {});
}

/**
 * Borra todas las rebanadas persistidas de cualquier `(org, persona)` (incluyendo sesiones previas
 * tras reinicio en frío y la clave legada `terminus.fleet.slices`).
 */
export async function clearAllSliceStorageWith(backend: SliceStoreBackend, sweepLocalStorage = false): Promise<void> {
  const scopes = await readScopeIndex(backend);
  const keys = new Set<string>([SLICE_KEY_PREFIX, SCOPES_INDEX_KEY]);
  for (const s of scopes) keys.add(`${SLICE_KEY_PREFIX}:${s}`);
  if (sweepLocalStorage && typeof localStorage !== "undefined") {
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && (k === SLICE_KEY_PREFIX || k.startsWith(`${SLICE_KEY_PREFIX}:`) || k.startsWith(`${SLICE_KEY_PREFIX}.`))) {
          keys.add(k);
        }
      }
    } catch {
      // storage inaccesible
    }
  }
  await Promise.all([...keys].map((k) => backend.remove(k).catch(() => {})));
}

/**
 * Donde la flota guarda la última rebanada de cada máquina, acotada por `(org, persona)`
 * para que nunca cruce lecturas entre organizaciones o cuentas distintas, y se limpia en logout/401/403.
 * Sin `scope` explícito `(org:user)` devuelve almacenamiento solo en memoria (no persiste en disco).
 */
export async function createSliceStorage(backend: SliceStoreBackend, scope?: string | null): Promise<StorageLike> {
  const memory = new Map<string, string>();
  if (!scope) {
    return {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => { memory.set(key, value); },
      removeItem: (key) => { memory.delete(key); },
    };
  }
  const storageKey = `${SLICE_KEY_PREFIX}:${scope}`;
  let saved = await backend.get(storageKey).catch(() => null);
  return {
    getItem: (key) => (memory.has(key) ? (memory.get(key) as string) : saved),
    setItem: (key, value) => {
      memory.set(key, value);
      saved = value;
      void rememberScope(backend, scope);
      void backend.set(storageKey, value).catch(() => {});
    },
    removeItem: (key) => {
      memory.delete(key);
      saved = null;
      void backend.remove(storageKey).catch(() => {});
    },
  };
}
