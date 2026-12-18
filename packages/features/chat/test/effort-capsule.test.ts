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
