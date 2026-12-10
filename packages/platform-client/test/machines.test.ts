import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { test } from "node:test";
import { listComputers, type Fetch } from "../src/api.ts";
import { powerOf } from "../src/machine.ts";
import { machinesClient, machineToComputer, WAKE_RETRY_MAX_MS, WAKE_RETRY_MIN_MS, wakeRetryDelayMs } from "../src/machines.ts";

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };

/** Un borde de mentira: contesta por `METHOD ruta`, la última respuesta de cada ruta se repite. */
function edge(routes: Record<string, { status: number; body?: unknown; headers?: Record<string, string> }[]>) {
  const calls: Call[] = [];
  const seen: Record<string, number> = {};
  const fetch: Fetch = async (url, init) => {
    const target = new URL(url);
    const path = target.pathname.replace(/^\/v1/, "") + target.search;
    const key = `${init?.method ?? "GET"} ${path}`;
    calls.push({ url, method: init?.method ?? "GET", headers: init?.headers ?? {}, body: init?.body });
    const list = routes[key] ?? [{ status: 404 }];
    const r = list[Math.min(seen[key] ?? 0, list.length - 1)];
    seen[key] = (seen[key] ?? 0) + 1;
    return { status: r.status, ok: r.status < 400, headers: new Headers(r.headers), json: async () => r.body ?? null };
  };
  return { fetch, calls };
}

const machine = { machine_id: "cmp_1", name: "Nube IA", state: "running", connection: "connected", organization_id: "org_1", person_id: "user_1" };
const client = (fetch: Fetch, extra = {}) => machinesClient({ endpoint: "https://edge.danil.ai/v1", getToken: async () => "tok", fetch, sleep: async () => {}, ...extra });

test("lista por /v1/machines con Bearer y entrega filas para las pantallas de flota", async () => {
  const { fetch, calls } = edge({ "GET /machines": [{ status: 200, body: { items: [machine, { ...machine, machine_id: "cmp_2", state: "stopped", connection: "disconnected" }], next_cursor: null } }] });
  const answer = await client(fetch).list();
  assert.equal(answer.kind, "ok");
  if (answer.kind !== "ok") return;
  assert.equal(calls[0].url, "https://edge.danil.ai/v1/machines");
  assert.equal(calls[0].headers.authorization, "Bearer tok");
  const rows = answer.value.map(machineToComputer);
  assert.deepEqual(rows.map((r) => [r.computer_id, r.state, powerOf(r.state)]), [["cmp_1", "online", "on"], ["cmp_2", "stopped", "off"]]);
});

test("kind: la personal se lista junto a la de la organización y no se ofrece despertarla", async () => {
  const mac = { ...machine, machine_id: "cmp_mac", name: "MacBook", state: "stopped", connection: "disconnected", kind: "personal" };
  const { fetch } = edge({ "GET /machines": [{ status: 200, body: { items: [{ ...machine, kind: "organization" }, mac], next_cursor: null } }] });
  const answer = await client(fetch).list();
  assert.equal(answer.kind, "ok");
  if (answer.kind !== "ok") return;
  assert.deepEqual(answer.value.map((m) => [m.machine_id, m.kind]), [["cmp_1", "organization"], ["cmp_mac", "personal"]]);
  assert.equal(machineToComputer(mac).wakeable, false);
  // Sin kind o con uno desconocido cuenta como de organización.
  assert.equal(machineToComputer({ ...mac, kind: undefined }).wakeable, true);
  assert.equal(machineToComputer({ ...mac, kind: "shared" }).wakeable, true);
  // `machine-provisioning` devuelve `hosted | connected`; se normalizan a `organization | personal`.
  const hosted = machineToComputer({ ...machine, machine_id: "cmp_vm", state: "stopped", connection: "disconnected", kind: "hosted", person_id: null });
  assert.equal(hosted.kind, "organization");
  assert.equal(hosted.wakeable, true);
  const connected = machineToComputer({ ...machine, machine_id: "cmp_conn", state: "running", connection: "connected", kind: "connected", person_id: "user_1" });
  assert.equal(connected.kind, "personal");
  assert.equal(connected.wakeable, false);
});

