import assert from "node:assert/strict";
import test from "node:test";
import { legacyStorageKey } from "../../../packages/ui/src/lib/legacyCompat.ts";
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

test("clearAllSliceStorage purga scopes del índice anterior aunque exista índice nuevo y sweepLocalStorage sea false", async () => {
  const { backend, map } = memoryBackend();
  const legacyPrefix = legacyStorageKey(SLICE_KEY_PREFIX);
  assert.ok(legacyPrefix);
  // Estado mixto tras migración: el índice nuevo tiene org_a y el viejo conserva org_legacy.
  map.set(`${SLICE_KEY_PREFIX}.__scopes`, JSON.stringify(["org_a:usr_1"]));
  map.set(`${SLICE_KEY_PREFIX}:org_a:usr_1`, "slice-new");
  map.set(`${legacyPrefix}.__scopes`, JSON.stringify(["org_legacy:usr_1"]));
  map.set(`${legacyPrefix}:org_legacy:usr_1`, "slice-old");

  await clearAllSliceStorageWith(backend, false);
  assert.equal(map.size, 0);
});
