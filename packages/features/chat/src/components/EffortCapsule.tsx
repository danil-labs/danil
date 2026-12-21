import Star from "lucide-solid/icons/star";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { RETARDO_TOOLTIP, TooltipContent, TooltipRoot, TooltipTrigger } from "../../../../ui/src/Tooltip";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import {
  effortDotRows,
  effortIndexAfterDrag,
  effortLeanPx,
  effortNearestIndex,
  effortSlotSpec,
  effortStepPct,
  type EffortLevelOption,
} from "../model/effortCapsule";
import { nombreDeNivel } from "./model-picker-types";

type SlotCandidate = { star: boolean; text: string };

type DisplayedSlot = {
  kind: "info" | "warn" | "";
  star: boolean;
  text: string;
  dotsLeft: number;
};

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function EffortCapsule(props: {
  levels: readonly EffortLevelOption[];
  value: string;
  defaultEffort?: string | null;
  isCredits: boolean;
  onChange: (value: string) => void;
}) {
  let capsuleEl: HTMLDivElement | undefined;
  let measureEl: HTMLSpanElement | undefined;
  let thumbEl: HTMLSpanElement | undefined;

  const [capWidth, setCapWidth] = createSignal(0);
  const [tooltipWanted, setTooltipOpen] = createSignal(false);
  const [dragging, setDragging] = createSignal(false);
  // Al arrastrar, el globo sigue abierto y cambia con el nivel: es justo cuando se decide.
  const tooltipOpen = () => tooltipWanted() || dragging();
  const [lean, setLean] = createSignal(0);
  const [kbdFocus, setKbdFocus] = createSignal(false);

  const [slotOut, setSlotOut] = createSignal(true);
  const [shownSlot, setShownSlot] = createSignal<DisplayedSlot>({ kind: "", star: false, text: "", dotsLeft: 8 });
  const [chipOut, setChipOut] = createSignal(false);
  const [shownChip, setShownChip] = createSignal<{ label: string; warn: boolean }>({ label: "", warn: false });

  let viaKeyboard = false;
  let dragPointerId: number | null = null;
  let lastSlotKey: string | undefined;
  let lastChipKey: string | undefined;
  let slotTimer: ReturnType<typeof setTimeout> | undefined;
  let chipTimer: ReturnType<typeof setTimeout> | undefined;

  const idx = createMemo(() => {
    const i = props.levels.findIndex((o) => o.value === props.value);
    return i >= 0 ? i : 0;
  });
  const recIdx = createMemo(() => (props.defaultEffort ? props.levels.findIndex((o) => o.value === props.defaultEffort) : -1));
  const stepPct = (index: number) => effortStepPct(index, props.levels.length);
  const dotRows = createMemo(() => effortDotRows(idx(), props.levels.length));
  const slotSpec = createMemo(() => {
    const raw = effortSlotSpec(props.levels, idx(), recIdx(), props.isCredits);
    if (!raw) return null;
    return {
      kind: raw.kind,
      fit: raw.fit.map((c) => ({ star: c.star, text: c.key ? t(c.key) : "" })),
      tip: raw.tipKeys.map((k) => t(k)).join(" "),
    };
  });
  const tipText = createMemo(() => {
    const spec = slotSpec();
    return spec ? spec.tip : "";
  });

  const centers = () => {
    // Ancho de layout (sin borde ni transformaciones): el panel entra escalado y `getBoundingClientRect` lo mediría corto.
    const W = capsuleEl?.clientWidth || capWidth();
    return { W, xs: props.levels.map((_, i) => (W * stepPct(i)) / 100 - 13) };
  };

  const fillWidthStyle = createMemo(() => {
    const i = idx();
    const l = lean();
    const W = capWidth();
    if (W > 0 && (dragging() || l !== 0)) {
      const center = (W * stepPct(i)) / 100 - 13;
      return `${Math.min(W, Math.max(44, center + 13 + l))}px`;
    }
    return `max(44px, ${stepPct(i)}%)`;
  });

  const selectIndex = (next: number, fromUser: boolean) => {
    const clamped = Math.max(0, Math.min(props.levels.length - 1, next));
    if (clamped === idx()) return;
    const target = props.levels[clamped];
    if (!target) return;
    props.onChange(target.value);
    if (fromUser && thumbEl && !prefersReducedMotion()) {
      thumbEl.classList.remove("effort-thumb-pop");
      void thumbEl.offsetWidth;
      thumbEl.classList.add("effort-thumb-pop");
    }
  };

  const measureCandidate = (cand: SlotCandidate): number => {
    if (!measureEl) return Number.POSITIVE_INFINITY;
    measureEl.textContent = cand.text;
    const textW = cand.text ? measureEl.offsetWidth : 0;
    const iconW = cand.star ? (cand.text ? 14 : 10) : 0;
    return textW + iconW;
  };

  createEffect(() => {
    const i = idx();
    const spec = slotSpec();
    const W = capWidth() || capsuleEl?.clientWidth || 0;
    const room = Math.max(44, (W * stepPct(i)) / 100) - 11 - 30 - 12;

    let chosen: SlotCandidate | null = null;
    let width = 0;
    if (spec && W > 0) {
      for (const cand of spec.fit) {
        const w = measureCandidate(cand);
        if (w <= room) {
          chosen = cand;
          width = w;
          break;
        }
      }
    }

    const next: DisplayedSlot = chosen && spec
      ? { kind: spec.kind, star: chosen.star, text: chosen.text, dotsLeft: Math.round(11 + width + 8) }
      : { kind: "", star: false, text: "", dotsLeft: 8 };
    const key = `${next.kind}|${next.star ? "1" : "0"}|${next.text}`;
    const empty = !next.kind;

    if (lastSlotKey === key) {
      if (shownSlot().dotsLeft !== next.dotsLeft) setShownSlot(next);
      return;
    }
    const first = lastSlotKey === undefined;
    lastSlotKey = key;
    if (slotTimer) clearTimeout(slotTimer);
    if (first || prefersReducedMotion()) {
      setShownSlot(next);
      setSlotOut(empty);
      return;
    }
    setSlotOut(true);
    slotTimer = setTimeout(() => {
      setShownSlot(next);
      if (!empty) setSlotOut(false);
    }, 120);
  });

  createEffect(() => {
    const label = nombreDeNivel(props.levels[idx()]?.label);
    const warn = slotSpec()?.kind === "warn";
    const key = `${label}|${warn ? "1" : "0"}`;
    if (lastChipKey === key) return;
    const first = lastChipKey === undefined;
    lastChipKey = key;
    if (chipTimer) clearTimeout(chipTimer);
    if (first || prefersReducedMotion()) {
      setShownChip({ label, warn });
      setChipOut(false);
      return;
    }
    setChipOut(true);
    chipTimer = setTimeout(() => {
      setShownChip({ label, warn });
      setChipOut(false);
    }, 90);
  });

  onMount(() => {
    const onKey = () => { viaKeyboard = true; };
    const onPtr = () => { viaKeyboard = false; };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPtr, true);

    let ro: ResizeObserver | undefined;
    if (capsuleEl) {
      setCapWidth(capsuleEl.clientWidth);
      if (typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(() => {
          if (capsuleEl) setCapWidth(capsuleEl.clientWidth);
        });
        ro.observe(capsuleEl);
      }
    }
    onCleanup(() => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPtr, true);
      ro?.disconnect();
      if (slotTimer) clearTimeout(slotTimer);
      if (chipTimer) clearTimeout(chipTimer);
    });
  });

  /** El punto del puntero en coordenadas de layout de la cápsula (dentro del borde, sin escala). */
  const localX = (e: PointerEvent) => {
    if (!capsuleEl) return 0;
    const r = capsuleEl.getBoundingClientRect();
    const escala = r.width > 0 ? capsuleEl.offsetWidth / r.width : 1;
    return (e.clientX - r.left) * escala - capsuleEl.clientLeft;
  };

  const handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !capsuleEl) return;
    const { xs } = centers();
    const px = localX(e);
    setKbdFocus(false);
    capsuleEl.focus({ preventScroll: true });
    if (Math.abs(px - xs[idx()]) > 16) selectIndex(effortNearestIndex(px, xs), true);
    dragPointerId = e.pointerId;
    capsuleEl.setPointerCapture(e.pointerId);
    setDragging(true);
    e.preventDefault();
  };

  const handlePointerMove = (e: PointerEvent) => {
    if (dragPointerId === null || e.pointerId !== dragPointerId || !capsuleEl) return;
    const { xs } = centers();
    const px = localX(e);
    selectIndex(effortIndexAfterDrag(idx(), px, xs), true);
    setLean(effortLeanPx(idx(), px, xs));
  };

  const endDrag = (e: PointerEvent) => {
    if (dragPointerId === null || e.pointerId !== dragPointerId) return;
    dragPointerId = null;
    setDragging(false);
    setLean(0);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    const stepMap: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, PageUp: 1, ArrowLeft: -1, ArrowDown: -1, PageDown: -1 };
    const step = stepMap[e.key];
    const next = step !== undefined ? idx() + step : e.key === "Home" ? 0 : e.key === "End" ? props.levels.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    setKbdFocus(true);
    selectIndex(next, true);
  };

  const ariaValueText = createMemo(() => {
    const label = nombreDeNivel(props.levels[idx()]?.label);
    const extra = slotSpec()?.fit[0]?.text;
    return extra ? `${label}, ${extra}` : label;
  });

  return (
    <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="top-end" gutter={10} open={tooltipOpen()} onOpenChange={setTooltipOpen}>
    <TooltipTrigger as="div" class="flex min-w-0 items-center gap-2.5">
      <div
        ref={(el) => (capsuleEl = el)}
        role="slider"
        tabindex={0}
        aria-label={t("chat.effort.title")}
        aria-valuemin={0}
        aria-valuemax={Math.max(0, props.levels.length - 1)}
        aria-valuenow={idx()}
        aria-valuetext={ariaValueText()}
        class={cn(
          "effort-capsule relative h-[26px] flex-1 rounded-full border border-border-strong bg-surface-muted",
          dragging() && "effort-dragging",
          kbdFocus() && "effort-capsule-kbd",
        )}
        onFocus={() => setKbdFocus(viaKeyboard)}
        onBlur={() => setKbdFocus(false)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={handleKeyDown}
      >
        <span
          ref={(el) => (measureEl = el)}
          aria-hidden="true"
          class="pointer-events-none invisible fixed -left-[9999px] text-[10.5px] font-semibold tracking-[0.01em] whitespace-nowrap"
        />
        <div class="absolute inset-0 overflow-hidden rounded-full">
          <For each={props.levels}>
            {(_, i) => (
              <span
                aria-hidden="true"
                class={cn(
                  "pointer-events-none absolute top-1/2 size-[3.5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-neutral-500/55 transition-opacity duration-150",
                  i() <= idx() ? "opacity-0" : "opacity-100",
                )}
                style={{ left: `calc(${stepPct(i())}% - 13px)` }}
              />
            )}
          </For>
          <Show when={recIdx() >= 0}>
            <span
              aria-hidden="true"
              class={cn(
                "effort-rec-mark pointer-events-none absolute top-1/2 z-[3] size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-opacity duration-200",
                idx() >= recIdx() ? "opacity-0" : "opacity-100",
              )}
              style={{ left: `calc(${stepPct(recIdx())}% - 13px)` }}
            />
          </Show>
          <div
            aria-hidden="true"
            class={cn(
              "effort-capsule-fill pointer-events-none absolute inset-y-0 left-0 z-[2] overflow-hidden rounded-full",
              slotSpec()?.kind === "warn" && "effort-warm",
            )}
            style={{ width: fillWidthStyle() }}
          >
            <span class={cn("effort-capsule-dots effort-dots-1 absolute inset-y-0 right-[26px]", dotRows() === 1 ? "opacity-100" : "opacity-0")} style={{ left: `${shownSlot().dotsLeft}px` }} />
            <span class={cn("effort-capsule-dots effort-dots-2 absolute inset-y-0 right-[26px]", dotRows() === 2 ? "opacity-100" : "opacity-0")} style={{ left: `${shownSlot().dotsLeft}px` }} />
            <span class={cn("effort-capsule-dots effort-dots-3 absolute inset-y-0 right-[26px]", dotRows() === 3 ? "opacity-100" : "opacity-0")} style={{ left: `${shownSlot().dotsLeft}px` }} />
            <span
              class={cn(
                "effort-slot effort-fade absolute inset-y-0 left-[11px] inline-flex items-center gap-1 text-[10.5px] font-semibold tracking-[0.01em] whitespace-nowrap",
                shownSlot().kind === "warn" && "effort-slot-warn",
                shownSlot().kind === "info" && "effort-slot-info",
                slotOut() && "effort-fade-out",
              )}
            >
              <Show when={shownSlot().star}>
                <Star size={10} fill="currentColor" class="shrink-0" />
              </Show>
              <Show when={shownSlot().text}>
                <span>{shownSlot().text}</span>
              </Show>
            </span>
            <span ref={(el) => (thumbEl = el)} class="effort-capsule-thumb absolute top-1/2 right-[3px] size-5 rounded-full" />
          </div>
        </div>
      </div>

      <span
        class={cn(
          "effort-chip relative inline-grid shrink-0 items-center text-right text-xs font-semibold transition-colors duration-200",
          shownChip().warn ? "cursor-help text-warning-strong" : "text-neutral-950",
        )}
      >
        <For each={props.levels}>
          {(opcion) => (
            <span class="invisible col-start-1 row-start-1 whitespace-nowrap" aria-hidden="true">
              {nombreDeNivel(opcion.label)}
            </span>
          )}
        </For>
        <span class={cn("effort-fade col-start-1 row-start-1 whitespace-nowrap", chipOut() && "effort-fade-out")}>
          {shownChip().label || nombreDeNivel(props.levels[idx()]?.label)}
        </span>
      </span>
    </TooltipTrigger>
    <Show when={tipText()}>
      {(tip) => <TooltipContent class="font-medium">{tip()}</TooltipContent>}
    </Show>
    </TooltipRoot>
  );
}
