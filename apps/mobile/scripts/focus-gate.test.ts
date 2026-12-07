import assert from "node:assert/strict";
import { test } from "node:test";
import { cooldown, singleflight, visibleAndActive } from "../src/lib/focusGate.ts";

test("retorno rápido de foco: como máximo una recarga por ventana", () => {
  let at = 0;
  const gate = cooldown(30_000, () => at);
  gate.mark(); // carga inicial
  let reloads = 0;
  for (const t of [1_000, 2_000, 2_500, 29_999]) { at = t; if (gate.hit()) reloads++; }
  assert.equal(reloads, 0);
  at = 30_000;
  assert.equal(gate.hit(), true);
  at = 30_500;
  assert.equal(gate.hit(), false);
});

test("singleflight se libera también si la llamada falla", async () => {
  let calls = 0;
  const listing = singleflight(async () => { calls++; throw new Error("red"); });
  await assert.rejects(Promise.all([listing(), listing()]));
  assert.equal(calls, 1);
  await assert.rejects(listing());
  assert.equal(calls, 2);
});

test("regla de visibilidad: activo y visible sí; oculto o fondo no", () => {
  assert.equal(visibleAndActive("active", "visible"), true);
  assert.equal(visibleAndActive("active", undefined), true); // nativo
  assert.equal(visibleAndActive("active", "hidden"), false);
  assert.equal(visibleAndActive("background", "visible"), false);
  assert.equal(visibleAndActive("inactive", undefined), false);
  assert.equal(visibleAndActive(undefined, "visible"), false);
});
