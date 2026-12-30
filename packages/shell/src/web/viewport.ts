/**
 * Locks the web root viewport to `window.visualViewport` on iPadOS, iOS and
 * touch browsers so WebKit cannot scroll the root document behind the status
 * bar or push the composer off-screen while typing.
 */

type EventTargetLike = {
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
};

export type ViewportVisual = EventTargetLike & {
  height: number;
  offsetTop: number;
  scale: number;
};

export type ViewportElement = {
  style: Partial<CSSStyleDeclaration>;
  scrollTop?: number;
  scrollLeft?: number;
};

export type ViewportDocument = EventTargetLike & {
  documentElement: ViewportElement & { scrollTop: number; scrollLeft: number };
  body: (ViewportElement & { scrollTop: number; scrollLeft: number }) | null;
  getElementById: (id: string) => ViewportElement | null;
  querySelector: (selector: string) => unknown;
};

export type ViewportWindow = EventTargetLike & {
  navigator?: Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints">;
  matchMedia?: (query: string) => { matches: boolean };
  visualViewport?: ViewportVisual | null;
  document?: ViewportDocument;
  scrollX?: number;
  scrollY?: number;
  scrollTo?: (x: number, y: number) => void;
  requestAnimationFrame?: (callback: FrameRequestCallback) => number;
  cancelAnimationFrame?: (handle: number) => void;
};

type DocumentStyleSnapshot = {
  position: string;
  inset: string;
  top: string;
  right: string;
  bottom: string;
  left: string;
  width: string;
  height: string;
  overflow: string;
  overscrollBehavior: string;
};

type RootStyleSnapshot = {
  position: string;
  left: string;
  right: string;
  top: string;
  height: string;
  overflow: string;
};

const IOS_UA = /iPad|iPhone|iPod/;
const PINCH_ZOOM_THRESHOLD = 1.01;

function hasStyle(value: unknown): value is ViewportElement {
  return typeof value === "object" && value !== null && "style" in value && typeof (value as { style?: unknown }).style === "object" && (value as { style?: unknown }).style !== null;
}

function snapshotDocumentStyle(style: Partial<CSSStyleDeclaration>): DocumentStyleSnapshot {
  return {
    position: style.position ?? "",
    inset: style.inset ?? "",
    top: style.top ?? "",
    right: style.right ?? "",
    bottom: style.bottom ?? "",
    left: style.left ?? "",
    width: style.width ?? "",
    height: style.height ?? "",
    overflow: style.overflow ?? "",
    overscrollBehavior: style.overscrollBehavior ?? "",
  };
}

function lockDocumentStyle(style: Partial<CSSStyleDeclaration>): void {
  style.position = "fixed";
  style.inset = "0";
  style.top = "0";
  style.right = "0";
  style.bottom = "0";
  style.left = "0";
  style.width = "100%";
  style.height = "100%";
  style.overflow = "hidden";
  style.overscrollBehavior = "none";
}

function restoreDocumentStyle(style: Partial<CSSStyleDeclaration>, previous: DocumentStyleSnapshot): void {
  style.position = previous.position;
  style.inset = previous.inset;
  style.top = previous.top;
  style.right = previous.right;
  style.bottom = previous.bottom;
  style.left = previous.left;
  style.width = previous.width;
  style.height = previous.height;
  style.overflow = previous.overflow;
  style.overscrollBehavior = previous.overscrollBehavior;
}

function snapshotRootStyle(style: Partial<CSSStyleDeclaration>): RootStyleSnapshot {
  return {
    position: style.position ?? "",
    left: style.left ?? "",
    right: style.right ?? "",
    top: style.top ?? "",
    height: style.height ?? "",
    overflow: style.overflow ?? "",
  };
}

function restoreRootStyle(style: Partial<CSSStyleDeclaration>, previous: RootStyleSnapshot): void {
  style.position = previous.position;
  style.left = previous.left;
  style.right = previous.right;
  style.top = previous.top;
  style.height = previous.height;
  style.overflow = previous.overflow;
}

