import { createEffect, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { createActivityMotionCycle, createActivityMotionPreference } from "../../model/activityMotion";
import "./activity-indicator.css";
import { createNow } from "../../../../../ui/src/lib/sharedClock";
import { t } from "../../../../../ui/src/lib/i18n";

const PARTICLES = Array.from({ length: 13 }, (_, index) => index);

/** Lifecycle is supplied by the caller; this component only owns motion and its resources. */
export function ActivityIndicator(props: { paused?: boolean; active?: boolean; mode?: "running" | "paused" | "finished" }) {
  const cycle = createActivityMotionCycle();
  const [motion, setMotion] = createSignal(cycle.initial);
  const [mounted, setMounted] = createSignal(false);
  const preference = createActivityMotionPreference(mounted);
  const mode = () => props.mode ?? (props.active === false ? "finished" : props.paused ? "paused" : "running");
  const paused = () => mode() !== "running" || !preference();
  createEffect(() => {
    if (mode() !== "finished") { setMounted(true); return; }
    if (!mounted()) return;
    const exit = setTimeout(() => setMounted(false), 250);
    onCleanup(() => clearTimeout(exit));
  });
  createEffect(() => {
    if (!mounted() || paused()) return;
    motion();
    const change = setTimeout(() => setMotion(cycle.next()), 6_000 + Math.random() * 2_000);
    onCleanup(() => clearTimeout(change));
  });
  return <span class="activity-dots-slot" classList={{ "activity-dots-exited": mode() !== "running" }} aria-hidden="true" data-activity-slot="">
    <Show when={mounted()}>
      <span class="activity-motion" classList={{ "activity-motion-paused": paused() }} data-activity-dots="">
        <span class="activity-motion-layer activity-motion-selected" data-activity-variant={motion()}>
          <span class={`activity-loader-${motion()}`}>
            <Switch fallback={<span class="container"><span class="dot" /><span class="dot" /><span class="dot" /></span>}>
              <Match when={motion() === "quantum"}><span class="container"><For each={PARTICLES}>{() => <span class="particle" />}</For></span></Match>
              <Match when={motion() === "jellyTriangle"}>
                <span class="container">
                  <span class="dot" />
                  <span class="dot" />
                  <span class="dot" />
                  <span class="traveler" />
                </span>
              </Match>
            </Switch>
          </span>
        </span>
      </span>
    </Show>
  </span>;
}

const THINKING_WORDS = ["thinking", "pondering", "mulling", "connecting_dots", "ruminating", "distilling", "polishing", "scheming", "splitting_hairs", "plotting", "cooking", "kneading"] as const;
function ThinkingWords() {
  const now = createNow();
  return <>{t(`chat.turn.verb.${THINKING_WORDS[Math.floor(now() / 6000) % THINKING_WORDS.length]}`)}…</>;
}

export function ActivityCaption(props: { active: boolean; text: string; thinking?: boolean }) {
  const preference = createActivityMotionPreference(() => props.active);
  return <span class="activity-caption min-w-0 truncate" classList={{ "activity-caption-running": props.active && preference() }} data-activity-label=""><Show when={props.active && props.thinking} fallback={props.text}><ThinkingWords /></Show></span>;
}
