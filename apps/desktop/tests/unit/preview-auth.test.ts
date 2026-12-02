import assert from "node:assert/strict";
import test from "node:test";
import { parsePreviewAuth, previewAuthEntry, rememberPreviewAuthLogin } from "../../src/web/preview-auth.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

test("parsePreviewAuth valida máquina, túnel y sanea la ruta next", () => {
  assert.deepEqual(parsePreviewAuth("/preview-auth", "?machine=mch_1&tunnel=tun_abcdef12&next=%2Fapp%3Fx%3D1"), {
    machine: "mch_1",
    tunnel: "tun_abcdef12",
    next: "/app?x=1",
  });
  assert.deepEqual(parsePreviewAuth("/preview-auth/", "?machine=mch_1&tunnel=tun_abcdef12&next=//evil.com"), {
    machine: "mch_1",
    tunnel: "tun_abcdef12",
    next: "/",
  });
  assert.equal(parsePreviewAuth("/preview-auth", "?machine=bad/id&tunnel=tun_abcdef12"), null);
  assert.equal(parsePreviewAuth("/preview-auth", "?machine=mch_1&tunnel=invalid"), null);
  assert.equal(parsePreviewAuth("/billing", "?machine=mch_1&tunnel=tun_abcdef12"), null);
});

test("previewAuthEntry retoma la autenticación de vista previa tras volver de WorkOS en la misma origen", () => {
  const store = memoryStorage();
  let now = 1_000;
  rememberPreviewAuthLogin("https://app.danil.ai/preview-auth?machine=mch_1&tunnel=tun_abcdef12&next=%2Fapp", store, () => now);
  const resumed = previewAuthEntry(
    { href: "https://app.danil.ai/", origin: "https://app.danil.ai", pathname: "/", search: "" },
    store,
    () => now + 5_000,
  );
  assert.equal(resumed?.href, "https://app.danil.ai/preview-auth?machine=mch_1&tunnel=tun_abcdef12&next=%2Fapp");

  // Una segunda lectura ya no la repite y una URL de otro origen se ignora.
  rememberPreviewAuthLogin("https://evil.example/preview-auth?machine=mch_1&tunnel=tun_abcdef12", store, () => now);
  const blocked = previewAuthEntry(
    { href: "https://app.danil.ai/", origin: "https://app.danil.ai", pathname: "/", search: "" },
    store,
    () => now + 5_000,
  );
  assert.equal(blocked, null);
});
