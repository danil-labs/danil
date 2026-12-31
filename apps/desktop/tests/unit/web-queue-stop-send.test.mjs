/**
 * «Enviar» twice with a live turn, in the browser build and against an engine that keeps the queue by its real rules
 * (`queue-engine.mjs`): the message goes out exactly once and is on screen until its turn has it.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { sleep } from "../helpers/jsdom-app.mjs";
import { queueEngine } from "../helpers/queue-engine.mjs";
import { waitFor } from "../helpers/wait-for.mjs";
import { openWebTask } from "../helpers/web-task.mjs";

const TEXT = "mejor hazlo de esta otra forma";
const NETWORK = { code: "io" };
/** An order over the network, in ms: long enough to see where the message is meanwhile. */
const ROUND_TRIP = 200;

/** Where the message is on screen: the queue, the pending bubble and the thread. */
function places(doc, text = TEXT) {
  const has = (node) => node.textContent.includes(text);
  const bubbles = [...doc.querySelectorAll("[data-pending-handoff-input]")].filter(has);
  const rows = [...doc.querySelectorAll("ol > li")].filter((li) => has(li) && li.querySelector("button"));
  const leaves = [...doc.querySelectorAll("[data-chat-thread] *")].filter((el) => el.children.length === 0 && has(el) && !bubbles.some((b) => b.contains(el)) && !rows.some((r) => r.contains(el)));
  return { queue: rows.length, pending: bubbles.length, thread: leaves.length, total: rows.length + bubbles.length + leaves.length };
}

/**
 * Looks at the screen all the time: how long the message was nowhere while no turn had it, and whether it was in two
 * places. Once a turn has it, it shows when the task is read again, as with anything the engine sends by itself.
 */
function watch(doc, engine) {
  const seen = { missing: 0, twice: 0 };
  let since = null, double = null;
  const timer = setInterval(() => {
    const { total } = places(doc), now = performance.now();
    since = total === 0 && !engine.sent(TEXT) ? since ?? now : null;
    double = total > 1 ? double ?? now : null;
    if (since !== null) seen.missing = Math.max(seen.missing, now - since);
    if (double !== null) seen.twice = Math.max(seen.twice, now - double);
  }, 5);
  return { seen, stop: () => clearInterval(timer) };
}

/** A task with a live turn and the message queued by the first «Enviar». */
async function queuedTask(t, name, { engine = queueEngine(), ...options } = {}) {
  engine.gate.queue_resume = () => sleep(ROUND_TRIP);
  const web = await openWebTask(t, `queue-${name}`, engine, options);
  await waitFor(() => web.button("Detener turno"), "the live turn is not shown");
  await web.write(TEXT);
  await waitFor(() => engine.queued().includes(TEXT), "the first «Enviar» did not queue");
  await sleep(60);
  assert.equal(places(web.doc).queue, 1, "it waits in the queue");
  const eye = watch(web.doc, engine);
  t.after(eye.stop);
  return { ...web, engine, eye };
}

/** Stop's receipt and the close of the turn, in either order. */
async function closing(h, order, between = async () => {}) {
  let receipt;
  h.engine.late.stop_turn = () => new Promise((done) => { receipt = done; });
  h.press();
  await waitFor(() => receipt, "the second «Enviar» did not stop the turn");
  if (order === "done first") { h.engine.close({ ok: false }); await sleep(80); await between(); receipt(); }
  else { receipt(); await sleep(80); await between(); h.engine.close({ ok: false }); }
}

/** `waitFor`, saying where the message is when it gives up. */
const until = (h, read, message, timeout = 2500) => waitFor(read, message, timeout).catch(() => {
  assert.fail(`${message}: turns ${h.engine.sent(TEXT)}, engine queue ${JSON.stringify(h.engine.queued())}, on screen ${JSON.stringify(places(h.doc))}`);
});

