import assert from "node:assert/strict";
import { test } from "node:test";
import { batchForViewport, nearEnd, revealInGroups } from "../src/lib/scrollBatch.ts";

test("batchForViewport llena la pantalla y otra más de margen", () => {
  assert.equal(batchForViewport(540, 54), 20);
  assert.equal(batchForViewport(541, 54), 22);
  assert.equal(batchForViewport(1200, 54), 46);
});

test("batchForViewport sin medida todavía no devuelve cero", () => {
  assert.ok(batchForViewport(0, 54) >= 1);
  assert.ok(batchForViewport(Number.NaN, 54) >= 1);
  assert.ok(batchForViewport(800, 0) >= 1);
});

test("revealInGroups reparte el presupuesto en orden y nunca corta un grupo para siempre", () => {
  const groups = [{ key: "a", size: 30 }, { key: "b", size: 10 }];
  assert.deepEqual(revealInGroups(groups, 25, []), { shown: { a: 25, b: 0 }, more: true });
  assert.deepEqual(revealInGroups(groups, 35, []), { shown: { a: 30, b: 5 }, more: true });
  assert.deepEqual(revealInGroups(groups, 40, []), { shown: { a: 30, b: 10 }, more: false });
  assert.deepEqual(revealInGroups(groups, 400, []), { shown: { a: 30, b: 10 }, more: false });
});

test("revealInGroups: un grupo plegado no gasta presupuesto ni cuenta como pendiente", () => {
  const groups = [{ key: "a", size: 30 }, { key: "b", size: 10 }];
  assert.deepEqual(revealInGroups(groups, 10, ["a"]), { shown: { a: 0, b: 10 }, more: false });
});

test("revealInGroups con más de 25 tareas en un grupo las muestra todas al crecer el presupuesto", () => {
  const groups = [{ key: "", size: 120 }];
  assert.equal(revealInGroups(groups, 120, []).shown[""], 120);
  assert.equal(revealInGroups(groups, 120, []).more, false);
});

test("nearEnd avisa cuando falta menos de una pantalla para el final", () => {
  assert.equal(nearEnd({ offset: 0, viewport: 600, content: 3000 }), false);
  assert.equal(nearEnd({ offset: 1900, viewport: 600, content: 3000 }), true);
  // Contenido más corto que la pantalla: hay que pedir más sin esperar un scroll.
  assert.equal(nearEnd({ offset: 0, viewport: 600, content: 400 }), true);
});
