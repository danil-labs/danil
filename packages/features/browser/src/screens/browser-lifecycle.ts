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

/** Calls `onReturn` each time `el` goes from out of sight (another tab, a closed panel, a hidden window) to in sight. */
export function watchReturn(el: HTMLElement, onReturn: () => void) {
  let onScreen = true;
  let seen = true;
  const update = () => {
    const next = onScreen && document.visibilityState !== "hidden";
    const back = next && !seen;
    seen = next;
    if (back) onReturn();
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
}
