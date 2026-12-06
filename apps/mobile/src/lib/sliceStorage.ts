import type { StorageLike } from "@terminus/fleet";
import { store } from "./store";

const KEY_PREFIX = "terminus.fleet.slices";

/**
 * Donde la flota guarda la última rebanada de cada máquina, acotada por persona/sesión
 * para que nunca cruce lecturas entre cuentas distintas.
 */
export async function sliceStorage(scope?: string | null): Promise<StorageLike> {
  const storageKey = scope ? `${KEY_PREFIX}:${scope}` : KEY_PREFIX;
  const saved = await store.get(storageKey).catch(() => null);
  const memory = new Map<string, string>();
  return {
    getItem: (key) => (memory.has(key) ? (memory.get(key) as string) : saved),
    setItem: (_key, value) => {
      memory.set(_key, value);
      void store.set(storageKey, value).catch(() => {});
    },
    removeItem: (key) => {
      memory.delete(key);
      void store.remove(storageKey).catch(() => {});
    },
  };
}
