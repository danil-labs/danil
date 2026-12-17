import type { JSX } from "solid-js";
import { cn } from "./lib/utils";

/**
 * El botón de icono de una barra (visor, terminal, navegador): mismo foco y
 * misma altura que los demás. Deshabilitado conserva su forma y baja de opacidad,
 * como `Button`.
 */
export function IconButton(props: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  class?: string;
  children: JSX.Element;
}) {
  return (
    <button
      type="button"
      title={props.label}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onClick()}
      class={cn(
        "grid size-6 shrink-0 place-items-center rounded-sm text-neutral-500 outline-none hover:bg-surface-muted hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-60",
        props.class,
      )}
    >
      {props.children}
    </button>
  );
}
