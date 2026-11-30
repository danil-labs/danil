import { type JSX } from "solid-js";
import { cn } from "../../../ui/src/lib/utils";
import {
  createFullscreen,
  needsTrafficLightPadding,
  TRAFFIC_LIGHT_PADDING,
  toggleMaximizeFromHeader,
} from "../../../host/src/window";
import WindowControls from "./WindowControls";

/**
 * La franja superior de la ventana: navegación a la izquierda, región de
 * arrastre en el medio y los controles de la ventana a la derecha.
 */
export default function TitleBar(props: {
  /** Ocultar la barra, el espacio y controles de la barra lateral. */
  izquierda: JSX.Element;
  /** Acciones pegadas al extremo de los controles izquierdos. */
  finDeIzquierda?: JSX.Element;
  derecha: JSX.Element;
}) {
  const apartarSemaforo = needsTrafficLightPadding(() => true, createFullscreen());

  return (
    <div
      data-title-bar=""
      class={cn(
        "tab-veil window-frame flex min-h-[42px] shrink-0 items-center pt-2",
        apartarSemaforo() ? TRAFFIC_LIGHT_PADDING : "pl-2",
      )}
      data-tauri-drag-region=""
      onDblClick={toggleMaximizeFromHeader}
    >
      <div class="flex min-w-0 shrink-0 items-center gap-1 pr-2 pb-1.5 max-[600px]:max-w-[calc(100%-2rem)] max-[600px]:shrink">
        {props.izquierda}
        {props.finDeIzquierda}
      </div>
      <span class="min-w-0 flex-1 self-stretch" data-tauri-drag-region="" />
      <div class="flex shrink-0 items-center gap-1 pr-2 pb-1.5">
        {props.derecha}
        <WindowControls />
      </div>
    </div>
  );
}