async function goesOutOnce(h) {
  await until(h, () => h.engine.sent(TEXT) > 0, "the message never went out");
  await until(h, () => places(h.doc).thread === 1 && places(h.doc).total === 1, "the thread does not show it once");
  await sleep(300);
  assert.equal(h.engine.sent(TEXT), 1, "exactly one turn has it");
  assert.deepEqual(h.engine.queued(), [], "and nothing stays in the queue");
  assert.deepEqual(places(h.doc), { queue: 0, pending: 0, thread: 1, total: 1 });
  assert.ok(h.eye.seen.missing < ROUND_TRIP / 2, `no turn had it and it was off the screen for ${Math.round(h.eye.seen.missing)} ms`);
  assert.ok(h.eye.seen.twice < ROUND_TRIP / 2, `it was twice on the screen for ${Math.round(h.eye.seen.twice)} ms`);
}

for (const order of ["receipt first", "done first"]) {
  test(`capabilities never known, ${order}: the engine sends it once`, async (t) => {
    const h = await queuedTask(t, `unknown-${order}`);
    await closing(h, order);
    await goesOutOnce(h);
  });

  test(`capabilities that arrive while the turn closes, ${order}: the engine sends it once`, async (t) => {
    const h = await queuedTask(t, `midway-${order}`);
    await closing(h, order, async () => { h.announce(h.engine.features); await sleep(80); });
    await goesOutOnce(h);
  });

  test(`an engine that announces the dispatch, ${order}: the engine sends it once`, async (t) => {
    const h = await queuedTask(t, `yes-${order}`, { features: queueEngine().features });
    await closing(h, order);
    await goesOutOnce(h);
    assert.equal(h.engine.launched[0].by, "engine");
    assert.equal(h.engine.count("send_message"), 0);
  });

  test(`an engine that announces it does not dispatch, ${order}: the window sends it once`, async (t) => {
    const engine = queueEngine({ dispatch: false });
    const h = await queuedTask(t, `no-${order}`, { engine, features: engine.features });
    await closing(h, order);
    await goesOutOnce(h);
    assert.equal(engine.launched[0].by, "window");
    assert.equal(engine.count("queue_resume"), 0, "a known «no» is not asked");
  });

  test(`capabilities never known and an engine that answers it does not dispatch, ${order}: the window sends it once`, async (t) => {
    const h = await queuedTask(t, `refused-${order}`, { engine: queueEngine({ dispatch: false }) });
    await closing(h, order);
    await goesOutOnce(h);
    assert.equal(h.engine.launched[0].by, "window");
  });
}

for (const known of [false, true]) test(`queue_resume fails on the network with capabilities ${known ? "that arrive while closing" : "unknown"}: the message goes back to the queue with a notice, and «mandar» sends it once`, async (t) => {
  const h = await queuedTask(t, `network-${known}`);
  let failures = 0;
  h.engine.gate.queue_resume = () => { failures++; throw NETWORK; };
  await closing(h, "receipt first", async () => { if (known) { h.announce(h.engine.features); await sleep(80); } });
  await until(h, () => failures > 0, "the engine was not asked");
  await until(h, () => places(h.doc).queue === 1, "it is not back in the queue");
  await sleep(200);
  assert.equal(h.engine.sent(TEXT), 0, "an uncertain answer is not sent by the window");
  assert.equal(h.engine.count("send_message"), 0);
  assert.deepEqual(places(h.doc), { queue: 1, pending: 0, thread: 0, total: 1 });
  assert.ok(!h.doc.body.textContent.includes("Preparando…"), "nothing is being prepared");
  assert.ok(h.doc.querySelector("[data-chat-thread]").textContent.length > "primer encargorespuesta".length, "and a notice says it");
  h.engine.gate.queue_resume = undefined;
  h.button("mandar").click();
  await goesOutOnce(h);
});

for (const known of [false, true]) test(`queue_resume answers «ok» without starting a turn, capabilities ${known ? "that arrive while closing" : "unknown"}: the message stays in the queue and goes out once later`, async (t) => {
  const h = await queuedTask(t, `ok-without-turn-${known}`);
  h.engine.occupy();
  await closing(h, "receipt first", async () => { if (known) { h.announce(h.engine.features); await sleep(80); } });
  await until(h, () => h.engine.count("queue_resume") > 0, "the engine was not asked");
  await until(h, () => places(h.doc).queue === 1 && !h.doc.body.textContent.includes("Preparando…"), "it stays hidden");
  assert.equal(h.engine.sent(TEXT), 0);
  h.engine.vacate();
  await goesOutOnce(h);
});

