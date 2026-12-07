// node --test scripts/verify-front/typing-lag-stats.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { aggregate, configFrom, DEFAULT_THRESHOLDS, droppedChars, evaluate, flag, lastQuestion, median, percentile, summarizeBatch, thresholdsFrom } from "./typing-lag-stats.mjs";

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
  assert.throws(() => thresholdsFrom({ TYPING_LAG_MAX_P95_MS: "-1" }));
  assert.throws(() => thresholdsFrom({ TYPING_LAG_MAX_LONG_TASKS: "-0.5" }));
  assert.equal(thresholdsFrom({ TYPING_LAG_MAX_DROPPED_CHARS: "0" }).dropped_chars, 0);
});

test("long tasks: 120 ms no cuenta, 120.1 sí", () => {
  const b = summarizeBatch({ latencies: [1], longTasks: [120, 120.1, 50], expected: "a", actual: "a" });
  assert.equal(b.long_tasks, 3);
  assert.equal(b.long_tasks_over_120ms, 1);
  assert.equal(b.longest_task_ms, 120.1);
});

test("tanda vacía: sin métricas inventadas y el veredicto falla", () => {
  const empty = summarizeBatch({ latencies: [], longTasks: [], expected: "", actual: "" });
  assert.equal(empty.p95, null);
  assert.equal(empty.max, null);
  const ok = summarizeBatch({ latencies: [10, 20, 30], longTasks: [], expected: "ab", actual: "ab" });
  const metrics = aggregate(empty, [ok, ok, ok]);
  assert.equal(metrics.delta_p95, null);
  assert.ok(evaluate(metrics, DEFAULT_THRESHOLDS).find((v) => v.key === "delta_p95").ok === false);
  assert.equal(aggregate(ok, [ok, empty, ok]).p95, null);
});

test("los caracteres perdidos en la referencia también cuentan", () => {
  const idle = summarizeBatch({ latencies: [5], longTasks: [], expected: "abc", actual: "ab" });
  const run = summarizeBatch({ latencies: [5], longTasks: [], expected: "abc", actual: "abc" });
  assert.equal(aggregate(idle, [run, run, run]).dropped_chars, 1);
});

test("banderas del entorno", () => {
  for (const yes of ["1", "true", "TRUE", " 1 "]) assert.equal(flag({ X: yes }, "X"), true);
  for (const no of [undefined, "", "0", "false"]) assert.equal(flag({ X: no }, "X"), false);
  assert.throws(() => flag({ X: "yes" }, "X"), /X=yes/);
  assert.throws(() => flag({ X: "2" }, "X"));
});

test("escenario desde el entorno: finito, entero y con mínimo", () => {
  const config = configFrom({});
  assert.deepEqual([config.history, config.deltas_per_s, config.batches, config.batch_keys], [120, 60, 3, 100]);
  assert.equal(configFrom({ TYPING_LAG_HISTORY: "41" }).history, 41);
  assert.throws(() => configFrom({ TYPING_LAG_TOOL_EVERY_MS: "0" }));
  assert.throws(() => configFrom({ TYPING_LAG_HISTORY: "1" }));
  assert.throws(() => configFrom({ TYPING_LAG_BATCHES: "0" }));
  assert.throws(() => configFrom({ TYPING_LAG_BATCH_KEYS: "2.5" }));
  assert.throws(() => configFrom({ TYPING_LAG_KEY_MS: "Infinity" }));
  assert.throws(() => configFrom({ TYPING_LAG_DELTAS_PER_S: "abc" }));
});

test("última pregunta del historial, par o impar", () => {
  assert.equal(lastQuestion(120), 118);
  assert.equal(lastQuestion(121), 120);
  assert.equal(lastQuestion(2), 0);
  assert.equal(lastQuestion(3), 2);
});
