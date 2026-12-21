import assert from "node:assert/strict";
import test from "node:test";
import {
  EFFORT_DRAG_THRESHOLD,
  effortDotRows,
  effortIndexAfterDrag,
  effortNearestIndex,
  effortStepPct,
} from "../src/model/effortCapsule.ts";

test("effortStepPct y centros comparten geometría 24 + i/n * 76", () => {
  assert.equal(effortStepPct(0, 5), 24);
  assert.equal(effortStepPct(2, 5), 62);
  assert.equal(effortStepPct(4, 5), 100);
  assert.equal(effortStepPct(0, 1), 100);
});

test("effortIndexAfterDrag requiere recorrer el 70 % del tramo en ambas direcciones", () => {
  const xs = [0, 100, 200, 300, 400];
  assert.equal(EFFORT_DRAG_THRESHOLD, 0.7);
  // Menos del 70 %: no cambia
  assert.equal(effortIndexAfterDrag(1, 169, xs), 1);
  assert.equal(effortIndexAfterDrag(1, 31, xs), 1);
  // Al llegar al 70 %: cambia en ambas direcciones
  assert.equal(effortIndexAfterDrag(1, 170, xs), 2);
  assert.equal(effortIndexAfterDrag(2, 130, xs), 1);
  // Arrastre largo y rápido atraviesa varios puntos
  assert.equal(effortIndexAfterDrag(0, 375, xs), 4);
  assert.equal(effortIndexAfterDrag(4, 25, xs), 0);
});

test("effortNearestIndex y effortDotRows", () => {
  const xs = [10, 110, 210, 310];
  assert.equal(effortNearestIndex(165, xs), 2);
  assert.equal(effortDotRows(0, 5), 1);
  assert.equal(effortDotRows(1, 5), 2);
  assert.equal(effortDotRows(3, 5), 3);
  assert.equal(effortDotRows(4, 5), 3);
});

test("cada nivel tiene su propio mensaje y nunca se repite", async () => {
  const { effortTier, effortSlotSpec } = await import("../src/model/effortCapsule.ts");
  const cinco = ["low", "medium", "high", "xhigh", "max"].map((value) => ({ value, label: value }));
  const tiers = cinco.map((_, i) => effortTier(cinco, i));
  assert.deepEqual(tiers, ["fastest", "balanced", "more", "high", "max"]);
  assert.equal(new Set(tiers).size, tiers.length);
  const seis = ["minimal", "low", "medium", "high", "xhigh", "max"].map((value) => ({ value, label: value }));
  assert.equal(new Set(seis.map((_, i) => effortTier(seis, i))).size, 6);
  // Sin recomendado declarado, Muy alto y Máx ya no comparten texto.
  assert.notEqual(effortSlotSpec(cinco, 3, -1, false)?.fit[0].key, effortSlotSpec(cinco, 4, -1, false)?.fit[0].key);
  // El recomendado conserva su mensaje y suma la estrella.
  const rec = effortSlotSpec(cinco, 1, 1, true);
  assert.equal(rec?.fit[0].star, true);
  assert.equal(rec?.fit[0].key, "chat.effort.level_text.balanced");
  assert.equal(effortSlotSpec(cinco, 4, 1, true)?.kind, "warn");
  assert.equal(effortSlotSpec(cinco, 4, 1, true)?.tipKeys[0], "chat.effort.level_tip.credits_max");
});

test("el círculo se queda exacto en su punto: zona muerta antes de la resistencia", async () => {
  const { effortLeanPx, effortIndexAfterDrag, EFFORT_DEAD_ZONE, EFFORT_DRAG_THRESHOLD } = await import("../src/model/effortCapsule.ts");
  const xs = [0, 100, 200, 300, 400];
  assert.ok(EFFORT_DEAD_ZONE > 1 - EFFORT_DRAG_THRESHOLD);
  // Sobre el punto o cerca: sin desplazamiento.
  assert.equal(effortLeanPx(4, 400, xs), 0);
  assert.equal(effortLeanPx(4, 392, xs), 0);
  assert.equal(effortLeanPx(2, 230, xs), 0);
  // Justo después de saltar (el dedo va 30 % atrás): exacto en el punto nuevo.
  const i = effortIndexAfterDrag(3, 370, xs);
  assert.equal(i, 4);
  assert.equal(effortLeanPx(i, 370, xs), 0);
  // Alejándose más: resistencia suave hacia el dedo.
  assert.ok(effortLeanPx(2, 260, xs) > 0 && effortLeanPx(2, 260, xs) < 10);
  // Más allá del extremo: estirón acotado.
  assert.ok(effortLeanPx(4, 460, xs) <= 6);
});