test("start: 202 con operación y sondeo hasta succeeded, con Idempotency-Key", async () => {
  const op = (status: string) => ({ operation: { operation_id: "op_1", kind: "machine.start", status, created_at: "t" } });
  const { fetch, calls } = edge({
    "POST /machines/cmp_1/start": [{ status: 202, headers: { Location: "/v1/operations/op_1", "Retry-After": "2" }, body: { ...op("pending"), machine: { ...machine, state: "starting" } } }],
    "GET /operations/op_1": [{ status: 200, body: op("pending") }, { status: 200, body: op("mystery") }, { status: 200, body: op("running") }, { status: 200, body: op("succeeded") }],
    "GET /machines/cmp_1": [{ status: 200, body: machine }],
  });
  const answer = await client(fetch).start("cmp_1");
  assert.equal(answer.kind, "ok");
  if (answer.kind === "ok") assert.equal(answer.value.state, "running");
  const post = calls.find((c) => c.method === "POST")!;
  assert.ok(post.headers["Idempotency-Key"]);
  assert.equal(post.body, "{}");
  assert.equal(calls.filter((c) => c.url.endsWith("/operations/op_1")).length, 4);
});

test("start: failed devuelve el código; not_remotely_startable llega como error con código", async () => {
  const failed = edge({
    "POST /machines/cmp_1/start": [{ status: 202, headers: { Location: "/v1/operations/op_2" }, body: { operation: { operation_id: "op_2", status: "pending" }, machine } }],
    "GET /operations/op_2": [{ status: 200, body: { operation: { operation_id: "op_2", status: "failed", error: { code: "provider_error" } } } }],
  });
  assert.deepEqual(await client(failed.fetch).start("cmp_1"), { kind: "error", status: null, code: "provider_error" });
  const no = edge({ "POST /machines/cmp_1/start": [{ status: 409, body: { code: "not_remotely_startable" } }] });
  assert.deepEqual(await client(no.fetch).start("cmp_1"), { kind: "error", status: 409, code: "not_remotely_startable" });
});

test("start: el sondeo se rinde en el plazo y no queda colgado", async () => {
  let clock = 0;
  const { fetch } = edge({
    "POST /machines/cmp_1/start": [{ status: 202, headers: { Location: "/v1/operations/op_3" }, body: { operation: { operation_id: "op_3", status: "pending" }, machine } }],
    "GET /operations/op_3": [{ status: 200, body: { operation: { operation_id: "op_3", status: "pending" } } }],
  });
  const answer = await client(fetch, { now: () => clock, sleep: async (ms: number) => void (clock += ms) }).start("cmp_1");
  assert.deepEqual(answer, { kind: "error", status: null, code: "operation_timeout" });
});

const ticket = (url: string) => ({ status: 201, body: { ticket: "t1", url, expires_at: "a", session_expires_at: "b" } });

test("ticket: valida wss, origen y ruta antes de entregarlo; sale con subprotocolo ticket.*", async () => {
  const good = edge({ "POST /machines/cmp_1/tickets": [ticket("wss://connect.danil.ai/v1/machines/cmp_1/session")] });
  const admission = await client(good.fetch).admission("cmp_1");
  assert.equal(admission.kind, "ok");
  if (admission.kind === "ok") assert.deepEqual(admission.value, { url: "wss://connect.danil.ai/v1/machines/cmp_1/session", ticket: "t1", session_expires_at: "b", expires_at: "a" });
  for (const bad of [
    "https://machines.danil.ai/v1/machines/cmp_1/session",
    "wss://evil.example/v1/machines/cmp_1/session",
    "wss://machines.danil.ai/v1/machines/cmp_2/session",
    "wss://machines.danil.ai/v1/machines/cmp_1/session?x=1",
    "wss://u:p@machines.danil.ai/v1/machines/cmp_1/session",
    "ws://machines.danil.ai/v1/machines/cmp_1/session",
  ]) {
    const answer = await client(edge({ "POST /machines/cmp_1/tickets": [ticket(bad)] }).fetch).admission("cmp_1");
    assert.deepEqual(answer, { kind: "error", status: null, code: "invalid_admission_url" }, bad);
  }
});

test("thrown HTTP statuses and raw responses preserve unavailable, auth and problem codes", async () => {
  for (const status of [404, 501, 401, 429, 503]) {
    for (const thrown of [true, false]) {
      const api = machinesClient({ endpoint: 'https://edge.danil.ai/v1', transport: {
        call: async () => { if (thrown) throw { status, code: 'problem_code', retryAfter: '3' }; return Response.json({ code: 'problem_code' }, { status, headers: { 'Retry-After': '3' } }); },
        mutation: async () => { throw Error('unused'); },
      } });
      const answer = await api.list();
      assert.equal(answer.kind, status === 404 || status === 501 ? 'unavailable' : status === 401 ? 'unauthorized' : 'error');
      if (answer.kind === 'error') assert.equal(answer.code, 'problem_code');
    }
  }
});

