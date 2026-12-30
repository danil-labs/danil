import assert from "node:assert/strict";
import test from "node:test";
import type { Session } from "../../../../packages/features/chat/src/index.ts";
import { deliveredIn } from "../../../../packages/features/chat/src/model/delivered.ts";
import { nextFor, recover, SENDING_LEASE, type OutboxEntry } from "../../../../packages/features/chat/src/model/outbox.ts";
import { createOutbox, type NewOutboxEntry } from "../../../../packages/features/chat/src/queries/outbox.ts";
import { queueUnsent, type SendAttempt, withdrawNotice } from "../../../../packages/features/chat/src/queries/send-outbox.ts";

const machineOff = { what: { clave: "shell.service.machine_off" }, detail: "machine_off" };
const timeout = { what: "Sin respuesta", detail: "machine_timeout" };

function memory(initial: unknown = []) {
  let saved: unknown = structuredClone(initial);
  return { read: () => structuredClone(saved), write: (entries: OutboxEntry[]) => { saved = structuredClone(entries); }, saved: () => saved as OutboxEntry[] };
}

const entry = (id: string, task = "t1", machine = "mac", text = `texto ${id}`): NewOutboxEntry => ({
  id, context: "org_a", workspace: "w1", machine, project: "p", task, text, afterTurn: "a0",
  args: { provider: "claude", project: "p", session: task, prompt: text, model: "opus", effort: "high", permissionMode: "plan", clientMessageId: id },
});

