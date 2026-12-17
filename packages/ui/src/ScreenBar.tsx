import { splitProps, type JSX } from "solid-js";
import { cn } from "./lib/utils";

/**
 * @layer molecule
 * La barra superior de una pantalla del área principal (terminal, navegador,
 * pantallas de plugins): título, controles y acciones en una fila. La pantalla
 * pone su contenido; la barra pone alto, borde y separación.
 */
export function ScreenBar(props: JSX.HTMLAttributes<HTMLDivElement>) {
  const [own, rest] = splitProps(props, ["class"]);
  return (
    <div
      class={cn(
        "flex min-h-10 shrink-0 items-center gap-1.5 border-b border-border bg-surface px-2 py-1",
        own.class,
      )}
      {...rest}
    />
  );
}

/**
 * El nombre de la pantalla dentro de `ScreenBar`, con su icono.
 * @layer atom — Título con icono de una `ScreenBar`.
 */
export function ScreenBarTitle(props: { icon?: JSX.Element; children: JSX.Element }) {
  return (
    <span class="inline-flex shrink-0 items-center gap-1.5 px-1 text-label font-medium text-neutral-950">
      <span class="text-neutral-500">{props.icon}</span>
      {props.children}
    </span>
  );
}
