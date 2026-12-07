// Calculador puro del gate de typing lag (`typing-lag.mjs`): percentiles, mediana de tandas, caracteres perdidos y
// umbrales. Sin navegador ni red, para probarlo solo (`node --test scripts/verify-front/typing-lag-stats.test.mjs`).

/** Umbrales por omisión del plan (danil-workspace `docs/plans/2026-12-07-rendimiento-desk-y-web-3-olas.md`, 3D). */
export const DEFAULT_THRESHOLDS = Object.freeze({
  p50: 20,
  p95: 45,
  delta_p95: 25,
  p99: 80,
  long_tasks_over_120ms: 0,
  dropped_chars: 0,
});

/** La variable de entorno de cada umbral. */
export const THRESHOLD_ENV = Object.freeze({
  p50: "TYPING_LAG_MAX_P50_MS",
  p95: "TYPING_LAG_MAX_P95_MS",
  delta_p95: "TYPING_LAG_MAX_DELTA_P95_MS",
  p99: "TYPING_LAG_MAX_P99_MS",
  long_tasks_over_120ms: "TYPING_LAG_MAX_LONG_TASKS",
  dropped_chars: "TYPING_LAG_MAX_DROPPED_CHARS",
});

/** Los umbrales con lo que traiga el entorno; un valor que no es número finito se rechaza en vez de ignorarse. */
export function thresholdsFrom(env = process.env) {
  const out = { ...DEFAULT_THRESHOLDS };
  for (const [key, name] of Object.entries(THRESHOLD_ENV)) {
    if (env[name] === undefined || env[name] === "") continue;
    const value = Number(env[name]);
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name}=${env[name]} no es un número >= 0`);
    out[key] = value;
  }
  return out;
}

/** Percentil por rango más cercano (sin interpolar): el valor de la muestra que deja `p`% por debajo o igual. */
export function percentile(samples, p) {
  if (!samples.length) return NaN;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

export function median(values) {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Longitud de la subsecuencia común más larga (las tandas son de ~100 caracteres: la tabla cuadrada basta). */
export function lcsLength(a, b) {
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) row[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1]);
    prev = row;
  }
  return prev[b.length];
}

/**
 * Lo que el composer perdió o desordenó frente a lo tecleado: `lost` son teclas que no quedaron, `extra` son caracteres
 * fuera de su orden o de más. `dropped` es la suma; `0` solo si el valor es exactamente lo tecleado.
 */
export function droppedChars(expected, actual) {
  if (expected === actual) return { lost: 0, extra: 0, dropped: 0 };
  const common = lcsLength(expected, actual);
  const lost = expected.length - common;
  const extra = actual.length - common;
  // Mismo multiconjunto en otro orden también es falla: la LCS lo deja en > 0.
  return { lost, extra, dropped: Math.max(1, lost + extra) };
}

const round = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

/** Resumen de una tanda: latencias en ms, long tasks en ms y lo esperado frente a lo que quedó en el composer. */
export function summarizeBatch({ latencies, longTasks, expected, actual }) {
  const { lost, extra, dropped } = droppedChars(expected, actual);
  return {
    keys: latencies.length,
    p50: round(percentile(latencies, 50)),
    p95: round(percentile(latencies, 95)),
    p99: round(percentile(latencies, 99)),
    max: round(Math.max(...latencies)),
    long_tasks: longTasks.length,
    long_tasks_over_120ms: longTasks.filter((ms) => ms > 120).length,
    longest_task_ms: round(longTasks.length ? Math.max(...longTasks) : 0),
    lost_chars: lost,
    extra_chars: extra,
    dropped_chars: dropped,
  };
}

/**
 * La mediana de las tandas bajo carga contra la tanda de referencia sin streaming. Los conteos (long tasks, caracteres)
 * suman todas las tandas: una sola tecla perdida o una sola long task en cualquier tanda ya cuenta.
 */
export function aggregate(idle, batches) {
  const med = (key) => round(median(batches.map((b) => b[key])));
  const sum = (key) => batches.reduce((n, b) => n + b[key], 0);
  const p95 = med("p95");
  return {
    p50: med("p50"),
    p95,
    p99: med("p99"),
    p95_idle: idle.p95,
    delta_p95: round(p95 - idle.p95),
    long_tasks_over_120ms: sum("long_tasks_over_120ms"),
    dropped_chars: sum("dropped_chars"),
  };
}

/** Las métricas que pasan su umbral (`<=`; los conteos también son máximos). */
export function evaluate(metrics, thresholds) {
  return Object.keys(DEFAULT_THRESHOLDS).map((key) => {
    const value = metrics[key];
    const limit = thresholds[key];
    return { key, value, limit, ok: Number.isFinite(value) && value <= limit };
  });
}