test("start refuses external or absent Location and never substitutes an accepted stale machine after a failed read", async () => {
  for (const location of [undefined, 'https://evil.test/v1/operations/op', '/v1/machines/operations/op']) {
    let calls = 0;
    const api = machinesClient({ endpoint: 'https://edge.danil.ai/v1', transport: {
      mutation: async () => Response.json({ operation: { operation_id: 'op', status: 'pending' }, machine }, { status: 202, headers: location ? { Location: location } : {} }),
      call: async () => { calls++; return Response.json(machine); },
    } });
    assert.equal((await api.start('cmp_1')).kind, 'error');
    assert.equal(calls, 0);
  }
  const api = machinesClient({ endpoint: 'https://edge.danil.ai/v1', transport: {
    mutation: async () => Response.json({ operation: { operation_id: 'op', status: 'succeeded' }, machine: { ...machine, state: 'starting' } }, { status: 202 }),
    call: async () => new Response(null, { status: 404 }),
  } });
  assert.equal((await api.start('cmp_1')).kind, 'missing');
});

test("an unknown state or absent connection never makes a machine connectable or startable", () => {
  assert.equal(machineToComputer({ machine_id: 'opaque', state: 'running' }).state, 'offline');
  assert.equal(machineToComputer({ ...machine, state: 'future' }).state, 'unknown');
  assert.equal(machineToComputer({ ...machine, state: 'future' }).wakeable, false);
});

// Ejemplos de los contratos mvp-v1 (terminus-workspace#35); sin el directorio, la prueba se omite.
const EXAMPLES = process.env.MVP_CONTRACTS ?? "/home/alejandro/danil/mvp/contracts/mvp-v1/examples/machines";
const example = (name: string) => JSON.parse(readFileSync(`${EXAMPLES}/${name}`, "utf8"));
const withExamples = existsSync(EXAMPLES) ? test : test.skip;

withExamples("contrato: los ejemplos de mvp-v1 los entiende el módulo", async () => {
  const origins = ["wss://connect.danil.ai"];
  assert.equal(machineToComputer(example("get.200.json")).state, "online");
  assert.equal(machineToComputer(example("start.202.json").machine).state, "starting");
  for (const file of ["list.200.json", "list.200.empty.json"]) assert.equal((await client(edge({ "GET /machines": [{ status: 200, body: example(file) }] }).fetch).list()).kind, "ok", file);
  assert.equal((await client(edge({ "GET /machines": [{ status: 501, body: example("not_implemented.501.json") }] }).fetch).list()).kind, "unavailable");
  assert.equal((await client(edge({ "GET /machines": [{ status: 401, body: example("invalid_session.401.json") }] }).fetch).list()).kind, "unauthorized");
  const id = "cmp_01JD6Z8K2M3N4P5Q6R7S8T9V0W";
  const issued = await client(edge({ [`POST /machines/${id}/tickets`]: [{ status: 201, body: example("tickets.201.json") }] }).fetch, { relayOrigins: origins }).admission(id);
  assert.equal(issued.kind === "ok" && issued.value.protocol, "danil.machine-session.v1");
  for (const [file, status, code] of [["tickets.409.machine_unreachable.json", 409, "machine_unreachable"], ["tickets.409.ticket_already_issued.json", 409, "ticket_already_issued"], ["tickets.503.invalid_relay_origin.json", 503, "invalid_relay_origin"]] as const) {
    assert.deepEqual(await client(edge({ "POST /machines/cmp_1/tickets": [{ status, body: example(file) }] }).fetch).admission("cmp_1"), { kind: "error", status, code });
  }
  assert.deepEqual(await client(edge({ "POST /machines/cmp_1/start": [{ status: 409, body: example("start.409.not_remotely_startable.json") }] }).fetch).start("cmp_1"), { kind: "error", status: 409, code: "not_remotely_startable" });
  const failed = edge({
    "POST /machines/cmp_1/start": [{ status: 202, headers: { Location: "/v1/operations/op_01JD7Q3W4E5R6T7Y8U9I0O1P2A" }, body: example("start.202.json") }],
    "GET /operations/op_01JD7Q3W4E5R6T7Y8U9I0O1P2A": [{ status: 200, body: example("operation.200.failed.json") }],
  });
  assert.deepEqual(await client(failed.fetch).start("cmp_1"), { kind: "error", status: null, code: "provider_unavailable" });
});

