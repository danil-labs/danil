/**
 * La cola que guarda el motor, en el teléfono (`src/lib/engineQueue.ts`): qué se enseña, «mandar» y «Enviar de nuevo».
 *
 *   node --test apps/mobile/scripts/engine-queue.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Encolado } from "../../../packages/ui/src/lib/queue.ts";
import { dropQueued, engineQueueView, readEngineQueue, releaseQueue, resendQueued } from "../src/lib/engineQueue.ts";
import { resendKey } from "../../../packages/ui/src/lib/queue.ts";
import { type Host, HostError } from "../src/lib/hosts.ts";

const item = (id: string, extra: Partial<Encolado> = {}): Encolado => ({ id, text: `texto ${id}`, provider: "codex", model: "modelo", effort: null, permission_mode: "auto", attachments: [], ...extra });
const DISPATCHES = ["chat_queue_v1", "chat_queue_dispatch_v1"];
const free = { on: true, features: DISPATCHES, asking: false, running: false };

type Call = { command: string; args: Record<string, unknown> };
/** Un motor con su cola: guarda lo que se le manda y, con `marker`, devuelve una vez el lote a medio despachar. */
function machine(queue: Encolado[], answers: Record<string, (args: Record<string, unknown>) => unknown> = {}, extra: { cachedAt?: number; marker?: Encolado[] } = {}) {
  const calls: Call[] = [];
  let stored = queue, marker = extra.marker ?? [], woken = 0;
  const run: typeof answers = {
    load_queue: () => stored,
    save_queue: (args) => {
      const next = args.queued as Encolado[];
      stored = [...marker.filter((m) => !next.some((q) => q.id === m.id)), ...next];
      marker = [];
      return null;
    },
    send_message: () => "t",
    run_shell_command: () => ({ session: "t" }),
    ...answers,
  };
  const host = {
    id: "vm", label: "VM", power: () => "on", canAct: () => "now", features: () => DISPATCHES,
    wake: async () => { woken++; },
    call: async (command: string, _workspace: string | null, args: Record<string, unknown>) => {
      calls.push({ command, args });
      return { value: run[command]?.(args) ?? null, cachedAt: command === "load_queue" ? extra.cachedAt ?? null : null };
    },
  } as unknown as Host;
  return { calls, at: { host, workspace: "w", folder: "p", session: "t" }, saved: () => calls.filter((c) => c.command === "save_queue"), sent: () => calls.filter((c) => c.command === "send_message"), stored: () => stored.map((q) => q.id), woken: () => woken };
}
const commands = (calls: Call[]) => calls.map((c) => c.command).filter((c) => c !== "load_queue");

test("tras reiniciar el motor lo retenido se ve, con su razón y «mandar»", () => {
  const view = engineQueueView([item("a", { held: true })], free);
  assert.deepEqual([view.items.length, view.reason, view.sendable], [1, "motor", true]);
  // `held` ya dice que el motor la despacha, aunque aún no se sepa qué anuncia.
  assert.equal(engineQueueView([item("a", { held: true })], { ...free, features: [] }).reason, "motor");
});

test("lo que sale solo se ve sin botón; con una pregunta abierta tampoco se manda", () => {
  assert.deepEqual(engineQueueView([item("a")], free), { items: [item("a")], reason: null, sendable: false });
  const asked = engineQueueView([item("a", { held: true })], { ...free, asking: true });
  assert.deepEqual([asked.reason, asked.sendable], ["pregunta", false]);
});

test("solo queda algo que quizá salió: se ve, sin «mandar»", () => {
  const view = engineQueueView([item("a", { uncertain: true })], free);
  assert.deepEqual([view.items.length, view.sendable], [1, false]);
});

test("un motor encendido que no despacha su cola no enseña la de la ventana; apagada, se ofrece mandar", () => {
  assert.equal(engineQueueView([item("a")], { ...free, features: [] }).items.length, 0);
  const off = engineQueueView([item("a")], { ...free, on: false, features: [] });
  assert.deepEqual([off.reason, off.sendable], ["manual", true]);
});

test("«mandar» suelta la cola en el motor y no envía nada por su cuenta", async () => {
  const m = machine([]);
  await releaseQueue(m.at, [item("a", { held: true }), item("b", { held: true })], null, false);
  assert.deepEqual(m.calls, [{ command: "queue_resume", args: { project: "p", session: "t" } }]);
});

test("un «!» a la cabeza lo corre el teléfono con su lugar en la cola, y luego sale de ella", async () => {
  const queue = [item("a", { text: "!ls -la", held: true }), item("b", { held: true })];
  const m = machine(queue);
  await releaseQueue(m.at, queue, null, false);
  assert.deepEqual(commands(m.calls), ["run_shell_command", "save_queue"]);
  assert.deepEqual([m.calls[0].args.command, m.calls[0].args.queueId], ["ls -la", "a"]);
  assert.deepEqual((m.saved()[0].args.queued as Encolado[]).map((q) => q.id), ["b"]);
  // Con un turno en marcha no se corre encima: se suelta y espera.
  const busy = machine(queue);
  await releaseQueue(busy.at, queue, null, true);
  assert.deepEqual(commands(busy.calls), ["queue_resume"]);
});

const refuses = (key: string) => () => { throw new HostError("command_failed", { what: key, detail: null }); };

