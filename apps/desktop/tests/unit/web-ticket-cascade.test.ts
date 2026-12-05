import assert from "node:assert/strict";
import test from "node:test";
import { classifyTicketAdmissionFailure, type SocketLike } from "../../../../packages/features/machines/src/model/relay-frames.ts";
import { RelaySession } from "../../../../packages/features/machines/src/queries/relay.ts";
import { resolveWebWake } from "../../../../packages/features/machines/src/model/auto-wake.ts";
import { machinesClient, WAKE_RETRY_MAX_MS, WAKE_RETRY_MIN_MS, wakeRetryDelayMs } from "../../../../packages/platform-client/src/machines.ts";
import {
  AWAKE_SLICES,
  createUnauthorizedGuard,
  onAwakeSignals,
  throttleNotice,
  UNAUTHORIZED_BLOCKED,
  UNAUTHORIZED_REFRESH_COOLDOWN_MS,
} from "../../../../packages/shell/src/web/machine-signals.ts";

/**
 * PR-3: un `401` de ticket no desata una cascada de inventarios, un ticket con
 * URL ajena no se pide en bucle, `wake` nunca reintenta a 0 ms y despertar una
 * máquina emite cada aviso una sola vez.
 */


test("P0-1: un 401 relee el inventario una vez cada 30 s por contexto", () => {
  let clock = 1_000;
  const guard = createUnauthorizedGuard({ now: () => clock });
  assert.deepEqual(guard.hit("ctx_a"), { refresh: true, blocked: false }, "el primero relee");
  clock += 5_000;
  assert.deepEqual(guard.hit("ctx_a"), { refresh: false, blocked: false }, "dentro del enfriamiento no relee");
  assert.equal(guard.hit("ctx_b").refresh, true, "otro contexto lleva su propia cuenta");
  guard.recovered("ctx_a");
  clock += UNAUTHORIZED_REFRESH_COOLDOWN_MS;
  assert.deepEqual(guard.hit("ctx_a"), { refresh: true, blocked: false }, "pasado el enfriamiento relee otra vez");
});

test("P0-1: tres 401 seguidos sin un ticket bueno bloquean la sesión; uno bueno reinicia la racha", () => {
  let clock = 0;
  const guard = createUnauthorizedGuard({ now: () => clock });
  assert.equal(guard.hit("ctx").blocked, false);
  assert.equal(guard.hit("ctx").blocked, false);
  guard.recovered("ctx");
  assert.equal(guard.hit("ctx").blocked, false, "la recuperación pone la racha a cero");
  assert.equal(guard.hit("ctx").blocked, false);
  clock += 1;
  assert.equal(guard.hit("ctx").blocked, true, "el tercero seguido bloquea");
  assert.equal(guard.hit(undefined).blocked, false, "sin contexto es otra cuenta");
});

