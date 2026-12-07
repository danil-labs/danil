import assert from "node:assert/strict";
import test from "node:test";
import { classifyTicketAdmissionFailure, type SocketLike } from "../../../../packages/features/machines/src/model/relay-frames.ts";
import { RelaySession } from "../../../../packages/features/machines/src/queries/relay.ts";
import {
  AWAKE_SLICES,
  createUnauthorizedGuard,
  onAwakeSignals,
  throttleNotice,
  UNAUTHORIZED_BLOCKED,
} from "../../../../packages/shell/src/web/machine-signals.ts";

/**
 * PR-3: un `401` de ticket no desata una cascada de inventarios, un ticket con
 * URL ajena no se pide en bucle, `wake` nunca reintenta a 0 ms y despertar una
 * máquina emite cada aviso una sola vez.
 */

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
