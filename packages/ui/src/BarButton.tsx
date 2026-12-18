import type { JSX } from "solid-js";
import { Button } from "./Button";
import { cn } from "./lib/utils";

/**
 * @layer atom
 * El conmutador de una barra con texto (visor, sesiones de terminal): lo pulsado
 * se marca como el conmutador Agentes · Tareas, `secondary` pulsado y `ghost`
 * suelto. La selección es forma, no el color de acción.
 */
export function BarButton(props: {
  pressed: boolean;
  title?: string;
  onClick: () => void;
  disabled?: boolean;
  class?: string;
  role?: "tab";
  children: JSX.Element;
}) {
  return (
    <Button
      variant={props.pressed ? "secondary" : "ghost"}
      size="compact"
      role={props.role}
      aria-pressed={props.role ? undefined : props.pressed}
      aria-selected={props.role === "tab" ? props.pressed : undefined}
      title={props.title}
      disabled={props.disabled}
      onClick={() => props.onClick()}
      class={cn("shrink-0 gap-1.5", !props.pressed && "text-neutral-500 hover:text-neutral-950", props.class)}
    >
      {props.children}
    </Button>
  );
}
