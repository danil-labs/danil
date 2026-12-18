import { createSignal, Show, splitProps } from "solid-js";
import { afterIdle } from "./lib/idle";
import { ariaDeAtajo, textoDeAtajo, type AccionDeAtajo } from "./lib/shortcuts";
import { cn } from "./lib/utils";
import { Button, type ButtonProps } from "./Button";
import { RETARDO_TOOLTIP, TooltipContent, TooltipRoot, TooltipTrigger } from "./Tooltip";

/** @layer atom — Una tecla de un atajo de teclado. */
export function TeclaDeAtajo(props: { accion: AccionDeAtajo; class?: string }) {
  return (
    <kbd class={cn("shrink-0 rounded-sm border border-current/20 px-1 font-mono text-xs font-normal", props.class)}>
      {textoDeAtajo(props.accion)}
    </kbd>
  );
}

/** @layer atom — Combinación de teclas de un atajo. */
export function Atajo(props: { accion: AccionDeAtajo; etiqueta: string }) {
  return (
    <span class="inline-flex items-center gap-2">
      <span>{props.etiqueta}</span>
      <TeclaDeAtajo accion={props.accion} />
    </span>
  );
}

/**
 * La maquinaria del tooltip (Kobalte) no se ve hasta pasar el puntero, y montarla en cada botón pesaba en
 * el montaje de la ventana: el arranque pinta el mismo botón y el tooltip se le pone cuando la página
 * reposa. Desde ahí, los botones nuevos nacen con él. Si el botón tenía el foco al cambiar, lo conserva.
 */
let tooltipsListos = false;
const [hayReposo, setHayReposo] = createSignal(false);
const alReposar = () => {
  if (tooltipsListos) return;
  tooltipsListos = true;
  void afterIdle().then(() => setHayReposo(true));
};

/** @layer molecule — Botón con su atajo de teclado a la derecha. */
export function BotonConAtajo(props: Omit<ButtonProps, "as"> & {
  accion: AccionDeAtajo;
  etiqueta: string;
}) {
  const [propias, ref, resto] = splitProps(props, ["accion", "etiqueta"], ["ref"]);
  alReposar();
  let plano: HTMLElement | undefined;
  const conRef = (el: HTMLElement, propio?: boolean) => {
    if (propio) plano = el;
    else if (plano && plano === document.activeElement) queueMicrotask(() => el.focus());
    (ref.ref as ((el: HTMLElement) => void) | undefined)?.(el);
  };
  return (
    <Show when={hayReposo()} fallback={<Button ref={(el: HTMLElement) => conRef(el, true)} aria-keyshortcuts={ariaDeAtajo(propias.accion)} {...resto} />}>
      <TooltipRoot openDelay={RETARDO_TOOLTIP}>
        <Button as={TooltipTrigger} ref={(el: HTMLElement) => conRef(el)} aria-keyshortcuts={ariaDeAtajo(propias.accion)} {...resto} />
        <TooltipContent>
          <Atajo accion={propias.accion} etiqueta={propias.etiqueta} />
        </TooltipContent>
      </TooltipRoot>
    </Show>
  );
}
