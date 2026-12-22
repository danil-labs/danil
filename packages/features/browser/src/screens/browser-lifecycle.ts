/**
 * The engine closes an unused Chromium by itself (cookies stay in the profile on disk) and its `closed`
 * event brings no reason. This tells that close from an unexpected one, and when the person is back.
 */
import { onCleanup } from "solid-js";

/** The engine's `DEFAULT_IDLE_CLOSE_TIMEOUT` (5 min), minus the drift between its clock and ours. */
export const IDLE_CLOSE_MS = 290_000;

/** True when a close is the engine resting: no agent connected and nothing asked of it for that long. */
export const closedByIdle = (lastUsedAt: number, now: number, agentConnected: boolean) =>
  !agentConnected && now - lastUsedAt >= IDLE_CLOSE_MS;

/** Where to reopen: the page it was on. The engine only opens `http(s)`, so anything else goes home. */
export const reopenUrl = (url: string | undefined, home: string) => (url && /^https?:\/\//i.test(url) ? url : home);

/** The part of `document` that tells who is looking. */
export type Presence = {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener: (type: "visibilitychange", listener: () => void) => void;
  removeEventListener: (type: "visibilitychange", listener: () => void) => void;
};

/** Like `document`'s visibility, but of `el`: hidden too in another tab of the panel or with the panel closed. */
export function watchPresence(el: HTMLElement): Presence {
  const listeners = new Set<() => void>();
  let onScreen = true;
  const now = (): DocumentVisibilityState => (onScreen && document.visibilityState !== "hidden" ? "visible" : "hidden");
  let seen = now();
  const update = () => {
    if (now() === seen) return;
    seen = now();
    for (const notify of [...listeners]) notify();
  };
  const observer = new IntersectionObserver((entries) => {
    const last = entries.at(-1);
    if (!last) return;
    onScreen = last.isIntersecting && last.intersectionRatio > 0;
    update();
  });
  observer.observe(el);
  document.addEventListener("visibilitychange", update);
  onCleanup(() => {
    observer.disconnect();
    document.removeEventListener("visibilitychange", update);
  });
  return {
    get visibilityState() { return seen; },
    addEventListener: (_type: "visibilitychange", listener: () => void) => { listeners.add(listener); },
    removeEventListener: (_type: "visibilitychange", listener: () => void) => { listeners.delete(listener); },
  };
}
