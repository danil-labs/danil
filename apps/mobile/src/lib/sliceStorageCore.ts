import {
  legacyStorageKey,
  readCompatAsyncStorage,
  removeCompatAsyncStorage,
  writeCompatAsyncStorage,
} from "../../../../packages/ui/src/lib/legacyCompat.ts";
import type { StorageLike } from "@danil/fleet";

export const SLICE_KEY_PREFIX = "danil.fleet.slices";
const LEGACY_SLICE_KEY_PREFIX = legacyStorageKey(SLICE_KEY_PREFIX);
const SCOPES_INDEX_KEY = `${SLICE_KEY_PREFIX}.__scopes`;

export interface SliceStoreBackend {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
}

function parseScopeIndex(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  } catch {
    return [];
  }
}

async function readScopeIndex(backend: SliceStoreBackend): Promise<string[]> {
  const raw = await readCompatAsyncStorage(backend, SCOPES_INDEX_KEY).catch(() => null);
  return parseScopeIndex(raw);
}

/** Une los scopes de los índices actual y anterior para purgar ambos al cerrar sesión incluso sin `sweepLocalStorage`. */
async function readAllIndexedScopes(backend: SliceStoreBackend): Promise<string[]> {
  const legacyIndex = LEGACY_SLICE_KEY_PREFIX ? `${LEGACY_SLICE_KEY_PREFIX}.__scopes` : null;
  const [currentRaw, legacyRaw] = await Promise.all([
    backend.get(SCOPES_INDEX_KEY).catch(() => null),
    legacyIndex ? backend.get(legacyIndex).catch(() => null) : Promise.resolve(null),
  ]);
  return [...new Set([...parseScopeIndex(currentRaw), ...parseScopeIndex(legacyRaw)])];
}

async function rememberScope(backend: SliceStoreBackend, scope: string): Promise<void> {
  const list = await readScopeIndex(backend);
  if (list.includes(scope)) return;
  list.push(scope);
  await writeCompatAsyncStorage(backend, SCOPES_INDEX_KEY, JSON.stringify(list)).catch(() => {});
}

export function clearSliceStorageWith(backend: SliceStoreBackend, scope?: string | null): Promise<void> {
  const storageKey = scope ? `${SLICE_KEY_PREFIX}:${scope}` : SLICE_KEY_PREFIX;
  return removeCompatAsyncStorage(backend, storageKey).catch(() => {});
}

/**
 * Borra todas las rebanadas persistidas de cualquier `(org, persona)` (incluyendo sesiones previas
 * tras reinicio en frío y las claves del prefijo anterior).
 */
export async function clearAllSliceStorageWith(backend: SliceStoreBackend, sweepLocalStorage = false): Promise<void> {
  const scopes = await readAllIndexedScopes(backend);
  const prefixes = LEGACY_SLICE_KEY_PREFIX ? [SLICE_KEY_PREFIX, LEGACY_SLICE_KEY_PREFIX] : [SLICE_KEY_PREFIX];
  const keys = new Set<string>();
  for (const prefix of prefixes) {
    keys.add(prefix);
    keys.add(`${prefix}.__scopes`);
    for (const s of scopes) keys.add(`${prefix}:${s}`);
  }
  if (sweepLocalStorage && typeof localStorage !== "undefined") {
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && prefixes.some((prefix) => k === prefix || k.startsWith(`${prefix}:`) || k.startsWith(`${prefix}.`))) {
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
  let saved = await readCompatAsyncStorage(backend, storageKey).catch(() => null);
  return {
    getItem: (key) => (memory.has(key) ? (memory.get(key) as string) : saved),
    setItem: (key, value) => {
      memory.set(key, value);
      saved = value;
      void rememberScope(backend, scope);
      void writeCompatAsyncStorage(backend, storageKey, value).catch(() => {});
    },
    removeItem: (key) => {
      memory.delete(key);
      saved = null;
      void removeCompatAsyncStorage(backend, storageKey).catch(() => {});
    },
  };
}
