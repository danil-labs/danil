import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const desktopRequire = createRequire(new URL("../../../../apps/desktop/package.json", import.meta.url));
const { JSDOM } = desktopRequire("jsdom");
const { build } = await import(pathToFileURL(desktopRequire.resolve("vite")).href);
const { default: solid } = await import(pathToFileURL(desktopRequire.resolve("vite-plugin-solid")).href);

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "chat-visual-fixture.tsx");
const flushMicrotasks = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

function countFreeBudgetSlots(budget) {
  const releases = [];
  while (true) {
    const release = budget.claim();
    if (!release) break;
    releases.push(release);
  }
  for (const release of releases) release();
  return releases.length;
}

let dir;
let dom;
let fixture;
let messageListeners;
let activeMutationObservers;
let observers;
let originalIO;
let originalMO;

function resetTracking() {
  messageListeners = new Set();
  activeMutationObservers = new Set();
  observers = [];
}

function installFakeObservers(win) {
  class FakeIntersectionObserver {
    constructor(callback, options = {}) {
      this.callback = callback;
      this.rootMargin = options.rootMargin ?? "";
      this.disconnected = false;
      this.target = null;
      observers.push(this);
    }
    observe(target) { this.target = target; }
    unobserve() {}
    disconnect() { this.disconnected = true; }
    takeRecords() { return []; }
    fire(isIntersecting) {
      if (this.disconnected || !this.target) return;
      this.callback([{ isIntersecting, target: this.target }], this);
    }
  }
  Object.defineProperty(globalThis, "IntersectionObserver", { value: FakeIntersectionObserver, configurable: true, writable: true });
  Object.defineProperty(win, "IntersectionObserver", { value: FakeIntersectionObserver, configurable: true, writable: true });
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "danil-chat-visual-"));
  dom = new JSDOM('<main id="root"></main>', { url: "http://localhost" });
  const win = dom.window;

  // JSDOM does not implement HTMLDialogElement.showModal/show/close.
  const dialogProto = win.HTMLDialogElement?.prototype ?? win.HTMLElement.prototype;
  dialogProto.showModal ??= function showModal() { this.setAttribute("open", ""); };
  dialogProto.show ??= function show() { this.setAttribute("open", ""); };
  dialogProto.close ??= function close() { this.removeAttribute("open"); };

  const origAdd = win.addEventListener.bind(win);
  const origRemove = win.removeEventListener.bind(win);
  win.addEventListener = (type, listener, options) => {
    if (type === "message") messageListeners.add(listener);
    return origAdd(type, listener, options);
  };
  win.removeEventListener = (type, listener, options) => {
    if (type === "message") messageListeners.delete(listener);
    return origRemove(type, listener, options);
  };

  originalMO = win.MutationObserver;
  class TrackedMutationObserver {
    constructor(callback) { this.callback = callback; }
    observe() { activeMutationObservers.add(this); }
    disconnect() { activeMutationObservers.delete(this); }
    takeRecords() { return []; }
  }
  win.MutationObserver = TrackedMutationObserver;

  for (const key of [
    "window", "document", "navigator", "localStorage", "HTMLElement",
    "Element", "SVGElement", "Node", "MutationObserver", "Event",
    "CustomEvent", "MessageEvent", "getComputedStyle",
  ]) {
    Object.defineProperty(globalThis, key, {
      value: key === "window" ? win : win[key],
      configurable: true,
      writable: true,
    });
  }
  originalIO = globalThis.IntersectionObserver;
  win.localStorage.setItem("harness:lengua", "es");

  await build({
    configFile: false,
    logLevel: "silent",
    plugins: [solid()],
    resolve: { conditions: ["browser"] },
    build: {
      outDir: dir,
      target: "esnext",
      minify: false,
      lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" },
    },
  });
  fixture = await import(pathToFileURL(join(dir, "fixture.mjs")).href);
});

