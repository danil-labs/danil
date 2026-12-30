import assert from "node:assert/strict";
import test from "node:test";
import {
  pinWebViewport,
  shouldPinWebViewport,
  type ViewportElement,
  type ViewportVisual,
  type ViewportWindow,
} from "../../../../packages/shell/src/web/viewport.ts";

type FakeStyle = Partial<CSSStyleDeclaration>;

function trackListeners(target: EventTarget) {
  let count = 0;
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  target.addEventListener = (...args: Parameters<EventTarget["addEventListener"]>) => {
    count++;
    add(...args);
  };
  target.removeEventListener = (...args: Parameters<EventTarget["removeEventListener"]>) => {
    count--;
    remove(...args);
  };
  return () => count;
}

function makeFakeWindow(options: {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  coarsePointer?: boolean;
  height?: number;
  offsetTop?: number;
  scale?: number;
  withBand?: boolean;
  initialHtmlStyle?: FakeStyle;
  initialBodyStyle?: FakeStyle;
  initialRootStyle?: FakeStyle;
  initialBandStyle?: FakeStyle;
} = {}) {
  const winTarget = new EventTarget();
  const docTarget = new EventTarget();
  const vpTarget = new EventTarget();
  const winListeners = trackListeners(winTarget);
  const docListeners = trackListeners(docTarget);
  const vpListeners = trackListeners(vpTarget);

  const htmlEl: ViewportElement & { scrollTop: number; scrollLeft: number } = {
    style: { ...options.initialHtmlStyle },
    scrollTop: 0,
    scrollLeft: 0,
  };
  const bodyEl: ViewportElement & { scrollTop: number; scrollLeft: number } = {
    style: { ...options.initialBodyStyle },
    scrollTop: 0,
    scrollLeft: 0,
  };
  const rootEl: ViewportElement = {
    style: { ...options.initialRootStyle },
  };
  const bandEl: ViewportElement | null = options.withBand === false ? null : {
    style: { ...options.initialBandStyle },
  };

  const visualViewport: ViewportVisual & { dispatchEvent: EventTarget["dispatchEvent"] } = Object.assign(vpTarget, {
    height: options.height ?? 980,
    offsetTop: options.offsetTop ?? 0,
    scale: options.scale ?? 1,
  });

  const scrollCalls: Array<[number, number]> = [];
  const rafQueue = new Map<number, FrameRequestCallback>();
  let nextRafId = 1;
  const cancelledRafs: number[] = [];

  const doc = Object.assign(docTarget, {
    documentElement: htmlEl,
    body: bodyEl,
    getElementById: (id: string) => (id === "root" ? rootEl : null),
    querySelector: (selector: string) => (selector === ".pwa-status-band" ? bandEl : null),
  });

  const win: ViewportWindow & { scrollX: number; scrollY: number; dispatchEvent: EventTarget["dispatchEvent"] } = Object.assign(
    winTarget,
    {
      navigator: {
        userAgent: options.userAgent ?? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
        platform: options.platform ?? "MacIntel",
        maxTouchPoints: options.maxTouchPoints ?? 5,
      },
      matchMedia: (query: string) => ({
        matches: query === "(pointer: coarse)" ? (options.coarsePointer ?? false) : false,
      }),
      visualViewport,
      document: doc,
      scrollX: 0,
      scrollY: 0,
      scrollTo(x: number, y: number) {
        scrollCalls.push([x, y]);
        win.scrollX = x;
        win.scrollY = y;
      },
      requestAnimationFrame(cb: FrameRequestCallback) {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      },
      cancelAnimationFrame(id: number) {
        cancelledRafs.push(id);
        rafQueue.delete(id);
      },
    },
  );

  const flushRaf = () => {
    const pending = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of pending) cb(16);
  };

  return {
    win,
    doc,
    visualViewport,
    htmlEl,
    bodyEl,
    rootEl,
    bandEl,
    scrollCalls,
    rafQueue,
    cancelledRafs,
    flushRaf,
    listenerCount: () => winListeners() + docListeners() + vpListeners(),
  };
}

