import { type JSX, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { cn } from "../../../../ui/src/lib/utils";
import type { Box, Placement } from "../model/welcome-tour";

/** Holgura del foco alrededor de la pieza señalada. */
const PAD = 4;

/**
 * El foco del recorrido: oscurece la ventana con cuatro paneles alrededor de la pieza señalada (que se sigue
 * viendo nítida), la rodea con un borde gris iluminado —nunca morado— y pone la tarjeta al lado. Sin pieza,
 * oscurece todo y centra la tarjeta. Solo pinta: qué se señala y qué hace cada botón llega por props.
 */
export function TourSpotlight(props: {
  box: Box | null;
  place: Placement;
  titleId: string;
  onDismiss: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  cardRef: (el: HTMLDivElement) => void;
  children: JSX.Element;
}) {
  const hole = () => {
    const box = props.box;
    return box ? { top: box.top - PAD, left: box.left - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 } : null;
  };
  const DIM = "pointer-events-auto fixed bg-black/55 transition-all duration-200 motion-reduce:transition-none";
  return (
    <Portal>
      <div class="pointer-events-none fixed inset-0 z-[80]" data-welcome-spotlight="">
        <Show when={hole()} fallback={<div class={cn(DIM, "inset-0")} aria-hidden="true" onClick={props.onDismiss} />}>
          {(h) => (
            <>
              <div class={DIM} aria-hidden="true" onClick={props.onDismiss} style={{ top: "0", left: "0", right: "0", height: `${Math.max(0, h().top)}px` }} />
              <div class={DIM} aria-hidden="true" onClick={props.onDismiss} style={{ top: `${h().top}px`, left: "0", width: `${Math.max(0, h().left)}px`, height: `${h().height}px` }} />
              <div class={DIM} aria-hidden="true" onClick={props.onDismiss} style={{ top: `${h().top}px`, left: `${h().left + h().width}px`, right: "0", height: `${h().height}px` }} />
              <div class={DIM} aria-hidden="true" onClick={props.onDismiss} style={{ top: `${h().top + h().height}px`, left: "0", right: "0", bottom: "0" }} />
              <div
                aria-hidden="true"
                data-welcome-ring=""
                class="fixed z-[81] rounded-[10px] border-[1.5px] border-[rgb(232_232_238/0.92)] shadow-[0_0_0_4px_rgb(232_232_238/0.14),0_0_22px_2px_rgb(255_255_255/0.22)] transition-all duration-200 motion-reduce:transition-none"
                style={{ top: `${h().top}px`, left: `${h().left}px`, width: `${h().width}px`, height: `${h().height}px` }}
              />
            </>
          )}
        </Show>
        <div
          ref={props.cardRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={props.titleId}
          data-welcome-card={props.place.side}
          tabIndex={-1}
          onKeyDown={props.onKeyDown}
          class={cn(
            "pointer-events-auto fixed z-[82] flex flex-col gap-2 rounded-xl border border-border-strong bg-surface-raised p-4 shadow-lg outline-none",
            props.place.side === "center" ? "w-[min(400px,calc(100vw-24px))]" : "w-[min(336px,calc(100vw-24px))]",
          )}
          style={{ top: `${props.place.top}px`, left: `${props.place.left}px` }}
        >
          {props.children}
        </div>
      </div>
    </Portal>
  );
}
