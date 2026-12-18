import { Show, type JSX } from "solid-js";

/**
 * @layer molecule
 * Lo que ocupa una pantalla mientras no hay contenido: cargando, sin soporte,
 * cerrada o con error. Centrado en el área, con una acción opcional debajo.
 * Un error se pasa como `StatusNote` en `children`, para que siga siendo el
 * componente único de estados.
 */
export function ScreenState(props: { children: JSX.Element; action?: JSX.Element; role?: "status" | "alert" }) {
  return (
    <div
      role={props.role}
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-ui text-neutral-500"
    >
      <div class="max-w-md">{props.children}</div>
      <Show when={props.action}>{props.action}</Show>
    </div>
  );
}
