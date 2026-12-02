import { cn } from "./lib/utils";

const RING_R = 4.4;
const RING_C = 2 * Math.PI * RING_R;

/** Maps remaining quota percentage to a semantic tone utility class. */
export function ringToneClass(remaining: number): string {
  if (remaining <= 20) return "text-error-strong";
  if (remaining <= 50) return "text-warning-strong";
  return "text-success-strong";
}

/** Mini circular progress ring badge tucked tightly over the top-right corner of a provider icon. */
export function QuotaRing(props: { remaining: number; stale?: boolean }) {
  const offset = () => RING_C * (1 - Math.max(0, Math.min(100, props.remaining)) / 100);
  return (
    <span
      class={cn(
        "pointer-events-none absolute top-[1px] right-[1px] grid size-[11px] place-items-center rounded-full bg-surface/90",
        props.stale && "opacity-60",
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 12 12" class="size-[11px] -rotate-90" aria-hidden="true">
        <circle
          cx="6"
          cy="6"
          r={RING_R}
          fill="none"
          stroke="currentColor"
          stroke-width="2.1"
          class="text-neutral-500/25"
        />
        <circle
          cx="6"
          cy="6"
          r={RING_R}
          fill="none"
          stroke="currentColor"
          stroke-width="2.1"
          stroke-linecap="round"
          stroke-dasharray={`${RING_C}`}
          stroke-dashoffset={`${offset()}`}
          class={ringToneClass(props.remaining)}
        />
      </svg>
    </span>
  );
}
