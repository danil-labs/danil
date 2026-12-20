import { cva, type VariantProps } from "class-variance-authority";
import { children, Show, splitProps, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "./lib/utils";

/**
 * El recuadro de un aviso de sección: tono, icono, título, texto y acciones. El
 * tono dice la consecuencia (`warning` se puede seguir, `error` impide algo);
 * `neutral` informa y `raised` destaca algo que la persona tiene que decidir.
 */
const calloutVariants = cva("flex gap-3 rounded-lg border px-3.5 py-2.5", {
  variants: {
    tone: {
      neutral: "border-border bg-surface-muted/40",
      raised: "border-border bg-surface-raised",
      warning: "border-warning-strong/30 bg-warning/10",
      error: "border-error-strong/40 bg-error/5",
    },
    layout: {
      /** Icono, texto y acciones en una fila que se parte si no cabe. */
      inline: "flex-wrap items-center",
      /** El texto arriba y las acciones debajo, a la derecha. */
      stacked: "flex-col",
    },
  },
  defaultVariants: { tone: "neutral", layout: "inline" },
});

const ICON_TONE = {
  neutral: "text-neutral-500",
  raised: "text-neutral-500",
  warning: "text-warning-strong",
  error: "text-error-strong",
} as const;

/** Lo resuelto pinta algo: un `<Show>` apagado o una lista de ellos no abre hueco. */
const present = (value: unknown): boolean =>
  Array.isArray(value) ? value.some(present) : value !== undefined && value !== null && value !== false && value !== "";

export type CalloutProps = Omit<JSX.HTMLAttributes<HTMLDivElement>, "title"> &
  VariantProps<typeof calloutVariants> & {
    /** Icono de 14–16 px; toma el color del tono salvo que traiga el suyo. */
    icon?: JSX.Element;
    /** Qué pasa, en una línea. Ya traducido. */
    title?: JSX.Element;
    /** `id` del título; la región toma su nombre accesible de él (`aria-labelledby`). */
    titleId?: string;
    /** Etiqueta del título cuando es el encabezado de la región (`h2`, `h3`); por omisión `p`. */
    titleAs?: "p" | "h2" | "h3";
    /** Las acciones (`Button size="sm"`). */
    actions?: JSX.Element;
  };

/** @layer molecule — Aviso en recuadro de una sección o encima del composer: tono, icono, título, texto y acciones. */
export function Callout(props: CalloutProps) {
  const [propios, resto] = splitProps(props, ["tone", "layout", "icon", "title", "titleId", "titleAs", "actions", "class", "children"]);
  const tone = () => propios.tone ?? "neutral";
  const stacked = () => propios.layout === "stacked";
  const body = children(() => propios.children);
  const actions = children(() => propios.actions);
  return (
    <div
      class={cn(calloutVariants({ tone: tone(), layout: propios.layout }), propios.class)}
      aria-labelledby={propios.title ? propios.titleId : undefined}
      {...resto}
    >
      <div class={cn("flex min-w-0 flex-1 gap-2", stacked() || propios.title ? "items-start" : "items-center")}>
        <Show when={propios.icon}>
          <span class={cn("flex shrink-0", propios.title && "mt-0.5", ICON_TONE[tone()])} aria-hidden="true">
            {propios.icon}
          </span>
        </Show>
        <div class="grid min-w-0 flex-1 gap-0.5">
          <Show when={propios.title}>
            <Dynamic component={propios.titleAs ?? "p"} id={propios.titleId} class="m-0 text-ui font-semibold text-neutral-950">
              {propios.title}
            </Dynamic>
          </Show>
          <Show when={present(body())}>
            <div class="min-w-0 text-xs text-neutral-500">{body()}</div>
          </Show>
        </div>
      </div>
      <Show when={present(actions())}>
        <div class={cn("flex flex-wrap items-center gap-2", stacked() ? "justify-end" : "shrink-0")}>{actions()}</div>
      </Show>
    </div>
  );
}