function harness(options: { storage?: ReturnType<typeof memory>; send?: (args: Record<string, unknown>, headers: Record<string, string>) => unknown; turns?: () => Session["turns"]; now?: () => number } = {}) {
  const storage = options.storage ?? memory();
  const sent: { args: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const reads: string[] = [];
  const delivered: string[] = [];
  let clock = 1_000;
  const outbox = createOutbox({
    storage, now: options.now ?? (() => clock),
    invoke: async <T>(command: string, args?: Record<string, unknown>, opts?: { headers: Record<string, string> }) => {
      if (command === "load_session") {
        reads.push(String(args?.id));
        return { id: args?.id, turns: options.turns?.() ?? [] } as T;
      }
      sent.push({ args: args ?? {}, headers: opts?.headers ?? {} });
      return (options.send ? await options.send(args ?? {}, opts?.headers ?? {}) : "ok") as T;
    },
    onDelivered: (row) => delivered.push(row.id),
  });
  return { outbox, storage, sent, reads, delivered, advance: (ms: number) => { clock += ms; } };
}

test("queued messages persist with the mode and model they were written with", () => {
  const h = harness();
  h.outbox.enqueue(entry("m1"));
  const [row] = h.storage.saved();
  assert.equal(row.state, "queued");
  assert.equal(row.args.permissionMode, "plan");
  assert.equal(row.args.model, "opus");
  assert.equal(row.args.clientMessageId, "m1");
  assert.equal(h.outbox.has("t1"), true);
  h.outbox.enqueue(entry("m1"));
  assert.equal(h.storage.saved().length, 1, "the same key is queued once");
});

test("on reconnect they leave in order, each once, with its key and its machine's route", async () => {
  const h = harness();
  h.outbox.enqueue(entry("m1"));
  h.outbox.enqueue(entry("m2", "t2"));
  h.outbox.enqueue(entry("m3"));
  h.outbox.enqueue(entry("n1", "t9", "nube"));
  await Promise.all([h.outbox.pump("mac"), h.outbox.pump("mac")]);
  assert.deepEqual(h.sent.map((s) => s.args.clientMessageId), ["m1", "m2", "m3"]);
  assert.deepEqual(h.sent[0].headers, { "x-danil-workspace": "w1", "x-danil-machine": "mac", "x-danil-context": "org_a" });
  assert.deepEqual(h.delivered, ["m1", "m2", "m3"]);
  assert.deepEqual(h.storage.saved().map((row) => row.id), ["n1"], "another machine's message waits for its machine");
  await h.outbox.pump("mac");
  assert.equal(h.sent.length, 3, "nothing is sent twice");
});

test("each step is saved before the call: queued, then sending, then gone", async () => {
  const states: string[] = [];
  const storage = memory();
  const h = harness({ storage, send: () => { states.push(storage.saved()[0].state); return "ok"; } });
  h.outbox.enqueue(entry("m1"));
  await h.outbox.pump("mac");
  assert.deepEqual(states, ["sending"]);
  assert.deepEqual(storage.saved(), []);
});

test("an off machine keeps the message queued and pauses before retrying", async () => {
  let off = true;
  const h = harness({ send: () => { if (off) throw machineOff; return "ok"; } });
  h.outbox.enqueue(entry("m1"));
  await h.outbox.pump("mac");
  assert.equal(h.storage.saved()[0].state, "queued", "refused before sending: it never arrived");
  await h.outbox.pump("mac");
  assert.equal(h.sent.length, 1, "waits out the pause");
  off = false;
  h.outbox.reachable("mac");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(h.delivered, ["m1"], "a live read from the machine sends at once");
});

test("an ambiguous failure is not resent before the task's history is checked", async () => {
  let turns: Session["turns"] = [{ id: "a0", role: "agent", text: "antes" }] as Session["turns"];
  let fail = true;
  const h = harness({ turns: () => turns, send: () => { if (fail) throw timeout; return "ok"; } });
  h.outbox.enqueue(entry("m1", "t1", "mac", "hola"));
  await h.outbox.pump("mac");
  assert.equal(h.storage.saved()[0].state, "unconfirmed");
  turns = [...turns, { id: "u1", role: "user", text: "hola" }] as Session["turns"];
  fail = false;
  await h.outbox.pump("mac", true);
  assert.equal(h.sent.length, 1, "it had arrived: not sent again");
  assert.deepEqual(h.reads, ["t1"]);
  assert.deepEqual(h.delivered, ["m1"]);
});

test("a message that did not arrive goes again with the same key", async () => {
  let fail = true;
  const h = harness({ turns: () => [], send: () => { if (fail) throw timeout; return "ok"; } });
  h.outbox.enqueue({ ...entry("m1"), uncertain: true });
  fail = true;
  await h.outbox.pump("mac");
  fail = false;
  await h.outbox.pump("mac", true);
  assert.deepEqual(h.sent.map((s) => s.args.clientMessageId), ["m1", "m1"]);
  assert.deepEqual(h.sent[0].args, h.sent[1].args, "identical arguments: the engine deduplicates by key");
});

test("cancel removes a pending message but not one already on its way", async () => {
  let finish: (value: unknown) => void = () => {};
  const h = harness({ send: () => new Promise((resolve) => { finish = resolve; }) });
  h.outbox.enqueue(entry("m1"));
  h.outbox.enqueue(entry("m2"));
  const running = h.outbox.pump("mac");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(h.outbox.cancel("m1"), false, "on its way");
  assert.equal(h.outbox.cancel("m2"), true);
  finish("ok");
  await running;
  assert.deepEqual(h.sent.map((s) => s.args.clientMessageId), ["m1"]);
  assert.deepEqual(h.storage.saved(), []);
});

test("a refused message holds back its task's later ones until retried or cancelled", async () => {
  let refuse = true;
  const h = harness({ send: (args) => { if (refuse && args.clientMessageId === "m1") throw { what: "El modelo ya no existe", detail: "model_missing" }; return "ok"; } });
  h.outbox.enqueue(entry("m1"));
  h.outbox.enqueue(entry("m2"));
  h.outbox.enqueue(entry("x1", "t2"));
  await h.outbox.pump("mac");
  assert.deepEqual(h.storage.saved().map((row) => [row.id, row.state]), [["m1", "failed"], ["m2", "queued"]]);
  assert.ok(h.storage.saved()[0].error);
  assert.deepEqual(h.delivered, ["x1"], "another task keeps going");
  refuse = false;
  h.outbox.retry("m1");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(h.delivered, ["x1", "m1", "m2"]);
});

test("a reused key means it already arrived; a busy task keeps it queued", async () => {
  const h = harness({ send: (args) => {
    if (args.clientMessageId === "m1") throw { what: { clave: "chat.error.client_message_id_reused" }, detail: "" };
    throw { what: { clave: "history.error.busy" }, detail: "" };
  } });
  h.outbox.enqueue(entry("m1"));
  h.outbox.enqueue(entry("m2"));
  await h.outbox.pump("mac");
  assert.deepEqual(h.delivered, ["m1"]);
  assert.deepEqual(h.storage.saved().map((row) => row.state), ["queued"]);
});

test("a task the engine finds busy is not a failure: the message waits and leaves with the same key", async () => {
  const refusals: unknown[] = [
    "executor_session_admission_busy",
    { code: "command_failed", detail: "executor_session_admission_busy" },
    { what: "executor_session_admission_busy", detail: "" },
    { what: { clave: "chat.error.client_message_in_progress" }, detail: "" },
  ];
  for (const refusal of refusals) {
    let busy = true;
    const h = harness({ send: () => { if (busy) throw refusal; return "ok"; } });
    h.outbox.enqueue(entry("m1"));
    await h.outbox.pump("mac");
    assert.equal(h.outbox.of("t1")[0]?.state, "queued", JSON.stringify(refusal));
    assert.equal(h.outbox.of("t1")[0]?.error, null);
    busy = false;
    h.advance(60_000);
    await h.outbox.pump("mac");
    assert.deepEqual(h.sent.map((call) => call.args.clientMessageId), ["m1", "m1"]);
    assert.equal(h.outbox.has("t1"), false);
  }
});

test("a busy task does not hold back the others of its machine", async () => {
  const h = harness({ send: (args) => { if (args.session === "t1") throw "executor_session_admission_busy"; return "ok"; } });
  h.outbox.enqueue(entry("m1", "t1"));
  h.outbox.enqueue(entry("m2", "t2"));
  await h.outbox.pump("mac");
  assert.deepEqual(h.delivered, ["m2"]);
  h.outbox.reachable("mac");
  await h.outbox.pump("mac");
  assert.equal(h.sent.length, 2, "and it is not hammered while it waits");
});

test("after a restart the queue is still there, and what was on its way is checked before it goes again", async () => {
  const storage = memory();
  const first = harness({ storage });
  first.outbox.enqueue(entry("m1", "t1", "mac", "hola"));
  first.outbox.enqueue(entry("m2"));
  const [head, ...rest] = storage.saved();
  storage.write([{ ...head, state: "sending", sendingAt: 1_000 }, ...rest]);
  const second = harness({ storage, now: () => 1_000 + SENDING_LEASE, turns: () => [{ id: "u1", role: "user", text: "hola" }] as Session["turns"] });
  assert.equal(second.outbox.entries()[0].state, "unconfirmed");
  await second.outbox.pump("mac");
  assert.deepEqual(second.reads, ["t1"]);
  assert.deepEqual(second.sent.map((s) => s.args.clientMessageId), ["m2"], "m1 had arrived; only m2 is sent");
  assert.deepEqual(storage.saved(), []);
});

test("model rules: heads per task, another window's send lease and delivery after the anchor", () => {
  const row = (id: string, task: string, seq: number, extra: Partial<OutboxEntry> = {}) =>
    ({ ...entry(id, task), seq, createdAt: 0, state: "queued", attempts: 1, sendingAt: null, error: null, ...extra }) as OutboxEntry;
  assert.equal(nextFor([row("b", "t1", 2), row("a", "t1", 1)], "mac", 0)?.id, "a");
  assert.equal(nextFor([row("a", "t1", 1, { state: "sending", sendingAt: 0 })], "mac", 10), null, "another window is sending it");
  assert.equal(recover([row("a", "t1", 1, { state: "sending", sendingAt: 0 })], SENDING_LEASE)[0].state, "unconfirmed");
  const turns = [{ id: "u0", role: "user", text: "hola" }, { id: "a0", role: "agent", text: "ok" }] as Session["turns"];
  assert.equal(deliveredIn({ text: "hola", afterTurn: "a0" }, turns), false, "the same words before the anchor are an older message");
  assert.equal(deliveredIn({ text: "hola", afterTurn: "a0" }, [...turns, { id: "u1", role: "user", text: "hola" }] as Session["turns"]), true);
});

function sendFailure(error: unknown, intento: SendAttempt | null) {
  const queued: unknown[] = [];
  const rejected: unknown[] = [];
  const quiet: string[] = [];
  const turnoPropio = { role: "user" as const, text: "hola", inyectado: { tras: "a0" } };
  const threads = {
    rejectOptimistic: (...a: unknown[]) => { rejected.push(a); },
    outboxEnqueue: (row: unknown) => { queued.push(row); return row; },
  };
  const result = queueUnsent({ threads, marcarQuieta: (session) => { quiet.push(session); } },
    { error, intento, abierta: "t1", respuestas: false, enviado: false, clientMessageId: "k1", proyecto: "p", clave: "t1", text: "hola", turnoPropio, entrando: [] });
  return { result, queued, rejected, quiet };
}

test("sending to an unreachable machine queues the message instead of failing", () => {
  const args = { prompt: "hola", permissionMode: "plan", model: "opus", clientMessageId: "k1" };
  const sent = sendFailure(timeout, { args, machine: "mac" });
  assert.equal(sent.result, true, "the composer is cleared like a sent message");
  assert.deepEqual(sent.queued, [{ id: "k1", machine: "mac", project: "p", task: "t1", text: "hola", args, afterTurn: "a0", uncertain: true }]);
  assert.equal(sent.rejected.length, 1, "the optimistic bubble gives way to the pending row");
  assert.deepEqual(sent.quiet, ["t1"], "the task is not left spinning");
  const refused = sendFailure({ what: "Sin crédito", detail: "credits" }, { args, machine: "mac" });
  assert.equal(refused.result, false);
  assert.equal(refused.queued.length, 0, "a real refusal is shown, not queued");
  const early = sendFailure(machineOff, null);
  assert.equal(early.queued.length, 0, "if nothing was about to be sent (attachments, handover) there is nothing to queue");
});

test("a notice that really failed leaves no trace in the thread: its card tells it and offers to repeat it", () => {
  const rejected: unknown[][] = [];
  const quiet: string[] = [];
  const turnoPropio = { role: "user" as const, text: "Rechacé la acción" };
  const threads = { rejectOptimistic: (...a: unknown[]) => { rejected.push(a); } };
  const state = { abierta: "t1", clave: "t1", turnoPropio, entrando: [] };
  assert.equal(withdrawNotice({ threads, marcarQuieta: (id) => { quiet.push(id); } }, { ...state, waitsTurn: true }), true, "the error goes to the card");
  assert.deepEqual(rejected, [["t1", [turnoPropio]]], "the bubble is withdrawn, so no red row stays after a retry");
  assert.deepEqual(quiet, ["t1"], "the task is not marked as failed");
  assert.equal(withdrawNotice({ threads, marcarQuieta: () => assert.fail() }, state), false, "what a person typed keeps its row with «Retry»");
  assert.equal(rejected.length, 1);
});

test("a notice that lands as a turn starts waits too: the machine sends that refusal flat, with its key in `message_key`", () => {
  const wire = (detail: string, message_key: string) => ({ action: "retry", code: "command_failed", detail, message_key, status_class: "error" });
  const args = { prompt: "Rechacé la acción", clientMessageId: "approval-x-reject" };
  const turnoPropio = { role: "user" as const, text: "Rechacé la acción", inyectado: { tras: null } };
  const queue = (error: unknown, waitsTurn: boolean) => {
    const queued: { id: string; uncertain?: boolean }[] = [];
    const threads = { rejectOptimistic: () => {}, outboxEnqueue: (row: { id: string; uncertain?: boolean }) => { queued.push(row); return row; } };
    const waits = queueUnsent({ threads, marcarQuieta: () => {} }, { error, intento: { args, machine: "vm" }, abierta: "t1", respuestas: false, enviado: false, waitsTurn, clientMessageId: "approval-x-reject", proyecto: "p", clave: "t1", text: args.prompt, turnoPropio, entrando: [] });
    return { waits, queued };
  };
  for (const error of [wire("history.error.busy", "history.error.busy"), wire("executor_session_admission_busy", "cli.error.command_failed")]) {
    const { waits, queued } = queue(error, true);
    assert.equal(waits, true, error.detail);
    assert.deepEqual(queued.map((row) => [row.id, row.uncertain]), [["approval-x-reject", false]], "same key, and nothing was saved on the machine");
  }
  assert.equal(queue(wire("history.error.busy", "history.error.busy"), false).waits, false, "what a person typed goes to the task's own queue instead");
  assert.equal(queue(wire("executor_other_failure", "cli.error.command_failed"), true).waits, false, "a real failure is told on the card");
});