test("detects iPadOS (MacIntel with touch points even with pointer: fine), iOS UA and coarse pointer, excluding desktop", () => {
  const ipadMagicKeyboard = makeFakeWindow({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 5,
    coarsePointer: false,
  });
  assert.equal(shouldPinWebViewport(ipadMagicKeyboard.win), true);

  const iphone = makeFakeWindow({
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15",
    platform: "iPhone",
    maxTouchPoints: 5,
    coarsePointer: false,
  });
  assert.equal(shouldPinWebViewport(iphone.win), true);

  const coarseTouch = makeFakeWindow({
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0",
    platform: "Linux x86_64",
    maxTouchPoints: 1,
    coarsePointer: true,
  });
  assert.equal(shouldPinWebViewport(coarseTouch.win), true);

  const macDesktop = makeFakeWindow({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 0,
    coarsePointer: false,
  });
  assert.equal(shouldPinWebViewport(macDesktop.win), false);
});

test("pins html, body, #root and .pwa-status-band and tracks visualViewport resize and offsetTop", () => {
  const env = makeFakeWindow({ height: 1024, offsetTop: 0 });
  const dispose = pinWebViewport(env.win);

  assert.equal(env.htmlEl.style.position, "fixed");
  assert.equal(env.htmlEl.style.inset, "0");
  assert.equal(env.htmlEl.style.width, "100%");
  assert.equal(env.htmlEl.style.height, "100%");
  assert.equal(env.htmlEl.style.overflow, "hidden");
  assert.equal(env.htmlEl.style.overscrollBehavior, "none");

  assert.equal(env.bodyEl.style.position, "fixed");
  assert.equal(env.bodyEl.style.overscrollBehavior, "none");

  assert.equal(env.rootEl.style.position, "fixed");
  assert.equal(env.rootEl.style.left, "0");
  assert.equal(env.rootEl.style.right, "0");
  assert.equal(env.rootEl.style.overflow, "hidden");
  assert.equal(env.rootEl.style.top, "0px");
  assert.equal(env.rootEl.style.height, "1024px");
  assert.equal(env.bandEl?.style.top, "0px");

  env.visualViewport.height = 612.4;
  env.visualViewport.offsetTop = 28.6;
  env.visualViewport.dispatchEvent(new Event("resize"));

  assert.equal(env.rootEl.style.top, "29px");
  assert.equal(env.rootEl.style.height, "612px");
  assert.equal(env.bandEl?.style.top, "29px");

  env.visualViewport.offsetTop = -14;
  env.visualViewport.dispatchEvent(new Event("scroll"));
  assert.equal(env.rootEl.style.top, "0px");
  assert.equal(env.bandEl?.style.top, "0px");

  dispose();
});

test("resets window scrollY and root scrollTop on scroll and focusin/focusout including next animation frame", () => {
  const env = makeFakeWindow({ height: 900, offsetTop: 0 });
  const dispose = pinWebViewport(env.win);
  assert.equal(env.scrollCalls.length, 0);

  env.win.scrollY = 140;
  env.htmlEl.scrollTop = 140;
  env.bodyEl.scrollTop = 80;
  env.win.dispatchEvent(new Event("scroll"));

  assert.deepEqual(env.scrollCalls, [[0, 0]]);
  assert.equal(env.win.scrollY, 0);
  assert.equal(env.htmlEl.scrollTop, 0);
  assert.equal(env.bodyEl.scrollTop, 0);

  // WebKit can apply document scroll both synchronously on focusin and on the following frame.
  env.win.scrollY = 96;
  env.htmlEl.scrollTop = 96;
  env.doc.dispatchEvent(new Event("focusin"));
  assert.equal(env.win.scrollY, 0);
  assert.equal(env.htmlEl.scrollTop, 0);
  assert.equal(env.rafQueue.size, 1);

  env.win.scrollY = 210;
  env.bodyEl.scrollTop = 210;
  env.visualViewport.height = 540;
  env.visualViewport.offsetTop = 16;
  env.flushRaf();

  assert.equal(env.win.scrollY, 0);
  assert.equal(env.bodyEl.scrollTop, 0);
  assert.equal(env.rootEl.style.height, "540px");
  assert.equal(env.rootEl.style.top, "16px");
  assert.equal(env.bandEl?.style.top, "16px");

  env.htmlEl.scrollTop = 48;
  env.doc.dispatchEvent(new Event("focusout"));
  assert.equal(env.htmlEl.scrollTop, 0);
  assert.equal(env.rafQueue.size, 1);
  env.flushRaf();
  assert.equal(env.rafQueue.size, 0);

  dispose();
});

