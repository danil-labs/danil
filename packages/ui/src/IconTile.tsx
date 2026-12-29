import type { JSX } from "solid-js";

/**
 * El recuadro de 40 px que lleva el icono o la marca al frente de una tarjeta o de la cabecera de un diálogo.
 * Es dibujo: el nombre va escrito al lado.
 * @layer atom — Recuadro con el icono o la marca de una tarjeta o de la cabecera de un diálogo.
 */
export function IconTile(props: Omit<JSX.HTMLAttributes<HTMLSpanElement>, "class">) {
  return (
    <span
      class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface-muted text-neutral-950"
      aria-hidden="true"
      {...props}
    />
  );
}
