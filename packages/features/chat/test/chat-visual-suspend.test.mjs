import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  countFreeBudgetSlots,
  createChatVisualHarness,
  flushMicrotasks,
} from "./chat-visual-harness.mjs";

let harness;

before(async () => {
  harness = await createChatVisualHarness();
});

after(async () => {
  await harness?.cleanup();
});

test("ChatVisual loads on enter, suspends offscreen releasing budget/listeners with preserved height, and remounts cleanly", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = harness.reset();
  harness.installFakeObservers();

  let reads = 0;
  const mounted = harness.fixture.mountChatVisual(root, {
    read: async () => {
      reads += 1;
      return `<p>Visual #${reads}</p>`;
    },
  });

  try {
    const container = root.querySelector('[data-chat-visual="chart.html"]');
    assert.ok(container);
    const [mountObs, keepAliveObs] = harness.state.observers;
    assert.equal(mountObs.rootMargin, "300px");
    assert.equal(keepAliveObs.rootMargin, "1000px");

    assert.equal(reads, 0);
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);
    assert.equal(harness.state.messageListeners.size, 0);
    assert.equal(harness.state.activeMutationObservers.size, 0);

    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();

    const frame1 = root.querySelector("iframe");
    assert.ok(frame1);
    assert.equal(reads, 1);
    assert.equal(countFreeBudgetSlots(mounted.budget), 15);
    assert.equal(harness.state.messageListeners.size, 1);
    assert.equal(harness.state.activeMutationObservers.size, 1);

    harness.dispatchHeight(frame1, 540);
    await flushMicrotasks();
    assert.equal(frame1.style.height, "540px");

    mountObs.fire(false);
    t.mock.timers.tick(3000);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), frame1);

    keepAliveObs.fire(false);
    t.mock.timers.tick(1499);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), frame1);

    t.mock.timers.tick(1);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);
    assert.equal(harness.state.messageListeners.size, 0);
    assert.equal(harness.state.activeMutationObservers.size, 0);
    assert.equal(container.style.height, "540px");
    assert.ok(root.querySelector("[data-chat-visual-suspended]"));
    assert.equal(root.querySelector("[data-spinner]"), null);

    keepAliveObs.fire(true);
    mountObs.fire(true);
    assert.equal(container.style.height, "540px");
    await flushMicrotasks();

    const frame2 = root.querySelector("iframe");
    assert.ok(frame2);
    assert.notEqual(frame2, frame1);
    assert.equal(reads, 2);
    assert.equal(countFreeBudgetSlots(mounted.budget), 15);
    harness.dispatchHeight(frame2, 540);
    await flushMicrotasks();
    assert.equal(container.style.height, "");
  } finally {
    mounted.dispose();
  }
  assert.equal(countFreeBudgetSlots(mounted.budget), 16);
  assert.equal(harness.state.messageListeners.size, 0);
  assert.equal(harness.state.activeMutationObservers.size, 0);
});

test("ChatVisual NEVER suspends while expanded() is true and suspends only after collapsing if still offscreen", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = harness.reset();
  harness.installFakeObservers();

  const mounted = harness.fixture.mountChatVisual(root, { read: async () => "<p>Modal</p>" });
  try {
    const [mountObs, keepAliveObs] = harness.state.observers;
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    const frame = root.querySelector("iframe");
    harness.dispatchHeight(frame, 420);
    await flushMicrotasks();

    const expandBtn = root.querySelector("button[aria-expanded]");
    expandBtn.click();
    await flushMicrotasks();
    assert.equal(expandBtn.getAttribute("aria-expanded"), "true");

    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(5000);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), frame);
    assert.equal(countFreeBudgetSlots(mounted.budget), 15);

    expandBtn.click();
    await flushMicrotasks();
    t.mock.timers.tick(1500);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);
    assert.equal(harness.state.messageListeners.size, 0);
    assert.equal(harness.state.activeMutationObservers.size, 0);
  } finally {
    mounted.dispose();
  }
});