after(async () => {
  Object.defineProperty(globalThis, "IntersectionObserver", { value: originalIO, configurable: true, writable: true });
  if (dom?.window && originalMO) dom.window.MutationObserver = originalMO;
  dom?.window.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

function dispatchHeight(frame, height) {
  dom.window.dispatchEvent(new dom.window.MessageEvent("message", {
    origin: "null",
    source: frame.contentWindow,
    data: { type: fixture.VISUAL_HEIGHT_EVENT, height },
  }));
}

test("ChatVisual loads on enter, suspends offscreen releasing budget/listeners with preserved height, and remounts cleanly", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetTracking();
  installFakeObservers(dom.window);
  const root = document.getElementById("root");
  root.replaceChildren();

  let reads = 0;
  const mounted = fixture.mountChatVisual(root, {
    read: async () => {
      reads += 1;
      return `<p>Visual #${reads}</p>`;
    },
  });

  try {
    const container = root.querySelector('[data-chat-visual="chart.html"]');
    assert.ok(container);
    assert.equal(observers.length, 2);
    const [mountObs, keepAliveObs] = observers;
    assert.equal(mountObs.rootMargin, "300px");
    assert.equal(keepAliveObs.rootMargin, "1000px");

    // Initially offscreen: no iframe, no read, no budget claimed, no global listeners, no spinner.
    assert.equal(reads, 0);
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);
    assert.equal(messageListeners.size, 0);
    assert.equal(activeMutationObservers.size, 0);
    assert.equal(root.querySelector("[data-spinner]"), null);

    // Enters 300px near viewport -> loads, claims 1 slot, mounts iframe and attaches listeners.
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();

    const frame1 = root.querySelector("iframe");
    assert.ok(frame1, "iframe must mount upon entering viewport");
    assert.equal(reads, 1);
    assert.equal(countFreeBudgetSlots(mounted.budget), 15);
    assert.equal(messageListeners.size, 1);
    assert.equal(activeMutationObservers.size, 1);

    // Measure height via postMessage -> paints and updates visual-height.
    dispatchHeight(frame1, 540);
    await flushMicrotasks();
    assert.equal(frame1.style.height, "540px");
    assert.equal(root.querySelector("[data-chat-visual-loading]"), null);

    // Leaves 300px only (still inside 1000px): stays mounted.
    mountObs.fire(false);
    t.mock.timers.tick(3000);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), frame1);

    // Leaves 1000px and stays offscreen past grace delay (1500ms) -> suspends.
    keepAliveObs.fire(false);
    t.mock.timers.tick(1499);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), frame1, "must not suspend before grace delay");

    t.mock.timers.tick(1);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), null, "iframe must unmount when suspended");
    assert.equal(countFreeBudgetSlots(mounted.budget), 16, "budget slot must be released on suspend");
    assert.equal(messageListeners.size, 0, "message listener must disconnect on suspend");
    assert.equal(activeMutationObservers.size, 0, "MutationObserver must disconnect on suspend");
    assert.equal(container.style.height, "540px", "container must preserve measured height with zero layout shift");
    assert.ok(root.querySelector("[data-chat-visual-suspended]"), "suspended placeholder marker present");
    assert.equal(root.querySelector("[data-spinner]"), null, "no offscreen spinner animation while suspended");
    assert.equal(mounted.state.get("visual-height:1"), 540);

    // Re-enters 300px -> reclaims budget, keeps reserved height while loading, remounts cleanly.
    keepAliveObs.fire(true);
    mountObs.fire(true);
    assert.equal(container.style.height, "540px", "reserved height holds while reloading");
    await flushMicrotasks();

    const frame2 = root.querySelector("iframe");
    assert.ok(frame2, "iframe must remount upon re-entering viewport");
    assert.notEqual(frame2, frame1);
    assert.equal(reads, 2);
    assert.equal(countFreeBudgetSlots(mounted.budget), 15);
    assert.equal(messageListeners.size, 1);
    assert.equal(activeMutationObservers.size, 1);
    assert.equal(frame2.style.height, "540px");

    dispatchHeight(frame2, 540);
    await flushMicrotasks();
    assert.equal(container.style.height, "", "painted iframe drives height directly again");
  } finally {
    mounted.dispose();
  }
  assert.equal(messageListeners.size, 0);
  assert.equal(activeMutationObservers.size, 0);
  assert.equal(countFreeBudgetSlots(mounted.budget), 16);
});

test("ChatVisual NEVER suspends while expanded() is true and suspends only after collapsing if still offscreen", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetTracking();
  installFakeObservers(dom.window);
  const root = document.getElementById("root");
  root.replaceChildren();

  const mounted = fixture.mountChatVisual(root, {
    read: async () => "<p>Modal visual</p>",
  });

  try {
    const [mountObs, keepAliveObs] = observers;
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    const frame = root.querySelector("iframe");
    assert.ok(frame);
    dispatchHeight(frame, 420);
    await flushMicrotasks();

    // Expand modal.
    const expandBtn = root.querySelector("button[aria-expanded]");
    assert.ok(expandBtn);
    expandBtn.click();
    await flushMicrotasks();
    assert.equal(expandBtn.getAttribute("aria-expanded"), "true");

    // Leave viewport far offscreen while modal is open: must NOT suspend.
    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(5000);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), frame, "expanded modal must never suspend");
    assert.equal(countFreeBudgetSlots(mounted.budget), 15);
    assert.equal(messageListeners.size, 1);
    assert.equal(activeMutationObservers.size, 1);

    // Collapse modal while still far offscreen: suspends after grace delay.
    expandBtn.click();
    await flushMicrotasks();
    t.mock.timers.tick(1499);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), frame);
    t.mock.timers.tick(1);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);
    assert.equal(messageListeners.size, 0);
    assert.equal(activeMutationObservers.size, 0);
  } finally {
    mounted.dispose();
  }
});