test("P0-1: la sesión de máquina deja de pedir tickets tras tres 401 y el inventario se relee una sola vez", async () => {
  let clock = 0;
  const guard = createUnauthorizedGuard({ now: () => clock });
  let tickets = 0;
  let refreshes = 0;
  // Lo mismo que `window.tsx`: cada 401 pasa por el guarda; bloqueado, se lanza `UNAUTHORIZED_BLOCKED`.
  const relay = new RelaySession(
    {
      endpoint: "wss://connect.danil.ai",
      computerId: "m1",
      random: () => 0,
      getAdmission: async () => {
        tickets += 1;
        const { refresh, blocked } = guard.hit("ctx");
        if (refresh) refreshes += 1;
        if (blocked) throw UNAUTHORIZED_BLOCKED;
        throw classifyTicketAdmissionFailure({ kind: "unauthorized" });
      },
    },
    () => ({ readyState: 0, close() {}, send() {} }) as unknown as SocketLike,
  );
  const originalSetTimeout = globalThis.setTimeout;
  // El backoff del relay corre al instante: lo que se mide es cuántos tickets pide, no cuánto espera.
  globalThis.setTimeout = ((fn: () => void) => originalSetTimeout(fn, 0)) as typeof setTimeout;
  try {
    relay.start();
    for (let i = 0; i < 40 && relay.blocked() === null; i++) {
      clock += 1_000;
      await new Promise((resolve) => originalSetTimeout(resolve, 5));
    }
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
  const settled = tickets;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(relay.blocked(), "machine_unreachable", "la sesión queda bloqueada");
  assert.equal(settled, 3, "pide tres tickets y para");
  assert.equal(tickets, settled, "no pide más tickets bloqueada");
  assert.equal(refreshes, 1, "un solo refresh de inventario en el enfriamiento");
  relay.close();
});

test("P0-1: un 401 al encender usa el guarda (onUnauthorized), no un refresh directo", async () => {
  let refreshes = 0, unauthorized = 0;
  await resolveWebWake({ permitted: true, wake: async () => ({ kind: "unauthorized" }), onRefresh: () => refreshes++, onUnauthorized: () => unauthorized++, onUnstartable: () => {} });
  assert.deepEqual({ refreshes, unauthorized }, { refreshes: 0, unauthorized: 1 });
});

test("P1-8: un ticket con una URL de relay ajena es un bloqueo definitivo, no un reintento", () => {
  assert.deepEqual(
    classifyTicketAdmissionFailure({ kind: "error", status: null, code: "invalid_admission_url" }),
    { kind: "blocked", code: "machine_unreachable", detail: "invalid_admission_url" },
  );
  let unstartable = 0;
  return resolveWebWake({ permitted: true, wake: async () => ({ kind: "error", status: null, code: "invalid_admission_url" }), onRefresh: () => {}, onUnstartable: () => unstartable++ })
    .then(() => assert.equal(unstartable, 1, "el despertador no vuelve a intentarlo solo"));
});

test("P1-2: el reintento de wake tiene piso de 1 s, crece con jitter hasta 10 s y respeta un Retry-After mayor", () => {
  assert.equal(wakeRetryDelayMs(0, 0, () => 0), WAKE_RETRY_MIN_MS, "Retry-After: 0 no es 0 ms");
  assert.equal(wakeRetryDelayMs(0, 0, () => 1), WAKE_RETRY_MIN_MS);
  assert.equal(wakeRetryDelayMs(2, 0, () => 1), 4_000);
  assert.equal(wakeRetryDelayMs(2, 0, () => 0), 2_000);
  assert.equal(wakeRetryDelayMs(20, 0, () => 1), WAKE_RETRY_MAX_MS, "tope de 10 s");
  assert.equal(wakeRetryDelayMs(20, 0, () => 0), WAKE_RETRY_MAX_MS / 2);
  assert.equal(wakeRetryDelayMs(0, 15_000, () => 0), 15_000, "un Retry-After mayor manda");
});

test("P1-2: wake con `503 machine_starting` y `Retry-After: 0` nunca duerme menos de 1 s", async () => {
  const waits: number[] = [];
  let calls = 0;
  const fetch = async () => {
    calls += 1;
    if (calls <= 4) return { status: 503, ok: false, headers: new Headers({ "retry-after": "0" }), json: async () => ({ code: "machine_starting" }) };
    return { status: 201, ok: true, headers: new Headers(), json: async () => ({ ticket: "t", url: "wss://connect.danil.ai/v1/machines/m1/session", protocol: "danil.machine-session.v1" }) };
  };
  const client = machinesClient({ endpoint: "https://edge.danil.ai/v1", fetch, sleep: async (ms) => { waits.push(ms); }, random: () => 1, now: () => 0 });
  const answer = await client.wake("m1");
  assert.equal(answer.kind, "ok");
  assert.equal(waits.length, 4);
  assert.ok(waits.every((ms) => ms >= WAKE_RETRY_MIN_MS), `waits ${waits.join(",")}`);
  assert.deepEqual(waits, [1_000, 2_000, 4_000, 8_000], "backoff exponencial");
});

test("P1-4/A9: despertar una máquina emite cada aviso una sola vez y delega `harness:machines`", () => {
  const target = new EventTarget();
  const previous = { window: globalThis.window, CustomEvent: globalThis.CustomEvent };
  Object.assign(globalThis, { window: target });
  const seen: Record<string, number> = {};
  for (const name of ["harness:workspace-name", "harness:service-resync", "harness:machines", "harness:machine-slices", "harness:workspace"]) {
    target.addEventListener(name, () => { seen[name] = (seen[name] ?? 0) + 1; });
  }
  try {
    onAwakeSignals();
  } finally {
    Object.assign(globalThis, previous);
  }
  assert.deepEqual(seen, { "harness:workspace-name": 1, "harness:machine-slices": 1, "harness:service-resync": 1 });
  assert.deepEqual([...AWAKE_SLICES], ["workspaces", "projects", "sessions", "attention", "mentions"]);
});

test("P1-3: los avisos de cambio de máquinas se juntan (microtarea y ventana de 10 s) y el último siempre sale", async () => {
  let clock = 0;
  let runs = 0;
  const timers: { fn: () => void; at: number }[] = [];
  const notice = throttleNotice(() => runs++, { now: () => clock, windowMs: 10_000, later: (fn, ms) => timers.push({ fn, at: clock + ms }) - 1, cancel: () => {} });
  for (let i = 0; i < 5; i++) notice.schedule();
  await Promise.resolve();
  assert.equal(runs, 1, "una ráfaga en el mismo turno es un aviso");
  clock += 1_000;
  for (let i = 0; i < 5; i++) notice.schedule();
  await Promise.resolve();
  assert.equal(runs, 1, "dentro de la ventana no sale otro al momento");
  assert.equal(timers.length, 1, "queda uno solo programado");
  clock = timers[0].at;
  timers[0].fn();
  assert.equal(runs, 2, "el último cambio se avisa al cerrar la ventana");
  notice.stop();
  clock += 20_000;
  notice.schedule();
  await Promise.resolve();
  assert.equal(runs, 2, "cerrada la ventana web, no avisa más");
});
