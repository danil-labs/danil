/**
 * `subscribeMessagingEvents`: un 404 o un 501 es «aún no» y se reintenta solo (regla 10);
 * 401 y 403 detienen y avisan; la red y los 5xx reintentan con backoff y jitter; la cancelación
 * corta al instante, también a mitad de una espera.
 *
 *   node --test packages/platform-client/test/messaging-events.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_SSE_RETRY,
  sseRetryDelayMs,
  subscribeMessagingEvents,
  type PluginSseEvent,
  type SseStopReason,
} from "../src/messaging-proxy.ts";

const FAST = { baseMs: 2, capMs: 8, unavailableBaseMs: 2, unavailableCapMs: 8 };
const ORIGIN = "https://edge.test";

const stream = (text: string) =>
  new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close(); } }), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });

/** Un `fetch` que contesta en orden y luego deja la última conexión abierta hasta que se cancele. */
function scripted(replies: Array<() => Response | Promise<Response>>) {
  const calls: { url: string; headers: Record<string, string>; signal: AbortSignal }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const signal = init.signal as AbortSignal;
    calls.push({ url, headers: init.headers as Record<string, string>, signal });
    const next = replies[calls.length - 1];
    if (next) return next();
    return new Promise<Response>((_, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
    });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

const until = async (cond: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timeout esperando la condición");
    await new Promise((r) => setTimeout(r, 2));
  }
};

for (const status of [404, 501]) {
  test(`un ${status} no detiene: reintenta solo y entrega cuando el endpoint aparece`, async () => {
    const events: PluginSseEvent[] = [];
    const stops: SseStopReason[] = [];
    const { fetcher, calls } = scripted([
      () => new Response(null, { status }),
      () => new Response(null, { status }),
      () => stream('id: 7\nevent: message\ndata: {"type":"conversation.updated"}\n\n'),
    ]);
    const stop = subscribeMessagingEvents({ origin: ORIGIN, fetcher, retry: FAST, onEvent: (e) => events.push(e), onStop: (r) => stops.push(r) });
    await until(() => events.length === 1);
    assert.equal(events[0].id, "7");
    assert.deepEqual(events[0].data, { type: "conversation.updated" });
    assert.ok(calls.length >= 3);
    assert.deepEqual(stops, []);
    // Tras el corte del stream reconecta con el cursor.
    await until(() => calls.length >= 4);
    assert.equal(calls[3].headers["Last-Event-ID"], "7");
    stop();
  });
}

test("401 y 403 detienen para siempre y lo avisan", async () => {
  for (const status of [401, 403] as const) {
    const stops: SseStopReason[] = [];
    const { fetcher, calls } = scripted([() => new Response(null, { status })]);
    subscribeMessagingEvents({ origin: ORIGIN, fetcher, retry: FAST, onEvent: () => {}, onStop: (r) => stops.push(r) });
    await until(() => stops.length === 1);
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(stops, [{ status }]);
    assert.equal(calls.length, 1);
  }
});

test("un 5xx y un error de red se reintentan y se recuperan", async () => {
  const events: PluginSseEvent[] = [];
  const { fetcher, calls } = scripted([
    () => new Response("boom", { status: 503 }),
    () => { throw new TypeError("fetch failed"); },
    () => stream("data: hola\n\n"),
  ]);
  const stop = subscribeMessagingEvents({ origin: ORIGIN, fetcher, retry: FAST, workspaceId: "42", onEvent: (e) => events.push(e) });
  await until(() => events.length === 1);
  assert.equal(events[0].data, "hola");
  assert.equal(calls[0].headers["X-Danil-Workspace"], "42");
  assert.ok(calls.length >= 3);
  stop();
});

test("cancelar con AbortSignal corta la conexión abierta y no reconecta", async () => {
  const { fetcher, calls } = scripted([]);
  const outer = new AbortController();
  subscribeMessagingEvents({ origin: ORIGIN, fetcher, retry: FAST, signal: outer.signal, onEvent: () => {} });
  await until(() => calls.length === 1);
  outer.abort();
  assert.equal(calls[0].signal.aborted, true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls.length, 1);
});

test("cancelar a mitad de la espera de un 404 no vuelve a pedir", async () => {
  const { fetcher, calls } = scripted([() => new Response(null, { status: 404 })]);
  const outer = new AbortController();
  subscribeMessagingEvents({
    origin: ORIGIN, fetcher, signal: outer.signal, onEvent: () => {},
    retry: { ...FAST, unavailableBaseMs: 60_000, unavailableCapMs: 60_000 },
  });
  await until(() => calls.length === 1);
  const started = Date.now();
  outer.abort();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls.length, 1);
  assert.ok(Date.now() - started < 1000);
});

test("una señal ya cancelada no abre nada; la función devuelta también cancela", async () => {
  const first = scripted([]);
  const done = new AbortController();
  done.abort();
  subscribeMessagingEvents({ origin: ORIGIN, fetcher: first.fetcher, signal: done.signal, onEvent: () => {} });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(first.calls.length, 0);

  const second = scripted([]);
  const stop = subscribeMessagingEvents({ origin: ORIGIN, fetcher: second.fetcher, retry: FAST, onEvent: () => {} });
  await until(() => second.calls.length === 1);
  stop();
  assert.equal(second.calls[0].signal.aborted, true);
});

test("backoff exponencial con jitter y techo", () => {
  const { unavailableBaseMs: base, unavailableCapMs: cap } = DEFAULT_SSE_RETRY;
  assert.equal(sseRetryDelayMs(0, base, cap, () => 0), base / 2);
  assert.equal(sseRetryDelayMs(0, base, cap, () => 1), base);
  assert.equal(sseRetryDelayMs(2, base, cap, () => 1), base * 4);
  for (const attempt of [10, 50, 1_000]) {
    const delay = sseRetryDelayMs(attempt, base, cap, Math.random);
    assert.ok(delay >= cap / 2 && delay <= cap, String(delay));
  }
  assert.equal(sseRetryDelayMs(-3, 1000, 30_000, () => 0), 500);
  assert.ok(DEFAULT_SSE_RETRY.capMs <= 30_000 && DEFAULT_SSE_RETRY.unavailableCapMs <= 120_000);
});