test("la máquina de la organización se puede encender aunque se haya listado encendida: wakeable es «VM administrada», no «apagada ahora»", () => {
  // Listada encendida y apagada después por inactividad con la ventana abierta: la flota la enciende sin esperar otra lista.
  for (const state of ["running", "starting", "stopping", "stopped"]) assert.equal(machineToComputer({ ...machine, state }).wakeable, true, state);
  assert.equal(machineToComputer({ ...machine, state: "running", kind: "personal" }).wakeable, false);
  for (const state of ["reserved", "deleting", "deleted", "suspended", "future"]) assert.equal(machineToComputer({ ...machine, state }).wakeable, false, state);
});

test("wake reuses Idempotency-Key across 503 machine_starting and returns the validated admission ticket", async () => {
  const { fetch, calls } = edge({
    "POST /machines/cmp_1/tickets": [
      { status: 503, headers: { "Retry-After": "1" }, body: { code: "machine_starting" } },
      { status: 201, body: { ticket: "t_wake", url: "wss://connect.danil.ai/v1/machines/cmp_1/session", protocol: "danil.machine-session.v1", session_expires_at: "2099-01-01T00:00:00Z" } },
    ],
  });
  const answer = await client(fetch).wake("cmp_1");
  assert.equal(answer.kind, "ok");
  if (answer.kind === "ok") {
    assert.deepEqual(answer.value, {
      url: "wss://connect.danil.ai/v1/machines/cmp_1/session",
      ticket: "t_wake",
      protocol: "danil.machine-session.v1",
      session_expires_at: "2099-01-01T00:00:00Z",
    });
  }
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body, '{"wake":true}');
  assert.equal(calls[1].body, '{"wake":true}');
  assert.equal(calls[0].headers["Idempotency-Key"], calls[1].headers["Idempotency-Key"]);

  const badOrigin = edge({
    "POST /machines/cmp_1/tickets": [{ status: 201, body: { ticket: "t_bad", url: "wss://evil.example/v1/machines/cmp_1/session" } }],
  });
  assert.deepEqual(await client(badOrigin.fetch).wake("cmp_1"), { kind: "error", status: null, code: "invalid_admission_url" });
});

test("túnel: registra, pide un ticket https y cierra; 404/501 es «aún no» y un 404 al cerrar ya está cerrado", async () => {
  const { fetch, calls } = edge({
    "POST /machines/cmp_1/tunnels": [{ status: 201, body: { tunnel_id: "tun_a", preview_url: "https://tun-a.preview.danil.ai/", expires_at: "2026-12-02T00:00:00Z" } }],
    "POST /machines/cmp_1/tunnels/tun_a/ticket": [{ status: 201, body: { url: "https://tun-a.preview.danil.ai/__danil_auth?ticket=t1" } }],
    "DELETE /machines/cmp_1/tunnels/tun_a": [{ status: 404 }],
  });
  const c = client(fetch);
  const opened = await c.openTunnel("cmp_1", { tunnel_id: "tun_a", port: 3000 });
  assert.deepEqual(opened, { kind: "ok", value: { tunnel_id: "tun_a", preview_url: "https://tun-a.preview.danil.ai/", expires_at: "2026-12-02T00:00:00Z" } });
  assert.equal(JSON.parse(calls[0].body ?? "{}").port, 3000);
  assert.deepEqual(await c.tunnelTicket("cmp_1", "tun_a"), { kind: "ok", value: { url: "https://tun-a.preview.danil.ai/__danil_auth?ticket=t1" } });
  assert.deepEqual(await c.closeTunnel("cmp_1", "tun_a"), { kind: "ok", value: true });

  const old = edge({ "POST /machines/cmp_1/tunnels": [{ status: 501 }] });
  assert.equal((await client(old.fetch).openTunnel("cmp_1", { tunnel_id: "tun_a", port: 3000 })).kind, "unavailable");
  const missing = edge({});
  assert.equal((await client(missing.fetch).tunnelTicket("cmp_1", "tun_a")).kind, "unavailable");
});

test("túnel: un ticket que no es https absoluto no sale del cliente", async () => {
  for (const url of ["/__danil_auth?ticket=t", "http://x.danil.ai/?ticket=t", "javascript:alert(1)", "https://u:p@x.danil.ai/"]) {
    const { fetch } = edge({ "POST /machines/cmp_1/tunnels/tun_a/ticket": [{ status: 200, body: { url } }] });
    const answer = await client(fetch).tunnelTicket("cmp_1", "tun_a");
    assert.equal(answer.kind, "error", url);
  }
});

