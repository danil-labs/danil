/**
 * `pendingStarts` protege un turno recién enviado sin dejar «Preparando…» colgado para siempre
 * cuando se pierde `started`/`done` o cuando `started` llega antes de que regrese `send_message`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createPendingStarts } from "../../../../packages/features/chat/src/model/pendingStarts.ts";

function fakeClock(start = 1_000) {
  let time = start;
  const timers: { at: number; fn: () => void; cancelled: boolean }[] = [];
  return {
    now: () => time,
    schedule: (fn: () => void, ms: number) => {
      const entry = { at: time + ms, fn, cancelled: false };
      timers.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
    advance(ms: number) {
      time += ms;
      for (const entry of [...timers]) {
        if (!entry.cancelled && entry.at <= time) {
          entry.cancelled = true;
          entry.fn();
        }
      }
    },
    activeTimers: () => timers.filter((entry) => !entry.cancelled).length,
  };
}

test("un envío en vuelo (`begin`) no vence mientras despierta la VM, y tras `accept` caduca y dispara `onExpire`", () => {
  const clock = fakeClock();
  const expired: string[] = [];
  const pending = createPendingStarts({ graceMs: 20_000, now: clock.now, schedule: clock.schedule, onExpire: (id) => expired.push(id) });

  const token = pending.begin("s1");
  clock.advance(60_000);
  assert.equal(pending.isProtected("s1"), true, "mientras el RPC sigue en vuelo no caduca");
  assert.deepEqual(expired, []);

  assert.equal(pending.accept("s1", token), true);
  clock.advance(19_999);
  assert.equal(pending.isProtected("s1"), true);
  assert.deepEqual(expired, []);

  clock.advance(1);
  assert.equal(pending.isProtected("s1"), false, "pasada la ventana de gracia, `reconcileActiveTurns` puede asentarlo");
  assert.deepEqual(expired, ["s1"]);
  assert.equal(clock.activeTimers(), 0);
});

test("si `started` llega mientras `send_message` sigue en vuelo, `accept` no vuelve a bloquear la sesión", () => {
  const clock = fakeClock();
  const expired: string[] = [];
  const pending = createPendingStarts({ graceMs: 20_000, now: clock.now, schedule: clock.schedule, onExpire: (id) => expired.push(id) });

  const token = pending.begin("s1");
  assert.equal(pending.confirm("s1"), true, "devuelve true para marcar `lanzadoAqui`");
  assert.equal(pending.isProtected("s1"), false);

  // `send_message` resuelve después de que ya llegó `started`.
  assert.equal(pending.accept("s1", token), false);
  assert.equal(pending.isProtected("s1"), false);
  assert.equal(clock.activeTimers(), 0);
  clock.advance(30_000);
  assert.deepEqual(expired, []);
});

test("en una tarea nueva (`!abierta`), `started` recibido antes de volver `send_message` evita re-armar `pendingStarts`", () => {
  const clock = fakeClock();
  const pending = createPendingStarts({ graceMs: 20_000, now: clock.now, schedule: clock.schedule });

  // El motor creó `s_new` y emitió `started` antes de que volviera el RPC.
  assert.equal(pending.confirm("s_new"), false);
  assert.equal(pending.accept("s_new", Symbol()), false);
  assert.equal(pending.isProtected("s_new"), false);
  assert.equal(clock.activeTimers(), 0);
});

test("`confirm` y `clear` cancelan el timer; `clearAccepted` limpia aceptados tras reinicio del motor sin soltar envíos en vuelo", () => {
  const clock = fakeClock();
  const expired: string[] = [];
  const pending = createPendingStarts({ graceMs: 20_000, now: clock.now, schedule: clock.schedule, onExpire: (id) => expired.push(id) });

  const t1 = pending.begin("s1");
  pending.accept("s1", t1);
  const t2 = pending.begin("s2");
  pending.accept("s2", t2);
  pending.begin("s_sending");

  assert.equal(pending.confirm("s1"), true);
  assert.equal(pending.isProtected("s1"), false);

  pending.clearAccepted();
  assert.equal(pending.isProtected("s2"), false, "aceptado antes del reinicio se suelta para reconciliar");
  assert.equal(pending.isProtected("s_sending"), true, "envío todavía en vuelo se conserva hasta que termine o falle");

  clock.advance(30_000);
  assert.deepEqual(expired, []);
  assert.equal(clock.activeTimers(), 0);
});

test("`cancelToken` solo borra su propio intento fallido y no pisa un envío posterior", () => {
  const clock = fakeClock();
  const pending = createPendingStarts({ graceMs: 20_000, now: clock.now, schedule: clock.schedule });

  const first = pending.begin("s1");
  const second = pending.begin("s1");
  pending.cancelToken("s1", first);
  assert.equal(pending.isProtected("s1"), true);
  pending.cancelToken("s1", second);
  assert.equal(pending.isProtected("s1"), false);
});