test("ChatVisual close() stays closed on scroll and reopens manually both in-place and after leaving/re-entering", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = harness.reset();
  harness.installFakeObservers();

  let reads = 0;
  const mounted = harness.fixture.mountChatVisual(root, {
    read: async () => { reads += 1; return `<p>Closable #${reads}</p>`; },
  });

  try {
    const [mountObs, keepAliveObs] = harness.state.observers;
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    harness.dispatchHeight(root.querySelector("iframe"), 460);
    await flushMicrotasks();

    // Close and immediately reopen without leaving viewport.
    let buttons = root.querySelectorAll("button");
    buttons[buttons.length - 1].click();
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);

    const closedCard1 = root.querySelector("[data-chat-visual-closed]");
    assert.ok(closedCard1);
    closedCard1.click();
    await flushMicrotasks();
    assert.equal(reads, 2);
    assert.ok(root.querySelector("iframe"));
    harness.dispatchHeight(root.querySelector("iframe"), 460);
    await flushMicrotasks();

    // Close again, leave far offscreen, re-enter -> stays closed until manually clicked.
    buttons = root.querySelectorAll("button");
    buttons[buttons.length - 1].click();
    await flushMicrotasks();
    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(1500);
    await flushMicrotasks();
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    assert.equal(reads, 2);
    assert.equal(root.querySelector("iframe"), null);

    root.querySelector("[data-chat-visual-closed]").click();
    await flushMicrotasks();
    assert.equal(reads, 3);
    assert.ok(root.querySelector("iframe"));
  } finally {
    mounted.dispose();
  }
});

test("ChatVisual suspending while reading.pending releases budget on late resolve and late reject without mounting iframe", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = harness.reset();
  harness.installFakeObservers();

  let resolveRead;
  let rejectRead;
  let call = 0;
  const mounted = harness.fixture.mountChatVisual(root, {
    read: () => new Promise((resolve, reject) => {
      call += 1;
      resolveRead = resolve;
      rejectRead = reject;
    }),
  });

  try {
    const [mountObs, keepAliveObs] = harness.state.observers;
    // Case 1: late resolve after offscreen suspend.
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    assert.equal(call, 1);
    assert.equal(countFreeBudgetSlots(mounted.budget), 15);

    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(1500);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), null);

    resolveRead("<p>Late HTML</p>");
    await flushMicrotasks();
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(root.querySelector("[data-chat-visual-failed]"), null);

    // Case 2: late reject after offscreen suspend.
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    assert.equal(call, 2);
    assert.equal(countFreeBudgetSlots(mounted.budget), 15);

    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(1500);
    await flushMicrotasks();

    rejectRead(new Error("late_read_failure"));
    await flushMicrotasks();
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(root.querySelector("[data-chat-visual-failed]"), null);
  } finally {
    mounted.dispose();
  }
});

test("ChatVisual recovers from html.error after offscreen suspend and viewport re-entry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = harness.reset();
  harness.installFakeObservers();

  let attempt = 0;
  const mounted = harness.fixture.mountChatVisual(root, {
    read: async () => {
      attempt += 1;
      if (attempt === 1) throw { what: "Temporary read failure", detail: "temporary" };
      return "<p>Recovered</p>";
    },
  });

  try {
    const [mountObs, keepAliveObs] = harness.state.observers;
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    assert.ok(root.querySelector("[data-chat-visual-failed]"));
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);

    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(1500);
    await flushMicrotasks();
    assert.equal(root.querySelector("[data-chat-visual-failed]"), null);

    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    assert.equal(attempt, 2);
    assert.ok(root.querySelector("iframe"));
    assert.equal(countFreeBudgetSlots(mounted.budget), 15);
  } finally {
    mounted.dispose();
  }
});

test("ChatVisual handles reactive identity changes while open, expanded, and closed offscreen without phantom offscreen reads", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const root = harness.reset();
  harness.installFakeObservers();

  const seenFiles = [];
  const mounted = harness.fixture.mountChatVisual(root, {
    read: async (file) => {
      seenFiles.push(file);
      return `<p>${file}</p>`;
    },
  });

  try {
    const [mountObs, keepAliveObs] = harness.state.observers;
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    harness.dispatchHeight(root.querySelector("iframe"), 500);
    await flushMicrotasks();

    // 1) Expand, then change identity while onscreen -> collapses and reloads new file.
    const expandBtn = root.querySelector("button[aria-expanded]");
    expandBtn.click();
    await flushMicrotasks();
    mounted.setVisual({ id: "v2", file: "chart-2.html" });
    await flushMicrotasks();
    assert.deepEqual(seenFiles, ["chart.html", "chart-2.html"]);
    assert.equal(countFreeBudgetSlots(mounted.budget), 15);
    harness.dispatchHeight(root.querySelector("iframe"), 320);
    await flushMicrotasks();

    // 2) Close manually, scroll far offscreen, then change identity -> must NOT claim budget or read offscreen!
    const buttons = root.querySelectorAll("button");
    buttons[buttons.length - 1].click();
    await flushMicrotasks();
    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(1500);
    await flushMicrotasks();

    mounted.setVisual({ owner: "owner-2", id: "v3", file: "chart-3.html" });
    await flushMicrotasks();
    assert.deepEqual(seenFiles, ["chart.html", "chart-2.html"], "closed offscreen visual must not read on identity change");
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);
    assert.equal(root.querySelector("iframe"), null);

    // 3) Re-entering viewport loads the new identity cleanly.
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    assert.deepEqual(seenFiles, ["chart.html", "chart-2.html", "chart-3.html"]);
    assert.ok(root.querySelector("iframe"));
  } finally {
    mounted.dispose();
  }
});

