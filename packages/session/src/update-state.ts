import { createSignal } from "solid-js";

export const [newBuild, setNewBuild] = createSignal<string | null>(null);

/** How many `UpdateNotice` are mounted: the session gate and the window's notice layer each mount one, and they overlap. */
const [notices, setNotices] = createSignal(0);
/** Whether an `UpdateNotice` is on screen; before that nothing on screen is at stake and a reload is the way out. */
export const updateNoticeReady = () => notices() > 0;
/** An `UpdateNotice` mounted; the returned function says it unmounted. Counted, so the gate leaving does not hide the window's. */
export function noticeMounted() {
  setNotices(count => count + 1);
  return () => setNotices(count => count - 1);
}

/**
 * A chunk that is gone under the app on screen: the tab is behind even if the check has not said so yet.
 * The notice says it now, or as soon as one mounts; true when one is on screen.
 */
export function noticeStaleChunk() {
  setNewBuild("stale");
  return updateNoticeReady();
}
