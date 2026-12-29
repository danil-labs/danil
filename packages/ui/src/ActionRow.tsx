import { type JSX, Show } from "solid-js";

/**
 * Las acciones van juntas a la derecha y nunca se separan: si no caben con la de la izquierda, esta baja sola a la
 * línea siguiente. Con todo en una misma fila, la que bajaba era la acción principal.
 * @layer molecule — Pie de acciones: los botones juntos a la derecha y, aparte, una acción a la izquierda.
 */
export function ActionRow(props: {
  /** Una acción aparte (quitar, desconectar). */
  aside?: JSX.Element;
  /** Los botones (`Button size="sm"`), el principal al final. */
  children: JSX.Element;
}) {
  return (
    <div class="flex flex-wrap-reverse items-center justify-end gap-2">
      <Show when={props.aside}>
        <div class="mr-auto flex items-center">{props.aside}</div>
      </Show>
      <div class="flex min-w-0 flex-wrap items-center justify-end gap-2" data-action-group="">{props.children}</div>
    </div>
  );
}