test("ChatVisual mounts normally when IntersectionObserver is undefined (jsdom/SSR fallback)", async () => {
  const root = harness.reset();
  harness.disableIntersectionObserver();

  const mounted = harness.fixture.mountChatVisual(root, { read: async () => "<p>No IO</p>" });
  try {
    await flushMicrotasks();
    assert.ok(root.querySelector("iframe"));
    assert.equal(harness.state.messageListeners.size, 1);
    assert.equal(harness.state.activeMutationObservers.size, 1);
  } finally {
    mounted.dispose();
  }
  assert.equal(harness.state.messageListeners.size, 0);
  assert.equal(harness.state.activeMutationObservers.size, 0);
});

test("ChatVisual accepts danil/legacy visual-height and visual-escape only from exact null origin + frame source with finite clamped heights (C18)", async () => {
  const root = harness.reset();
  harness.installFakeObservers();

  const mounted = harness.fixture.mountChatVisual(root, { read: async () => "<p>Dual</p>" });
  try {
    const [mountObs, keepAliveObs] = harness.state.observers;
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();

    const frame = root.querySelector("iframe");
    assert.ok(frame);
    const dispatch = (origin, source, data) => {
      harness.dom.window.dispatchEvent(new harness.dom.window.MessageEvent("message", { origin, source, data }));
    };

    // Wrong origin or wrong source must be ignored (never paints or resizes).
    dispatch("https://evil.example", frame.contentWindow, { type: "danil:visual-height", height: 500 });
    dispatch("http://localhost", frame.contentWindow, { type: harness.fixture.VISUAL_HEIGHT_EVENT, height: 500 });
    dispatch("null", harness.dom.window, { type: "danil:visual-height", height: 500 });
    await flushMicrotasks();
    assert.equal(frame.style.height, "320px");

    // Non-finite heights must be ignored.
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "500", null]) {
      dispatch("null", frame.contentWindow, { type: "danil:visual-height", height: bad });
    }
    await flushMicrotasks();
    assert.equal(frame.style.height, "320px");

    // Accepts new danil:visual-height with [48, 4096] clamping.
    dispatch("null", frame.contentWindow, { type: "danil:visual-height", height: 12 });
    await flushMicrotasks();
    assert.equal(frame.style.height, "48px");

    dispatch("null", frame.contentWindow, { type: "danil:visual-height", height: 9999 });
    await flushMicrotasks();
    assert.equal(frame.style.height, "4096px");

    // Accepts legacy visual-height as well.
    dispatch("null", frame.contentWindow, { type: harness.fixture.VISUAL_HEIGHT_EVENT, height: 410.2 });
    await flushMicrotasks();
    assert.equal(frame.style.height, "411px");

    // Expand modal and test both danil:visual-escape and legacy visual-escape with origin/source checks.
    const expandBtn = root.querySelector("button[aria-expanded]");
    expandBtn.click();
    await flushMicrotasks();
    assert.equal(expandBtn.getAttribute("aria-expanded"), "true");

    dispatch("https://evil.example", frame.contentWindow, { type: "danil:visual-escape" });
    dispatch("null", harness.dom.window, { type: "danil:visual-escape" });
    await flushMicrotasks();
    assert.equal(expandBtn.getAttribute("aria-expanded"), "true");

    dispatch("null", frame.contentWindow, { type: "danil:visual-escape" });
    await flushMicrotasks();
    assert.equal(expandBtn.getAttribute("aria-expanded"), "false");

    expandBtn.click();
    await flushMicrotasks();
    assert.equal(expandBtn.getAttribute("aria-expanded"), "true");

    dispatch("null", frame.contentWindow, { type: harness.fixture.VISUAL_ESCAPE_EVENT });
    await flushMicrotasks();
    assert.equal(expandBtn.getAttribute("aria-expanded"), "false");
  } finally {
    mounted.dispose();
  }
});
