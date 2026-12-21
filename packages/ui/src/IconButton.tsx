import type { JSX } from "solid-js";
import { Button } from "./Button";
import { cn } from "./lib/utils";

/**
 * @layer atom
 * El botón de icono de una barra (visor, terminal, navegador): `Button` en su
 * tamaño `iconBar`, con el nombre como `aria-label` y `title`. El foco y el
 * deshabilitado son los de `Button`.
 */
export function IconButton(props: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  class?: string;
  children: JSX.Element;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="iconBar"
      muted
      title={props.label}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onClick()}
      class={cn("active:scale-100", props.class)}
    >
      {props.children}
    </Button>
  );
}
