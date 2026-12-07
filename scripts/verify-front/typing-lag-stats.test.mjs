// node --test scripts/verify-front/typing-lag-stats.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { aggregate, DEFAULT_THRESHOLDS, droppedChars, evaluate, median, percentile, summarizeBatch, thresholdsFrom } from "./typing-lag-stats.mjs";

test("percentil por rango más cercano", () => {
  const xs = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(xs, 50), 50);
  assert.equal(percentile(xs, 95), 95);
  assert.equal(percentile(xs, 99), 99);
  assert.equal(percentile([7], 99), 7);
  assert.ok(Number.isNaN(percentile([], 50)));
});

test("mediana par e impar", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test("caracteres perdidos, de más y desordenados", () => {
  assert.deepEqual(droppedChars("abcd", "abcd"), { lost: 0, extra: 0, dropped: 0 });
  assert.deepEqual(droppedChars("abcd", "abd"), { lost: 1, extra: 0, dropped: 1 });
  assert.deepEqual(droppedChars("abcd", "abcdd"), { lost: 0, extra: 1, dropped: 1 });
  assert.equal(droppedChars("abcd", "abdc").dropped, 2);
  assert.equal(droppedChars("abcd", "").dropped, 4);
});

test("tandas, agregado y umbrales", () => {
  const batch = (base, longTasks = []) => summarizeBatch({
    latencies: Array.from({ length: 100 }, (_, i) => base + i / 10),
    longTasks,
    expected: "hola",
    actual: "hola",
  });
  const idle = batch(5);
  const runs = [batch(10), batch(12, [130]), batch(11)];
  const metrics = aggregate(idle, runs);
  assert.equal(metrics.p50, 15.9);
  assert.equal(metrics.p95, 20.4);
  assert.equal(metrics.p95_idle, 14.4);
  assert.equal(metrics.delta_p95, 6);
  assert.equal(metrics.long_tasks_over_120ms, 1);
  assert.equal(metrics.dropped_chars, 0);
  const verdict = evaluate(metrics, DEFAULT_THRESHOLDS);
  assert.deepEqual(verdict.filter((v) => !v.ok).map((v) => v.key), ["long_tasks_over_120ms"]);
});

test("umbrales desde el entorno", () => {
  assert.deepEqual(thresholdsFrom({}), DEFAULT_THRESHOLDS);
  assert.equal(thresholdsFrom({ TYPING_LAG_MAX_P95_MS: "60" }).p95, 60);
  assert.throws(() => thresholdsFrom({ TYPING_LAG_MAX_P50_MS: "rápido" }));
});
