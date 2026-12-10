import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createChatVisualHarness, flushMicrotasks } from "./chat-visual-harness.mjs";

let harness;

before(async () => {
  harness = await createChatVisualHarness({ mockMessagingProxy: true });
});

after(async () => {
  await harness?.cleanup();
});

test("MessagingMcpCard suspends offscreen preserving measured height and detaching message listener", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = harness.reset();
  harness.installFakeObservers();

  const dispose = harness.fixture.mountMessagingCard(root);
  try {
    const card = root.querySelector('[data-messaging-mcp-card="conversation:conv_1"]');
    assert.ok(card);
    assert.equal(card.style.height, "220px");
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(harness.state.messageListeners.size, 0);

    const [mountObs, keepAliveObs] = harness.state.observers;
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();

    const frame1 = root.querySelector("iframe");
    assert.ok(frame1);
    assert.equal(harness.state.messageListeners.size, 1);

    harness.dom.window.dispatchEvent(new harness.dom.window.MessageEvent("message", {
      origin: "https://messaging.danil.ai",
      source: frame1.contentWindow,
      data: { jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 360 } },
    }));
    await flushMicrotasks();
    assert.equal(card.style.height, "360px");

    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(1500);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(card.style.height, "360px");
    assert.equal(harness.state.messageListeners.size, 0);

    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    const frame2 = root.querySelector("iframe");
    assert.ok(frame2);
    assert.equal(frame2.style.height, "360px");
    assert.equal(harness.state.messageListeners.size, 1);
  } finally {
    dispose();
  }
  assert.equal(harness.state.messageListeners.size, 0);
});

test("MessagingMcpCard aborts in-flight danil/http requests on suspend and drops late resolve/reject postMessage", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = harness.reset();
  harness.installFakeObservers();

  const pendingCalls = [];
  globalThis.__mockProxyMessagingCardHttp = (req) => new Promise((resolve, reject) => {
    pendingCalls.push({ req, resolve, reject });
  });

  const dispose = harness.fixture.mountMessagingCard(root);
  try {
    const [mountObs, keepAliveObs] = harness.state.observers;
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();

    const frame = root.querySelector("iframe");
    assert.ok(frame);
    const posted = [];
    const frameWindow = frame.contentWindow;
    const origPost = frameWindow.postMessage.bind(frameWindow);
    frameWindow.postMessage = (data, origin) => {
      posted.push({ data, origin });
      return origPost(data, origin);
    };

    // Fire two in-flight danil/http requests (one will resolve late, one will reject late).
    for (const id of [1, 2]) {
      harness.dom.window.dispatchEvent(new harness.dom.window.MessageEvent("message", {
        origin: "https://messaging.danil.ai",
        source: frameWindow,
        data: { jsonrpc: "2.0", id, method: "danil/http", params: { method: "GET", path: `/v1/test/${id}` } },
      }));
    }
    await flushMicrotasks();
    assert.equal(pendingCalls.length, 2);
    assert.equal(pendingCalls[0].req.signal?.aborted, false);
    assert.equal(pendingCalls[1].req.signal?.aborted, false);

    // Suspend while both requests are still in flight.
    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(1500);
    await flushMicrotasks();

    assert.equal(root.querySelector("iframe"), null);
    assert.equal(pendingCalls[0].req.signal?.aborted, true, "first danil/http signal must be aborted on suspend");
    assert.equal(pendingCalls[1].req.signal?.aborted, true, "second danil/http signal must be aborted on suspend");

    // Late resolve and late reject after suspension must NOT call postMessage.
    pendingCalls[0].resolve({ status: 200, body: { ok: true } });
    pendingCalls[1].reject(new Error("late_abort_error"));
    await flushMicrotasks();
    assert.equal(posted.length, 0, "no postMessage may be emitted after abort/suspend");
  } finally {
    dispose();
  }
});