test("ChatVisual closed manually releases resources immediately and does not auto-open when re-entering viewport", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetTracking();
  installFakeObservers(dom.window);
  const root = document.getElementById("root");
  root.replaceChildren();

  let reads = 0;
  const mounted = fixture.mountChatVisual(root, {
    read: async () => { reads += 1; return "<p>Closable</p>"; },
  });

  try {
    const container = root.querySelector('[data-chat-visual="chart.html"]');
    const [mountObs, keepAliveObs] = observers;
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    const frame = root.querySelector("iframe");
    assert.ok(frame);
    dispatchHeight(frame, 460);
    await flushMicrotasks();

    // Click close button (second icon button in toolbar).
    const buttons = root.querySelectorAll("button");
    buttons[buttons.length - 1].click();
    await flushMicrotasks();

    assert.equal(root.querySelector("iframe"), null);
    assert.ok(root.querySelector("[data-chat-visual-closed]"));
    assert.equal(container.style.height, "");
    assert.equal(countFreeBudgetSlots(mounted.budget), 16);
    assert.equal(messageListeners.size, 0);
    assert.equal(activeMutationObservers.size, 0);

    // Leave and re-enter viewport: must remain closed and never reload.
    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(3000);
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    assert.equal(reads, 1);
    assert.equal(root.querySelector("iframe"), null);
    assert.ok(root.querySelector("[data-chat-visual-closed]"));
  } finally {
    mounted.dispose();
  }
});

test("ChatVisual mounts normally when IntersectionObserver is undefined (jsdom/SSR fallback)", async () => {
  resetTracking();
  Object.defineProperty(globalThis, "IntersectionObserver", { value: undefined, configurable: true, writable: true });
  Object.defineProperty(dom.window, "IntersectionObserver", { value: undefined, configurable: true, writable: true });
  const root = document.getElementById("root");
  root.replaceChildren();

  const mounted = fixture.mountChatVisual(root, {
    read: async () => "<p>No IO</p>",
  });
  try {
    await flushMicrotasks();
    assert.ok(root.querySelector("iframe"), "must mount iframe immediately without IntersectionObserver");
    assert.equal(messageListeners.size, 1);
    assert.equal(activeMutationObservers.size, 1);
  } finally {
    mounted.dispose();
  }
  assert.equal(messageListeners.size, 0);
  assert.equal(activeMutationObservers.size, 0);
});

test("MessagingMcpCard suspends offscreen preserving measured height and detaching message listener", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  resetTracking();
  installFakeObservers(dom.window);
  const root = document.getElementById("root");
  root.replaceChildren();

  const dispose = fixture.mountMessagingCard(root);
  try {
    const card = root.querySelector('[data-messaging-mcp-card="conversation:conv_1"]');
    assert.ok(card);
    assert.equal(card.style.height, "220px");
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(messageListeners.size, 0);

    const [mountObs, keepAliveObs] = observers;
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();

    const frame1 = root.querySelector("iframe");
    assert.ok(frame1);
    assert.equal(messageListeners.size, 1);

    // Simulate resize event from messaging card.
    dom.window.dispatchEvent(new dom.window.MessageEvent("message", {
      origin: "https://messaging.danil.ai",
      source: frame1.contentWindow,
      data: { jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height: 360 } },
    }));
    await flushMicrotasks();
    assert.equal(card.style.height, "360px");

    // Leave viewport far offscreen past grace delay -> unmounts iframe, keeps 360px, removes listener.
    mountObs.fire(false);
    keepAliveObs.fire(false);
    t.mock.timers.tick(1500);
    await flushMicrotasks();
    assert.equal(root.querySelector("iframe"), null);
    assert.equal(card.style.height, "360px");
    assert.equal(messageListeners.size, 0);

    // Re-enter viewport -> remounts iframe at 360px and re-attaches listener.
    keepAliveObs.fire(true);
    mountObs.fire(true);
    await flushMicrotasks();
    const frame2 = root.querySelector("iframe");
    assert.ok(frame2);
    assert.equal(frame2.style.height, "360px");
    assert.equal(messageListeners.size, 1);
  } finally {
    dispose();
  }
  assert.equal(messageListeners.size, 0);
});