test("«Enviar de nuevo» manda otra clave, conserva menciones y remitente, y solo entonces quita el viejo", async () => {
  const mention = { task: "x" } as unknown as NonNullable<Encolado["task_mentions"]>[number];
  const old = item("a", { uncertain: true, task_mentions: [mention], agent: "revisor", hops: 1, attachments: ["/m/f.png"] });
  const m = machine([old, item("b", { held: true })]);
  await resendQueued(m.at, "a");
  assert.deepEqual(commands(m.calls), ["send_message", "save_queue"]);
  const sent = m.sent()[0].args;
  assert.notEqual(sent.clientMessageId, "a");
  assert.match(String(sent.clientMessageId), /^[A-Za-z0-9_-]{1,128}$/);
  assert.deepEqual([sent.prompt, sent.taskMentions, sent.fromAgent, sent.hops, sent.attachments, sent.permissionMode], ["texto a", [mention], "revisor", 1, ["/m/f.png"], "auto"]);
  assert.deepEqual([m.stored(), m.saved()[0].args.engineDispatch, m.saved()[0].args.known], [["b"], true, ["a", "b"]]);
});

test("si el motor no acepta el reenvío, el mensaje sigue en la cola y repetir lleva la misma clave", async () => {
  const m = machine([item("a", { uncertain: true })], { send_message: () => { throw new HostError("command_failed", "executor_session_admission_busy"); } });
  await assert.rejects(resendQueued(m.at, "a"));
  await assert.rejects(resendQueued(m.at, "a"));
  assert.equal(m.saved().length, 0);
  const keys = m.sent().map((c) => c.args.clientMessageId);
  assert.equal(new Set(keys).size, 1, "si el primero entró y se perdió la respuesta, el motor lo reconoce");
});

test("entró pero no se pudo quitar: no es un error, y repetir no lo duplica", async () => {
  let fails = true;
  const m = machine([item("a", { uncertain: true })], { save_queue: () => { if (fails) throw new HostError("machine_off", "VM"); return null; } });
  await resendQueued(m.at, "a");
  fails = false;
  await resendQueued(m.at, "a");
  assert.equal(new Set(m.sent().map((c) => c.args.clientMessageId)).size, 1);
});

test("el motor ya tenía el reenvío: se quita. No sabe si el reenvío salió: el siguiente lleva otra clave", async () => {
  const known = machine([item("a", { uncertain: true })], { send_message: refuses("chat.error.client_message_id_reused") });
  await resendQueued(known.at, "a");
  assert.deepEqual([known.sent().length, known.stored()], [1, []]);
  const lost = machine([item("a", { uncertain: true })], { send_message: (args) => (String(args.clientMessageId).startsWith("again-1-") ? refuses("chat.error.client_message_uncertain")() : "t") });
  await resendQueued(lost.at, "a");
  assert.deepEqual([lost.sent().length, new Set(lost.sent().map((c) => c.args.clientMessageId)).size, lost.stored()], [2, 2, []]);
});

test("otro texto es otro envío", () => {
  assert.notEqual(resendKey({ id: "a", text: "uno" }, 1), resendKey({ id: "a", text: "dos" }, 1));
  assert.ok(resendKey({ id: "x".repeat(128), text: "uno" }, 1).length <= 128);
});

test("si otra ventana ya lo resolvió no se manda; con una copia tampoco", async () => {
  const gone = machine([item("b")]);
  await resendQueued(gone.at, "a");
  assert.deepEqual([gone.woken(), gone.sent().length, gone.saved().length], [1, 0, 0]);
  const copy = machine([item("a", { uncertain: true })], {}, { cachedAt: 1000 });
  await assert.rejects(resendQueued(copy.at, "a"));
  assert.equal(copy.sent().length, 0);
});

test("motor cortado a medio despacho: el lote que devuelve el primer guardado se quita con el segundo", async () => {
  const old = item("a", { uncertain: true });
  const m = machine([old, item("b", { held: true })], {}, { marker: [old] });
  await resendQueued(m.at, "a");
  assert.deepEqual([m.sent().length, m.saved().length, m.stored()], [1, 2, ["b"]]);
});

test("quitar relee la cola: guarda lo que otra ventana añadió, y nunca escribe sobre una copia", async () => {
  let reads = 0;
  // La primera respuesta venía de una lectura anterior a la petición.
  const m = machine([], { load_queue: () => (++reads === 1 ? [item("a"), item("b")] : reads === 2 ? [item("a"), item("b"), item("nuevo")] : [item("b"), item("nuevo")]) });
  await dropQueued(m.at, "a");
  assert.deepEqual(m.saved().map((c) => (c.args.queued as Encolado[]).map((q) => q.id)), [["b", "nuevo"]]);
  const copy = machine([item("a")], {}, { cachedAt: 1000 });
  await assert.rejects(dropQueued(copy.at, "a"));
  assert.equal(copy.saved().length, 0);
});

test("una lectura que falla no vacía lo que se veía", async () => {
  const m = machine([], { load_queue: () => { throw new HostError("machine_off", "VM"); } });
  assert.equal(await readEngineQueue(m.at), null);
  assert.deepEqual(await readEngineQueue(machine([item("a")]).at), [item("a")]);
});
