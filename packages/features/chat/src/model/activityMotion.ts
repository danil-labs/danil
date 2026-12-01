import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js";
export {
  ACTIVITY_MOTIONS,
  THINKING_VERBS,
  createActivityMotionCycle,
  type ActivityMotion,
  type ThinkingVerb,
} from "../../../../ui/src/lib/chat/activityMotion.ts";

/** Only mounted, active presentation subscribes; completed history has no listeners or timers. */
export function createActivityMotionPreference(enabled: Accessor<boolean>): Accessor<boolean> {
  const [allowed, setAllowed] = createSignal(false);
  createEffect(() => {
    if (!enabled() || typeof document === "undefined") { setAllowed(false); return; }
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const refresh = () => setAllowed(!document.hidden && !media.matches);
    document.addEventListener("visibilitychange", refresh);
    media.addEventListener("change", refresh);
    refresh();
    onCleanup(() => {
      document.removeEventListener("visibilitychange", refresh);
      media.removeEventListener("change", refresh);
    });
  });
  return allowed;
}
