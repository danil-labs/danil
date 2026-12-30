/**
 * Un envío a una subtarea que el motor rechaza después de guardarlo. El motor de mentira hace lo que hace el de verdad:
 * uno escribe el turno en la subtarea y luego rechaza; el otro rechaza sin escribir. Ninguno dice cuál es.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { statusOf } from "../../../../packages/ui/src/lib/status/index.ts";
import { gestoDeLaFila, mensajeDeFallo } from "../../../../packages/features/chat/src/model/failures.ts";
import type { OutboxEntry } from "../../../../packages/features/chat/src/model/outbox.ts";
import { createOutbox } from "../../../../packages/features/chat/src/queries/outbox.ts";
import { queueUnsent } from "../../../../packages/features/chat/src/queries/send-outbox.ts";
import { sendTurn, type SubtaskSend } from "../../../../packages/features/chat/src/queries/subtask-send.ts";
import type { PassStatus } from "../../../../packages/session/src/free-router-wait.ts";

const ROUTER = "danil-free/reflection/beam-free";
const NO_PASS = { what: "free_router.platform_required", detail: "free_router.platform_required" };
const BUSY = { what: { clave: "history.error.busy" } };
const ADMISSION = { code: "executor_session_admission_busy", detail: "executor_session_admission_busy" };
const keyOf = (error: unknown) => (error as { what?: { clave?: string } }).what?.clave;

/** `writesFirst`: guarda el turno antes de rechazarlo. `failures`: con qué rechaza cada intento, en orden. */
function subtask(writesFirst: boolean, failures: unknown[], options: { read?: "fails" | "offline"; asleep?: boolean } = {}) {
  const turns = [{ id: "u0", role: "user", text: "sí" }, { id: "a0", role: "assistant", text: "hecho" }];
  const log: string[] = [];
  let next = 1;
  const run = async () => {
    log.push("send");
    const failure = failures.shift();
    if (!failure || writesFirst) turns.push({ id: `u${next++}`, role: "user", text: "sí" });
    if (failure) throw failure;
    return "ok";
  };
  const send: SubtaskSend = {
    text: "sí ", afterTurn: "a0",
    read: async () => {
      log.push("read");
      if (options.read === "fails") throw { code: "machine_timeout" };
      return { turns, offline: options.read === "offline" ? { machine: "mac" } : null } as never;
    },
    ...(options.asleep ? { wake: async () => { log.push("wake"); } } : {}),
  };
  const ask = async (): Promise<PassStatus> => { log.push("pass"); return "accepted"; };
  return { run, send, ask, log, save: () => { turns.push({ id: "u9", role: "user", text: "sí" }); }, copies: () => turns.filter((turn) => turn.role === "user").length - 1 };
}

test("saved and then rejected: it is not sent again, and the notice offers no retry", async () => {
  for (const failure of [NO_PASS, BUSY, ADMISSION, { what: { clave: "surfaces.free_off" } }]) {
    const s = subtask(true, [failure]);
    const error = await sendTurn(ROUTER, s.ask, s.run, undefined, s.send).then(() => null, (e: unknown) => e);
    assert.equal(keyOf(error), "chat.subtask.saved");
    assert.deepEqual(s.log, ["send", "read"]);
    assert.equal(s.copies(), 1);
    const row = mensajeDeFallo(error);
    assert.equal(gestoDeLaFila({ meta: "fallo", ...row }, true), null);
    assert.equal(statusOf(error).retryable, false);
  }
});

test("rejected without saving: it waits for the pass and leaves once, with nothing declared by the engine", async () => {
  const s = subtask(false, [NO_PASS]);
  assert.equal(await sendTurn(ROUTER, s.ask, s.run, undefined, s.send), "ok");
  assert.deepEqual(s.log, ["send", "read", "pass", "send"]);
  assert.equal(s.copies(), 1);
  const other = subtask(false, [BUSY]);
  assert.equal(await sendTurn("opus", s.ask, other.run, undefined, other.send).catch((e: unknown) => e), BUSY, "the original rejection keeps its own handling");
});

test("the repeat is checked too: saved on the second try, there is no third", async () => {
  const s = subtask(false, [NO_PASS, NO_PASS]);
  let sends = 0;
  const run = async () => { if (++sends === 2) { await s.run().catch(() => {}); s.save(); throw NO_PASS; } return s.run(); };
  const error = await sendTurn(ROUTER, s.ask, run, undefined, s.send).catch((e: unknown) => e);
  assert.equal(keyOf(error), "chat.subtask.saved");
  assert.equal(sends, 2);
});