/** Detects iPadOS (including desktop-class Safari with Magic Keyboard), iOS and coarse-pointer touch browsers. */
export function shouldPinWebViewport(
  win: Pick<ViewportWindow, "navigator" | "matchMedia"> | undefined = typeof window === "undefined" ? undefined : window,
): boolean {
  if (!win) return false;
  const nav = win.navigator;
  if (IOS_UA.test(nav?.userAgent ?? "")) return true;
  if (nav?.platform === "MacIntel" && (nav.maxTouchPoints ?? 0) > 1) return true;
  try {
    return win.matchMedia?.("(pointer: coarse)").matches === true;
  } catch {
    return false;
  }
}

/** Pins `#root` and `.pwa-status-band` to `visualViewport` and cancels root document scroll on iPadOS/iOS/touch. */
export function pinWebViewport(
  win: ViewportWindow | undefined = typeof window === "undefined" ? undefined : window,
): () => void {
  if (!win || !shouldPinWebViewport(win)) return () => {};
  const viewport = win.visualViewport;
  const doc = win.document;
  const root = doc?.getElementById("root") ?? null;
  if (!viewport || !doc || !root) return () => {};

  const docEl = doc.documentElement;
  const body = doc.body;
  const previousHtml = snapshotDocumentStyle(docEl.style);
  const previousBody = body ? snapshotDocumentStyle(body.style) : null;
  const previousRoot = snapshotRootStyle(root.style);

  let applied = false;
  let pinnedBand: ViewportElement | null = null;
  let previousBandTop = "";
  let frame: number | null = null;
  let disposed = false;

  const cancelFrame = () => {
    if (frame === null) return;
    win.cancelAnimationFrame?.(frame);
    frame = null;
  };

  const resetScroll = () => {
    const bodyScrollTop = body?.scrollTop ?? 0;
    const bodyScrollLeft = body?.scrollLeft ?? 0;
    if (
      (win.scrollY ?? 0) !== 0
      || (win.scrollX ?? 0) !== 0
      || docEl.scrollTop !== 0
      || docEl.scrollLeft !== 0
      || bodyScrollTop !== 0
      || bodyScrollLeft !== 0
    ) {
      win.scrollTo?.(0, 0);
      docEl.scrollTop = 0;
      docEl.scrollLeft = 0;
      if (body) {
        body.scrollTop = 0;
        body.scrollLeft = 0;
      }
    }
  };

  const sync = () => {
    if (disposed) return;
    if (typeof viewport.scale === "number" && viewport.scale > PINCH_ZOOM_THRESHOLD) return;

    if (!applied) {
      lockDocumentStyle(docEl.style);
      if (body) lockDocumentStyle(body.style);
      root.style.position = "fixed";
      root.style.left = "0";
      root.style.right = "0";
      root.style.overflow = "hidden";
      applied = true;
    }

    const top = Number.isFinite(viewport.offsetTop) ? Math.max(0, Math.round(viewport.offsetTop)) : 0;
    root.style.top = `${top}px`;
    if (Number.isFinite(viewport.height) && viewport.height > 0) {
      root.style.height = `${Math.round(viewport.height)}px`;
    }

    const found = pinnedBand ?? doc.querySelector(".pwa-status-band");
    if (hasStyle(found)) {
      if (!pinnedBand) {
        pinnedBand = found;
        previousBandTop = found.style.top ?? "";
      }
      found.style.top = `${top}px`;
    }

    resetScroll();
  };

  const onFocus = () => {
    sync();
    cancelFrame();
    if (typeof win.requestAnimationFrame === "function") {
      frame = win.requestAnimationFrame(() => {
        frame = null;
        sync();
      });
    }
  };

  sync();
  viewport.addEventListener("resize", sync);
  viewport.addEventListener("scroll", sync);
  win.addEventListener("resize", sync);
  win.addEventListener("scroll", sync);
  doc.addEventListener("focusin", onFocus);
  doc.addEventListener("focusout", onFocus);

  return () => {
    if (disposed) return;
    disposed = true;
    cancelFrame();
    viewport.removeEventListener("resize", sync);
    viewport.removeEventListener("scroll", sync);
    win.removeEventListener("resize", sync);
    win.removeEventListener("scroll", sync);
    doc.removeEventListener("focusin", onFocus);
    doc.removeEventListener("focusout", onFocus);
    if (applied) {
      restoreDocumentStyle(docEl.style, previousHtml);
      if (body && previousBody) restoreDocumentStyle(body.style, previousBody);
      restoreRootStyle(root.style, previousRoot);
    }
    if (pinnedBand) pinnedBand.style.top = previousBandTop;
  };
}