test("no-op on non-touch desktop and when pinch-zoomed (scale > 1.01)", () => {
  const desktop = makeFakeWindow({
    platform: "MacIntel",
    maxTouchPoints: 0,
    coarsePointer: false,
    height: 900,
  });
  const stopDesktop = pinWebViewport(desktop.win);
  assert.equal(desktop.listenerCount(), 0);
  assert.equal(desktop.rootEl.style.position, undefined);
  assert.equal(desktop.htmlEl.style.position, undefined);
  stopDesktop();

  // Already zoomed at init: leaves #root untouched.
  const zoomedInit = makeFakeWindow({ height: 500, scale: 1.5 });
  const stopZoomed = pinWebViewport(zoomedInit.win);
  assert.equal(zoomedInit.rootEl.style.height, undefined);
  assert.equal(zoomedInit.rootEl.style.position, undefined);
  stopZoomed();

  // Pinch-zoom after init: does not shrink #root or fight scroll while zoomed.
  const ipad = makeFakeWindow({ height: 1024, scale: 1 });
  const stopIpad = pinWebViewport(ipad.win);
  assert.equal(ipad.rootEl.style.height, "1024px");

  ipad.visualViewport.scale = 1.6;
  ipad.visualViewport.height = 640;
  ipad.visualViewport.offsetTop = 120;
  ipad.win.scrollY = 50;
  ipad.visualViewport.dispatchEvent(new Event("resize"));

  assert.equal(ipad.rootEl.style.height, "1024px");
  assert.equal(ipad.rootEl.style.top, "0px");
  assert.equal(ipad.scrollCalls.length, 0);
  stopIpad();
});

test("dispose restores previous styles, removes all listeners and cancels pending animation frame", () => {
  const env = makeFakeWindow({
    height: 820,
    offsetTop: 12,
    initialHtmlStyle: { position: "relative", overflow: "auto", overscrollBehavior: "contain" },
    initialBodyStyle: { position: "static", height: "auto" },
    initialRootStyle: { position: "relative", top: "4px", height: "100%" },
    initialBandStyle: { top: "2px" },
  });

  const dispose = pinWebViewport(env.win);
  assert.ok(env.listenerCount() > 0);
  env.doc.dispatchEvent(new Event("focusin"));
  assert.equal(env.rafQueue.size, 1);

  dispose();
  assert.equal(env.listenerCount(), 0);
  assert.equal(env.rafQueue.size, 0);
  assert.equal(env.cancelledRafs.length, 1);

  assert.equal(env.htmlEl.style.position, "relative");
  assert.equal(env.htmlEl.style.overflow, "auto");
  assert.equal(env.htmlEl.style.overscrollBehavior, "contain");
  assert.equal(env.bodyEl.style.position, "static");
  assert.equal(env.bodyEl.style.height, "auto");
  assert.equal(env.rootEl.style.position, "relative");
  assert.equal(env.rootEl.style.top, "4px");
  assert.equal(env.rootEl.style.height, "100%");
  assert.equal(env.bandEl?.style.top, "2px");

  // Further events after dispose do nothing and calling dispose again is safe.
  env.visualViewport.height = 500;
  env.visualViewport.dispatchEvent(new Event("resize"));
  assert.equal(env.rootEl.style.height, "100%");
  dispose();
});
