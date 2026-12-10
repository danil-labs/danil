import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { CSRF_TTL_MS, clearCsrfCache } from "../src/csrf-cache.ts";
import { edgeIdentity, edgeTransport, warmEdgeCsrf } from "../src/edge.ts";

const ORIGIN = "https://edge.test";
beforeEach(() => clearCsrfCache());

type Call = { url: string; method: string; csrf: string | null; key: string | null };
/** Un borde de mentira: cada `GET identity/csrf` da un token nuevo; las escrituras responden según `reply`. */
function edge(reply: (n: number, csrf: string | null) => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const calls: Call[] = [];
  let tokens = 0;
  let writes = 0;
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", csrf: headers.get("X-CSRF-Token"), key: headers.get("Idempotency-Key") });
    if (url.endsWith("/v1/identity/csrf")) return Response.json({ csrf_token: `t${++tokens}` });
    return reply(++writes, headers.get("X-CSRF-Token"));
  }) as typeof fetch;
  const csrfGets = () => calls.filter((c) => c.url.endsWith("/v1/identity/csrf")).length;
  const sent = () => calls.filter((c) => !c.url.endsWith("/v1/identity/csrf"));
  return { fetcher, calls, csrfGets, sent, transport: edgeTransport({ origin: ORIGIN, timeoutMs: 5_000 }, fetcher) };
}
const problem = (status: number, code: string) => Response.json({ code }, { status, headers: { "content-type": "application/problem+json" } });
const post = (t: ReturnType<typeof edge>["transport"], key = "k1", body?: BodyInit) => t.mutation("things", { headers: { "Idempotency-Key": key }, body });

test("mutaciones concurrentes piden un solo token", async () => {
  const e = edge();
  await Promise.all([post(e.transport, "a"), post(e.transport, "b"), post(e.transport, "c")]);
  assert.equal(e.csrfGets(), 1);
  assert.equal(e.sent().length, 3);
});

test("el token se reutiliza dentro del TTL y se pide otro al vencer", async () => {
  const e = edge();
  await post(e.transport);
  await post(e.transport);
  assert.equal(e.csrfGets(), 1);
  assert.equal(CSRF_TTL_MS, 300_000);
});

test("el TTL vence con un reloj inyectado", async () => {
  const { csrfToken } = await import("../src/csrf-cache.ts");
  let t = 1_000;
  let n = 0;
  const load = async () => `x${++n}`;
  assert.equal(await csrfToken(ORIGIN, { load, now: () => t }), "x1");
  t += CSRF_TTL_MS - 1;
  assert.equal(await csrfToken(ORIGIN, { load, now: () => t }), "x1");
  t += 1;
  assert.equal(await csrfToken(ORIGIN, { load, now: () => t }), "x2");
});

test("clearCsrfCache, un 401 y logout() invalidan el caché", async () => {
  const e = edge((n) => (n === 3 ? problem(401, "unauthenticated") : Response.json({})));
  await post(e.transport);
  clearCsrfCache(ORIGIN);
  await post(e.transport);
  assert.equal(e.csrfGets(), 2);
  await assert.rejects(post(e.transport), { status: 401 });
  await post(e.transport);
  assert.equal(e.csrfGets(), 3);
  await edgeIdentity(e.transport, ORIGIN).logout();
  await post(e.transport);
  assert.equal(e.csrfGets(), 4);
});

test("403 csrf_failed pide un token nuevo y reintenta con la misma Idempotency-Key", async () => {
  const e = edge((n) => (n === 1 ? problem(403, "csrf_failed") : Response.json({ ok: true })));
  const res = await post(e.transport, "same", "{}");
  assert.equal(res.status, 200);
  assert.equal(e.csrfGets(), 2);
  assert.deepEqual(e.sent().map((c) => [c.csrf, c.key]), [["t1", "same"], ["t2", "same"]]);
});

test("un segundo csrf_failed no se reintenta otra vez", async () => {
  const e = edge(() => problem(403, "csrf_failed"));
  await assert.rejects(post(e.transport), { status: 403, code: "csrf_failed" });
  assert.equal(e.sent().length, 2);
});

test("otro 403 o un ReadableStream no se reintentan", async () => {
  const other = edge(() => problem(403, "forbidden"));
  await assert.rejects(post(other.transport), { status: 403 });
  assert.equal(other.sent().length, 1);
  clearCsrfCache();
  const stream = edge(() => problem(403, "csrf_failed"));
  const body = new ReadableStream({ start: (c) => (c.enqueue(new Uint8Array([1])), c.close()) });
  await assert.rejects(stream.transport.mutation("things", { method: "POST", body, duplex: "half" } as RequestInit), { status: 403 });
  assert.equal(stream.sent().length, 1);
  assert.equal(stream.csrfGets(), 1);
});

test("warmEdgeCsrf precarga el token para que la mutación siguiente no pague GET /v1/identity/csrf", async () => {
  const e = edge();
  await warmEdgeCsrf(ORIGIN, e.transport);
  const res = await post(e.transport, "warm-1", "{}");
  assert.equal(res.status, 200);
  assert.equal(e.csrfGets(), 1);
  assert.equal(e.sent()[0]?.csrf, "t1");
});

test("warmEdgeCsrf y mutation concurrentes comparten una sola petición CSRF (singleflight)", async () => {
  let csrfReads = 0;
  let releaseCsrf!: () => void;
  const gate = new Promise<void>((resolve) => { releaseCsrf = resolve; });
  const sentCsrf: (string | null)[] = [];
  const transport = edgeTransport({ origin: ORIGIN, timeoutMs: 5_000 }, (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/v1/identity/csrf")) {
      csrfReads += 1;
      await gate;
      return Response.json({ csrf_token: "t-shared" });
    }
    sentCsrf.push(new Headers(init?.headers).get("X-CSRF-Token"));
    return Response.json({ ok: true });
  }) as typeof fetch);

  const warming = warmEdgeCsrf(ORIGIN, transport);
  const writing = post(transport, "conc-1", "{}");
  releaseCsrf();
  await Promise.all([warming, writing]);
  assert.equal(csrfReads, 1);
  assert.deepEqual(sentCsrf, ["t-shared"]);
});

test("un fallo transitorio en warmEdgeCsrf no envenena la caché y la siguiente mutación reintenta", async () => {
  let attempt = 0;
  const sentCsrf: (string | null)[] = [];
  const transport = edgeTransport({ origin: ORIGIN, timeoutMs: 5_000 }, (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/v1/identity/csrf")) {
      attempt += 1;
      if (attempt === 1) return new Response(null, { status: 503 });
      return Response.json({ csrf_token: "t-recovered" });
    }
    sentCsrf.push(new Headers(init?.headers).get("X-CSRF-Token"));
    return Response.json({ ok: true });
  }) as typeof fetch);

  await warmEdgeCsrf(ORIGIN, transport);
  const res = await post(transport, "retry-1", "{}");
  assert.equal(res.status, 200);
  assert.equal(attempt, 2);
  assert.deepEqual(sentCsrf, ["t-recovered"]);
});