test("admission con allowOffline envía {\"allow_offline\":true} y suspended mapea a estado suspended/off", async () => {
  const { fetch, calls } = edge({ "POST /machines/cmp_1/tickets": [ticket("wss://connect.danil.ai/v1/machines/cmp_1/session")] });
  const answer = await client(fetch).admission("cmp_1", { allowOffline: true });
  assert.equal(answer.kind, "ok");
  assert.equal(calls[0].body, '{"allow_offline":true}');

  const suspended = machineToComputer({ ...machine, state: "suspended", connection: "disconnected" });
  assert.equal(suspended.state, "suspended");
  assert.equal(powerOf(suspended.state), "off");
});

test("remove: DELETE /machines/{id}; 204 es hecho y un 403 no", async () => {
  const { fetch, calls } = edge({ "DELETE /machines/mch_old": [{ status: 204 }] });
  assert.deepEqual(await client(fetch).remove("mch_old"), { kind: "ok", value: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "DELETE");

  const forbidden = edge({ "DELETE /machines/mch_old": [{ status: 403, body: { code: "forbidden" } }] });
  assert.notEqual((await client(forbidden.fetch).remove("mch_old")).kind, "ok");
});

test("wakeRetryDelayMs no suma más de 2 s de backoff sobre el arranque de la VM", () => {
  assert.equal(WAKE_RETRY_MIN_MS, 1_000);
  assert.equal(WAKE_RETRY_MAX_MS, 2_000);
  for (let attempt = 0; attempt <= 10; attempt += 1) {
    const low = wakeRetryDelayMs(attempt, 0, () => 0);
    const high = wakeRetryDelayMs(attempt, 0, () => 1);
    assert.ok(low >= 1_000 && low <= 2_000, `attempt ${attempt} low=${low}`);
    assert.ok(high >= 1_000 && high <= 2_000, `attempt ${attempt} high=${high}`);
  }
  assert.equal(wakeRetryDelayMs(5, 4_000, () => 1), 4_000, "respeta un Retry-After explícito mayor del servidor");
});

test("wake aborts Retry-After sleep immediately when signal fires without issuing another ticket request", async () => {
  const { fetch, calls } = edge({
    "POST /machines/cmp_1/tickets": [
      { status: 503, headers: { "Retry-After": "10" }, body: { code: "machine_starting" } },
      { status: 201, body: { ticket: "t_late", url: "wss://connect.danil.ai/v1/machines/cmp_1/session" } },
    ],
  });
  const ac = new AbortController();
  const c = machinesClient({ endpoint: "https://edge.danil.ai/v1", fetch, random: () => 0 });
  const startedAt = Date.now();
  const pending = c.wake("cmp_1", { signal: ac.signal });
  await new Promise((r) => setTimeout(r, 15));
  ac.abort();
  const answer = await pending;
  assert.deepEqual(answer, { kind: "error", status: null, code: "aborted" });
  assert.equal(calls.length, 1, "no debe lanzar un segundo POST /tickets tras abortar");
  assert.ok(Date.now() - startedAt < 500, "debe cancelar el sleep inmediatamente al recibir abort");
});

test("wake propagates AbortSignal to config.transport.mutation and returns aborted if aborted during response.json()", async () => {
  // 1. Danil Web usa `config.transport.mutation`: debe recibir `init.signal` y abortar en vuelo.
  let seenSignal: AbortSignal | null | undefined;
  const transport1 = {
    call: async () => new Response("{}", { status: 200 }),
    mutation: (_path: string, init?: RequestInit) => {
      seenSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      });
    },
  };
  const ac1 = new AbortController();
  const c1 = machinesClient({ endpoint: "https://edge.danil.ai/v1", transport: transport1, random: () => 0 });
  const p1 = c1.wake("cmp_1", { signal: ac1.signal });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(seenSignal, ac1.signal, "transport.mutation debe recibir el AbortSignal");
  ac1.abort();
  assert.deepEqual(await p1, { kind: "error", status: null, code: "aborted" });

  // 2. Carrera post-respuesta: si `signal` se aborta mientras `response.json()` resuelve, devuelve `aborted` y nunca `ok`.
  const ac2 = new AbortController();
  const transport2 = {
    call: async () => new Response("{}", { status: 200 }),
    mutation: async () => ({
      status: 201,
      ok: true,
      headers: new Headers(),
      json: async () => {
        ac2.abort();
        return { ticket: "t_race", url: "wss://connect.danil.ai/v1/machines/cmp_1/session" };
      },
    }) as unknown as Response,
  };
  const c2 = machinesClient({ endpoint: "https://edge.danil.ai/v1", transport: transport2, random: () => 0 });
  assert.deepEqual(await c2.wake("cmp_1", { signal: ac2.signal }), { kind: "error", status: null, code: "aborted" });
});
