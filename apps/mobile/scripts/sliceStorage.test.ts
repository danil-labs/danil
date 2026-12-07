import assert from "node:assert/strict";
import test from "node:test";
import {
  clearAllSliceStorageWith,
  createSliceStorage,
  SLICE_KEY_PREFIX,
  type SliceStoreBackend,
} from "../src/lib/sliceStorageCore.ts";

function memoryBackend(): { backend: SliceStoreBackend; map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    backend: {
      get: async (k) => map.get(k) ?? null,
      set: async (k, v) => { map.set(k, v); },
      remove: async (k) => { map.delete(k); },
    },
  };
}

test("sliceStorage aisla org A y org B, limpia saved en removeItem y no persiste cuando scope es null", async () => {
  const { backend, map } = memoryBackend();

  // Sin scope (org aún no lista): nunca escribe al backend persistente.
  const unready = await createSliceStorage(backend, null);
  unready.setItem("k", "transient");
  assert.equal(unready.getItem("k"), "transient");
  assert.equal(map.size, 0);

  // Org A y Org B aislados por clave `(org:user)`.
  const sA = await createSliceStorage(backend, "org_a:usr_1");
  sA.setItem("k", JSON.stringify({ org: "A" }));
  const sB = await createSliceStorage(backend, "org_b:usr_1");
  sB.setItem("k", JSON.stringify({ org: "B" }));
  await new Promise((r) => setTimeout(r, 10));

  const reloadedA = await createSliceStorage(backend, "org_a:usr_1");
  const reloadedB = await createSliceStorage(backend, "org_b:usr_1");
  assert.equal(reloadedA.getItem("k"), JSON.stringify({ org: "A" }));
  assert.equal(reloadedB.getItem("k"), JSON.stringify({ org: "B" }));

  // removeItem debe limpiar tanto `memory` como el valor inicial `saved`.
  reloadedA.removeItem("k");
  assert.equal(reloadedA.getItem("k"), null);
});

test("clearAllSliceStorage borra todos los scopes persistidos tras reinicio en frío y la clave legada", async () => {
  const { backend, map } = memoryBackend();
  // Clave legada previa sin scope.
  map.set(SLICE_KEY_PREFIX, "legacy-slice");

  const sA = await createSliceStorage(backend, "org_a:usr_1");
  sA.setItem("k", "slice-a");
  const sB = await createSliceStorage(backend, "org_b:usr_1");
  sB.setItem("k", "slice-b");
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(map.has(`${SLICE_KEY_PREFIX}:org_a:usr_1`), true);
  assert.equal(map.has(`${SLICE_KEY_PREFIX}:org_b:usr_1`), true);
  assert.equal(map.has(SLICE_KEY_PREFIX), true);

  // Simular reinicio en frío + logout/401/403: clearAllSliceStorage borra todo sin depender de refs en memoria.
  await clearAllSliceStorageWith(backend, false);
  assert.equal(map.size, 0);
});
