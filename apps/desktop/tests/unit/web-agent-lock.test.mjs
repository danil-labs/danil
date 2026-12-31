/** Changing the agent of an open task in the browser build: what is not known yet does not lock; a real «no» does, and says why. */
import assert from "node:assert/strict";
import test from "node:test";
import { sleep } from "../helpers/jsdom-app.mjs";
import { queueEngine } from "../helpers/queue-engine.mjs";
import { waitFor } from "../helpers/wait-for.mjs";
import { openWebTask } from "../helpers/web-task.mjs";

const model = (id, label) => ({ id, label, gratis: null, note: null, efforts: [], default_effort: null });
const surface = (id, label) => ({ id, provider: id, label, catalogo: "todo", usable: true, marca: null, porque: null });
const TWO_AGENTS = {
  list_providers: [{ id: "codex", label: "Codex", available: true, driver: true }, { id: "claude", label: "Claude", available: true, driver: true }],
  list_surfaces: [surface("codex", "Codex"), surface("claude", "Claude")],
  list_models: ({ provider }) => ({ provider, models: provider === "claude" ? [model("opus", "Opus 9")] : [model("gpt-5.6", "GPT-5.6")], fallback: false }),
};

async function picker(t, name, { live = false, session = {}, table = {}, prepare = () => {}, ...options } = {}) {
  const engine = queueEngine({ live, session });
  prepare(engine);
  const web = await openWebTask(t, `lock-${name}`, engine, { ...options, table: { ...TWO_AGENTS, ...table } });
  const trigger = await waitFor(() => web.doc.querySelector('button[aria-label^="Modelo"]'), "no model picker");
  await sleep(200);
  trigger.click();
  await waitFor(() => web.doc.querySelector('[role="listbox"]'), "the picker did not open");
  // Every agent, not only the section of the current one.
  (await waitFor(() => web.doc.querySelector('nav button[aria-label="Claude"]'), "the other agent is not listed")).click();
  const option = await waitFor(() => [...web.doc.querySelectorAll('[role="option"]')].find((el) => el.textContent.includes("Opus 9")), "its model is not listed");
  return { ...web, engine, option, locked: () => option.disabled || option.getAttribute("aria-disabled") === "true", why: () => web.doc.querySelector("[data-agent-locked]")?.textContent ?? null };
}

/** «Cambiar» of the confirmation that a change of agent opens. */
const confirmation = (h) => waitFor(() => h.doc.body.textContent.includes("Cambiar de proveedor en esta tarea") && h.button("Cambiar"), "the change is not offered");

test("capabilities never known: the other agent can be chosen, and the change is confirmed first", async (t) => {
  const h = await picker(t, "unknown");
  assert.equal(h.locked(), false);
  assert.equal(h.why(), null);
  h.option.click();
  await confirmation(h);
});

test("an engine that announces the change offers it", async (t) => {
  const h = await picker(t, "yes", { features: queueEngine().features });
  assert.equal(h.locked(), false);
  assert.equal(h.why(), null);
});

for (const [name, options, reason] of [
  ["the engine announces other things and not this", { features: ["chat_queue_v1"] }, "Esta tarea no puede cambiar de proveedor."],
  ["can_hand_over is false", { session: { can_hand_over: false } }, "Esta tarea no puede cambiar de proveedor."],
  ["the engine gives a reason", { session: { can_hand_over: false, hand_over_blocked: "chat.handover.child" } }, "Una tarea creada por otra tarea conserva el proveedor con que nació."],
  ["a turn is running", { live: true }, "Espera a que termine el turno para cambiar de proveedor."],
]) test(`${name}: it stays locked and says why`, async (t) => {
  const h = await picker(t, name.replaceAll(" ", "-"), options);
  assert.equal(h.locked(), true);
  assert.equal(h.why(), reason);
});

test("the engine refuses the change on sending: the refusal is on screen and the message is not lost", async (t) => {
  const h = await picker(t, "refused", { table: { set_session_provider: () => { throw "chat.handover.stale"; } } });
  h.option.click();
  (await confirmation(h)).click();
  await sleep(200);
  await h.write("sigue con el otro agente");
  await waitFor(() => h.doc.body.textContent.includes("El cambio de proveedor caducó"), "the refusal is not shown");
  assert.equal(h.engine.launched.length, 0);
  assert.ok(h.doc.body.textContent.includes("sigue con el otro agente") || h.doc.querySelector("textarea").value.includes("sigue con el otro agente"));
});

/** What this client keeps of a conversation lives here between two windows of the same browser. */
function browserStorage() {
  const rows = new Map();
  const ask = (value) => { const request = {}; queueMicrotask(() => { request.result = value; request.onsuccess?.(); }); return request; };
  const store = { getAll: () => ask([...rows.values()]), get: (key) => ask(rows.get(key)), put: (row) => { rows.set(row.key, row); return ask(row.key); }, delete: (key) => { rows.delete(key); return ask(undefined); } };
  const db = { objectStoreNames: { contains: () => true }, transaction: () => ({ objectStore: () => store }), close: () => {} };
  return { rows, open: () => ask(db), deleteDatabase: () => ask(undefined) };
}

for (const [name, session, reason] of [
  ["says no", { can_hand_over: false, hand_over_blocked: "chat.handover.child" }, "Una tarea creada por otra tarea conserva el proveedor con que nació."],
  ["is an old one that does not send the field", { can_hand_over: undefined }, "Esta tarea no puede cambiar de proveedor."],
]) test(`a task painted from this client's copy does not lock; it does once its engine answers and ${name}`, async (t) => {
  const before = globalThis.indexedDB, disk = browserStorage();
  Object.defineProperty(globalThis, "indexedDB", { value: disk, configurable: true, writable: true });
  t.after(() => { Object.defineProperty(globalThis, "indexedDB", { value: before, configurable: true, writable: true }); });
  const first = await openWebTask(t, `copy-first-${session.can_hand_over}`, queueEngine({ live: false }), {});
  await waitFor(() => disk.rows.size > 0, "nothing was kept of the task");
  first.app.w.dispatchEvent(new first.app.w.Event("pagehide"));

  let answer;
  const h = await picker(t, `copy-${session.can_hand_over}`, { session, prepare: (engine) => { engine.late.load_session = () => new Promise((done) => { answer = done; }); } });
  assert.ok(answer, "the engine has not answered yet");
  assert.equal(h.why(), null, "the copy is not an answer of the engine");
  assert.equal(h.locked(), false);
  h.engine.late.load_session = undefined;
  answer();
  await waitFor(() => h.why() === reason, "the real «no» does not say why");
  assert.equal(h.locked(), true);
});
