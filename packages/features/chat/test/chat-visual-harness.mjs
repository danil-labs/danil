import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const desktopRequire = createRequire(new URL("../../../../apps/desktop/package.json", import.meta.url));
const { JSDOM } = desktopRequire("jsdom");
const { build } = await import(pathToFileURL(desktopRequire.resolve("vite")).href);
const { default: solid } = await import(pathToFileURL(desktopRequire.resolve("vite-plugin-solid")).href);

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "chat-visual-fixture.tsx");
const MOCK_PROXY_ID = "\0mock-messaging-connect";

export const flushMicrotasks = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

export function countFreeBudgetSlots(budget) {
  const releases = [];
  while (true) {
    const release = budget.claim();
    if (!release) break;
    releases.push(release);
  }
  for (const release of releases) release();
  return releases.length;
}

export async function createChatVisualHarness(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), "danil-chat-visual-"));
  const dom = new JSDOM('<main id="root"></main>', { url: "http://localhost" });
  const win = dom.window;

  const dialogProto = win.HTMLDialogElement?.prototype ?? win.HTMLElement.prototype;
  dialogProto.showModal ??= function showModal() { this.setAttribute("open", ""); };
  dialogProto.show ??= function show() { this.setAttribute("open", ""); };
  dialogProto.close ??= function close() { this.removeAttribute("open"); };

  const state = {
    messageListeners: new Set(),
    activeMutationObservers: new Set(),
    observers: [],
  };

  const origAdd = win.addEventListener.bind(win);
  const origRemove = win.removeEventListener.bind(win);
  win.addEventListener = (type, listener, listenerOptions) => {
    if (type === "message") state.messageListeners.add(listener);
    return origAdd(type, listener, listenerOptions);
  };
  win.removeEventListener = (type, listener, listenerOptions) => {
    if (type === "message") state.messageListeners.delete(listener);
    return origRemove(type, listener, listenerOptions);
  };

  const originalMO = win.MutationObserver;
  class TrackedMutationObserver {
    constructor(callback) { this.callback = callback; }
    observe() { state.activeMutationObservers.add(this); }
    disconnect() { state.activeMutationObservers.delete(this); }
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
  const originalIO = globalThis.IntersectionObserver;
  win.localStorage.setItem("harness:lengua", "es");

  const plugins = [solid()];
  if (options.mockMessagingProxy) {
    plugins.unshift({
      name: "mock-messaging-connect",
      enforce: "pre",
      resolveId(source) {
        if (source === "../queries/messaging-connect" || source.endsWith("/queries/messaging-connect")) {
          return MOCK_PROXY_ID;
        }
        return null;
      },
      load(id) {
        if (id !== MOCK_PROXY_ID) return null;
        return "export function proxyMessagingCardHttp(req) { return globalThis.__mockProxyMessagingCardHttp(req); }";
      },
    });
  }

  await build({
    configFile: false,
    logLevel: "silent",
    plugins,
    resolve: { conditions: ["browser"] },
    build: {
      outDir: dir,
      target: "esnext",
      minify: false,
      lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" },
    },
  });
  const fixture = await import(pathToFileURL(join(dir, "fixture.mjs")).href);

  const installFakeObservers = () => {
    class FakeIntersectionObserver {
      constructor(callback, ioOptions = {}) {
        this.callback = callback;
        this.root = ioOptions.root ?? null;
        this.rootMargin = ioOptions.rootMargin ?? "";
        this.disconnected = false;
        this.target = null;
        state.observers.push(this);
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
  };

  return {
    dom,
    fixture,
    state,
    reset() {
      state.messageListeners = new Set();
      state.activeMutationObservers = new Set();
      state.observers = [];
      const root = document.getElementById("root");
      root.replaceChildren();
      return root;
    },
    installFakeObservers,
    disableIntersectionObserver() {
      Object.defineProperty(globalThis, "IntersectionObserver", { value: undefined, configurable: true, writable: true });
      Object.defineProperty(win, "IntersectionObserver", { value: undefined, configurable: true, writable: true });
    },
    dispatchHeight(frame, height) {
      win.dispatchEvent(new win.MessageEvent("message", {
        origin: "null",
        source: frame.contentWindow,
        data: { type: fixture.VISUAL_HEIGHT_EVENT, height },
      }));
    },
    async cleanup() {
      delete globalThis.__mockProxyMessagingCardHttp;
      Object.defineProperty(globalThis, "IntersectionObserver", { value: originalIO, configurable: true, writable: true });
      if (win && originalMO) win.MutationObserver = originalMO;
      win.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