test("when the conversation cannot tell, the person is told and nothing is repeated", async () => {
  for (const read of ["fails", "offline"] as const) {
    const s = subtask(true, [NO_PASS], { read });
    const error = await sendTurn(ROUTER, s.ask, s.run, undefined, s.send).catch((e: unknown) => e);
    assert.equal(keyOf(error), "chat.subtask.unknown");
    assert.equal(s.log.filter((step) => step === "send").length, 1);
  }
  const lost = subtask(false, [NO_PASS]);
  assert.equal(keyOf(await sendTurn(ROUTER, lost.ask, lost.run, undefined, { ...lost.send, afterTurn: null }).catch((e: unknown) => e)), "chat.subtask.unknown", "an older equal message is not proof");
  const uncertain = subtask(true, [{ what: { clave: "chat.error.client_message_uncertain" } }]);
  assert.equal(keyOf(await sendTurn("opus", undefined, uncertain.run, undefined, uncertain.send).catch((e: unknown) => e)), "chat.subtask.unknown");
});

test("no answer, a key still on its way and a key already in are not rejections: they pass untouched", async () => {
  for (const failure of [{ what: "x", detail: "machine_timeout" }, { what: { clave: "chat.error.client_message_in_progress" } }, { code: "command_failed", detail: "chat.error.client_message_id_reused" }]) {
    const s = subtask(true, [failure]);
    assert.equal(await sendTurn("opus", undefined, s.run, undefined, s.send).catch((e: unknown) => e), failure);
    assert.deepEqual(s.log, ["send"]);
  }
});

test("with the machine off, it wakes and waits for the pass before sending", async () => {
  const s = subtask(true, [], { asleep: true });
  assert.equal(await sendTurn(ROUTER, s.ask, s.run, undefined, s.send), "ok");
  assert.deepEqual(s.log, ["wake", "pass", "send"]);
  const other = subtask(true, [], { asleep: true });
  await sendTurn("opus", other.ask, other.run, undefined, other.send);
  assert.deepEqual(other.log, ["send"], "only the Router needs a pass");
});

test("an ordinary task keeps its retry and never reads the conversation", async () => {
  const s = subtask(false, [NO_PASS]);
  assert.equal(await sendTurn(ROUTER, s.ask, s.run), "ok");
  assert.deepEqual(s.log, ["send", "pass", "send"]);
});

function outbox(s: ReturnType<typeof subtask>, state: "queued" | "unconfirmed" = "queued") {
  let saved: OutboxEntry[] = [];
  const reread: string[] = [];
  const box = createOutbox({
    storage: { read: () => structuredClone(saved), write: (rows) => { saved = structuredClone(rows); } },
    invoke: async <T>(command: string) => (command === "load_session" ? s.send.read() : s.run()) as Promise<T>,
    onDelivered: (row) => reread.push(row.id),
  });
  const threads = { outboxEnqueue: (row: object) => box.enqueue({ ...row, context: null, workspace: "w1" } as never), rejectOptimistic: () => {} };
  const error = state === "queued" ? { what: { clave: "shell.service.machine_off" }, detail: "machine_off" } : { what: "x", detail: "machine_timeout" };
  assert.equal(queueUnsent({ threads, marcarQuieta: () => {} }, { error, intento: { args: {}, machine: "mac", subtask: true }, abierta: "t1", respuestas: false, enviado: false, clientMessageId: "m1", proyecto: "p", clave: "t1", text: "sí", turnoPropio: { role: "user", text: "sí", inyectado: { tras: "a0" } } as never, entrando: [] }), true);
  return { box, reread, row: () => saved[0] };
}

test("the outbox does not repeat a busy rejection that was saved, nor lets the person repeat it blindly", async () => {
  const s = subtask(true, [BUSY, BUSY]);
  const o = outbox(s);
  await o.box.pump("mac", true);
  await o.box.pump("mac", true);
  assert.equal(o.row().state, "failed");
  assert.equal(o.row().noRetry, true);
  assert.deepEqual(o.reread, ["m1"], "the thread is read again to show it");
  o.box.retry("m1");
  assert.equal(o.row().state, "failed");
  assert.equal(s.copies(), 1);
  assert.equal(o.box.cancel("m1"), true);
});

test("the outbox still waits when nothing was saved, and stops when it cannot read an uncertain one", async () => {
  const waits = outbox(subtask(false, [BUSY]));
  await waits.box.pump("mac", true);
  assert.equal(waits.row().state, "queued");
  const s = subtask(false, []);
  s.send.read = async () => { throw { what: { clave: "history.error.unreadable" } }; };
  const blind = outbox(s, "unconfirmed");
  await blind.box.pump("mac", true);
  assert.equal(blind.row().noRetry, true);
  assert.deepEqual(s.log, []);
});