test("a third «Enviar» while the turn closes neither stops nor sends twice", async (t) => {
  const h = await queuedTask(t, "third");
  await closing(h, "receipt first", async () => { h.press(); await sleep(60); h.press(); await sleep(60); });
  await goesOutOnce(h);
  assert.equal(h.engine.count("stop_turn"), 1);
});

test("«Detener» alone sends nothing and keeps the message in the queue", async (t) => {
  const h = await queuedTask(t, "stop-only");
  h.button("Detener turno").click();
  await waitFor(() => h.engine.count("stop_turn") === 1, "not stopped");
  h.engine.close({ ok: false });
  await sleep(500);
  assert.equal(h.engine.sent(TEXT), 0);
  assert.deepEqual(places(h.doc), { queue: 1, pending: 0, thread: 0, total: 1 });
});

test("«mandar» on a held queue with capabilities unknown sends it once", async (t) => {
  const h = await queuedTask(t, "held");
  h.button("Detener turno").click();
  await waitFor(() => h.engine.count("stop_turn") === 1, "not stopped");
  h.engine.close({ ok: false });
  (await waitFor(() => h.button("mandar"), "«mandar» is not offered")).click();
  await goesOutOnce(h);
});

test("a «Detener» that fails keeps the message in the queue and says it", async (t) => {
  const h = await queuedTask(t, "stop-fails");
  h.engine.gate.stop_turn = () => { throw "simulated stop rejection"; };
  h.press();
  await until(h, () => h.doc.body.textContent.includes("No se pudo detener el turno"), "the failure is not shown");
  await sleep(200);
  assert.equal(h.engine.sent(TEXT), 0);
  assert.deepEqual(h.engine.queued(), [TEXT]);
  assert.deepEqual(places(h.doc), { queue: 1, pending: 0, thread: 0, total: 1 });
});

test("a list of live turns that never answers does not hold the message back", async (t) => {
  const h = await queuedTask(t, "presence");
  let answer;
  const held = new Promise((done) => { answer = done; });
  h.engine.gate.list_active_turns = () => held;
  t.after(answer);
  await closing(h, "receipt first");
  await goesOutOnce(h);
});

for (const dispatch of [true, false]) test(`mentions, attachments and what waits behind survive, sent by ${dispatch ? "the engine" : "the window"}`, async (t) => {
  const item = { id: "q1", text: `@t2 ${TEXT}`, provider: "codex", model: "gpt-5.6", effort: null, permission_mode: null, attachments: ["/lab/captura.png"], task_mentions: [{ target: { kind: "task", projectId: "p1", sessionId: "t2" }, text: "@t2", start: 0, end: 3 }] };
  const behind = { ...item, id: "q2", text: "!echo despues", attachments: [], task_mentions: [] };
  const engine = queueEngine({ dispatch, queued: [item, behind] });
  const web = await openWebTask(t, `queue-payload-${dispatch}`, engine, { table: { prepare_attachments: ({ paths }) => paths, file_size: 10, preview_file: null } });
  await waitFor(() => web.button("Detener turno") && places(web.doc).queue === 1, "the queue is not shown");
  const h = { ...web, engine };
  await closing(h, "receipt first");
  await until(h, () => engine.launched.length > 0, "the message never went out");
  await sleep(200);
  assert.equal(engine.launched.length, 1);
  assert.equal(engine.launched[0].text, item.text);
  assert.deepEqual(engine.queued(), [behind.text], "the command waits behind");
  if (!dispatch) {
    const sent = engine.calls.find((call) => call.command === "send_message").args;
    assert.deepEqual([sent.attachments, sent.taskMentions], [item.attachments, item.task_mentions]);
  } else {
    const kept = engine.calls.filter((call) => call.command === "save_queue").flatMap((call) => call.args.queued).filter((row) => row.id === item.id);
    for (const row of kept) assert.deepEqual([row.attachments, row.task_mentions], [item.attachments, item.task_mentions]);
  }
});
