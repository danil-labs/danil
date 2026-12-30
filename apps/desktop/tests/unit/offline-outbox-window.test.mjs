/**
 * La salida en la ventana real: un mensaje a una tarea cuya máquina no contesta
 * no falla; queda «Pendiente de enviar» al pie del hilo, la caja se vacía, y al
 * volver la máquina sale una vez, con la misma clave y el mismo modo.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { HOME, open, openTask, row, until, write } from "../helpers/desktop-account.mjs";
import { sleep } from "../helpers/jsdom-app.mjs";

const MACHINE_OFF = { what: { clave: "shell.service.machine_off" }, detail: "machine_off" };

test("a message to an unreachable task waits as pending and leaves once when its machine answers", async () => {
  let reachable = false;
  const sent = [];
  const turns = [{ role: "user", id: "u1", text: "hola" }, { role: "agent", id: "a1", text: "respuesta vieja", duration_ms: 10 }];
  const { app, doc } = await open("offline-outbox", { computers: [HOME], extra: {
    list_live_sessions: () => [{ ...row("t1", "Primera"), turns: turns.length }],
    load_session: () => ({ id: "t1", provider: "codex", turns: [...turns] }),
    send_message: (args) => {
      sent.push(args);
      if (!reachable) throw MACHINE_OFF;
      if (!turns.some((turn) => turn.text === args.prompt)) turns.push({ role: "user", id: "u2", text: args.prompt });
      return "t1";
    },
  } });
  const pending = () => doc.querySelector("[data-outbox-entry]");
  try {
    assert.ok(await until(() => doc.querySelector('[data-sesion="t1"]')));
    await openTask(app, "t1");
    assert.ok(await until(() => doc.querySelector("[data-chat-thread]")?.textContent.includes("respuesta vieja")));

    await write(app, "para cuando vuelva");
    assert.ok(await until(() => pending()?.textContent.includes("para cuando vuelva")), "the message waits at the foot of the thread");
    assert.match(pending().textContent, /Pendiente de enviar/);
    assert.ok(pending().querySelector("[data-outbox-cancel]"), "with its cancel action");
    assert.equal(doc.querySelector("textarea")?.value, "", "the composer is cleared as if it had gone");
    assert.equal(doc.body.textContent.includes("No se pudo enviar"), false, "no failure is shown");

    reachable = true;
    app.w.dispatchEvent(new app.w.Event("online"));
    assert.ok(await until(() => sent.length === 2 && !pending()), "it leaves when the machine answers");
    assert.equal(sent[1].clientMessageId, sent[0].clientMessageId, "with the same key");
    assert.equal(sent[1].permissionMode, sent[0].permissionMode, "and the mode it was written with");
    assert.ok(await until(() => doc.querySelector("[data-chat-thread]")?.textContent.includes("para cuando vuelva")), "the thread shows it delivered");
    app.w.dispatchEvent(new app.w.Event("online"));
    await sleep(300);
    assert.equal(sent.length, 2, "never twice");
  } finally { app.w.close(); }
});

test("reopening a task whose machine stopped answering shows the last copy with its notice and swaps back to live", async () => {
  let reachable = true;
  const turns = { t1: [{ role: "user", id: "u1", text: "hola" }, { role: "agent", id: "a1", text: "lo que se vio", duration_ms: 10 }], t2: [{ role: "user", id: "v1", text: "otra" }] };
  const { app, doc } = await open("offline-copy", { computers: [HOME], extra: {
    list_live_sessions: () => [{ ...row("t1", "Primera"), turns: 2 }, { ...row("t2", "Segunda"), turns: 1 }],
    load_session: ({ id }) => {
      if (!reachable && id === "t1") throw MACHINE_OFF;
      return { id, provider: "codex", turns: [...turns[id]] };
    },
  } });
  const notice = () => doc.querySelector("[data-offline-copy]");
  const thread = () => doc.querySelector("[data-chat-thread]")?.textContent ?? "";
  try {
    assert.ok(await until(() => doc.querySelector('[data-sesion="t1"]')));
    await openTask(app, "t1");
    assert.ok(await until(() => thread().includes("lo que se vio")));
    assert.equal(notice(), null);
    await openTask(app, "t2");
    assert.ok(await until(() => thread().includes("otra")));

    reachable = false;
    await openTask(app, "t1");
    assert.ok(await until(() => notice()), "the notice says the machine is offline");
    assert.match(notice().textContent, /está desconectada\. Esto es lo último que se vio\./);
    assert.match(notice().textContent, /Visto por última vez/);
    assert.ok(thread().includes("lo que se vio"), "the last copy stays readable");

    reachable = true;
    turns.t1.push({ role: "agent", id: "a2", text: "lo nuevo", duration_ms: 10 });
    app.w.dispatchEvent(new app.w.Event("online"));
    assert.ok(await until(() => !notice() && thread().includes("lo nuevo")), "the live thread replaces the copy");
  } finally { app.w.close(); }
});

test("a message to a subtask that was saved and then rejected stays once in the thread, with its notice and no retry", async () => {
  let writesFirst = true;
  const sent = [];
  const turns = [{ role: "user", id: "u1", text: "hola" }, { role: "agent", id: "a1", text: "respuesta vieja", duration_ms: 10 }];
  const { app, doc } = await open("subtask-rejected", { computers: [HOME], extra: {
    list_live_sessions: () => [{ ...row("t1", "Primera"), subagent: "call_1", turns: turns.length }],
    load_session: () => ({ id: "t1", provider: "codex", subagent: "call_1", turns: [...turns] }),
    send_message: (args) => {
      sent.push(args);
      if (writesFirst) turns.push({ role: "user", id: `u${turns.length}`, text: args.prompt });
      throw { code: "command_failed", detail: "chat.permission_mode.unavailable" };
    },
  } });
  const thread = () => doc.querySelector("[data-chat-thread]")?.textContent ?? "";
  const retry = () => [...doc.querySelectorAll("[data-chat-thread] button")].some((button) => button.textContent.trim() === "Reintentar");
  try {
    assert.ok(await until(() => doc.querySelector('[data-sesion="t1"]')));
    await openTask(app, "t1");
    assert.ok(await until(() => thread().includes("respuesta vieja")));

    await write(app, "sigue con eso");
    assert.ok(await until(() => thread().includes("Tu mensaje quedó guardado en esta conversación")), thread());
    assert.equal(thread().split("sigue con eso").length - 1, 1, "it is seen once");
    assert.equal(retry(), false);
    assert.equal(doc.querySelector("[data-outbox-entry]"), null);
    await sleep(300);
    assert.equal(sent.length, 1);

    writesFirst = false;
    await write(app, "otra cosa");
    assert.ok(await until(() => sent.length === 2 && retry()), "a rejection that saved nothing can still be repeated");
  } finally { app.w.close(); }
});
