import { cva, type VariantProps } from "class-variance-authority";
import { splitProps, type JSX, type ValidComponent, type ComponentProps } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "./lib/utils";

/**
 * Un componente que decide qué elemento renderiza, con las props de ESE
 * elemento: `<Button as="a" href="/x">`. Sustituye al `asChild` de Radix — en
 * Solid no hay descriptor que clonar, así que el átomo renderiza lo que `as`
 * diga y las props se quedan en la llamada. El tipo hace válido `href` con
 * `as="a"` y error sin él.
 */
type Polimorfico<
  T extends ValidComponent,
  Propias extends Record<string, unknown>,
> = Propias & {
  /** El elemento o componente que se renderiza. Por omisión, el del átomo. */
  as?: T;
} & Omit<ComponentProps<T>, keyof Propias | "as">;


/**
 * El botón, con la forma de shadcn. Una variante nueva se añade aquí, para
 * todos los consumidores a la vez.
 *
 * El texto sobre `primary` lo dice `--action-text` (`#ffffff` en claro, 6,07:1;
 * `#070b1c` en oscuro, 12,40:1): en oscuro `primary` es el teal y el texto baja
 * al navy del fondo. Un `dark:text-neutral-*` no vale — la escala de neutros ya
 * se invierte con el tema y se invertiría dos veces.
 */
const buttonVariants = cva(
  // El foco es un contorno sólido de 2 px con offset, y es el indicador ENTERO
  // (`outline-none` anula el de reserva). Cumple los 3:1 de WCAG 2.2 § 1.4.11:
  // 5,77:1 en claro y 17,02:1 en oscuro; un anillo translúcido `ring-primary/40`
  // mide 1,91:1 en claro.
  //
  // `outline-solid` va explícito: `outline-none` deja `--tw-outline-style` en
  // `none` y sin él la utility fija ancho y color de un contorno que no se
  // dibuja.
  "inline-flex shrink-0 items-center justify-center gap-[7px] rounded-md border border-transparent font-semibold whitespace-nowrap transition-[transform,border-color,background-color,box-shadow] duration-150 ease-out outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 disabled:pointer-events-none",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-[var(--action-text)] shadow-sm hover:bg-primary-dark active:scale-[0.98]",
        secondary:
          "border-border-strong bg-surface-raised text-neutral-950 shadow-sm hover:bg-surface-muted active:scale-[0.98]",
        outline:
          "border-border bg-transparent text-neutral-500 shadow-none hover:border-neutral-500 hover:text-neutral-950 disabled:bg-surface-muted disabled:opacity-100",
        ghost: "text-neutral-700 hover:bg-neutral-100 active:scale-[0.98]",
        // El fantasma sobre `surface-muted`, donde `neutral-100` es el mismo color y el hover no se vería.
        chrome: "text-neutral-950 hover:bg-neutral-200 data-[expanded]:bg-neutral-200 aria-pressed:bg-neutral-200",
        // `error-strong` + `--action-text` cumplen contraste: 4,83:1 en claro
        // y 6,93:1 en oscuro. `bg-error text-white` mide 3,76:1 en los dos
        // temas — ninguno de esos colores se invierte.
        danger:
          "bg-error-strong text-[var(--action-text)] hover:brightness-95 active:scale-[0.98]",
        // Tinta: ejecutar un `!` (no es la acción de preguntar al agente) y la
        // llamada principal de planes y facturación. Texto 18,53:1 en claro y
        // 16,60:1 en oscuro; en hover, 17,22:1 y 12,15:1.
        terminal:
          "bg-neutral-950 text-neutral-50 shadow-sm hover:bg-neutral-900 active:scale-[0.98]",
        // La píldora de la caja del chat y de la cabecera de un agente, con un tamaño `pill*`.
        soft: "border-border bg-neutral-100 text-neutral-950 hover:border-border-strong hover:bg-neutral-200 focus-visible:outline-1 focus-visible:outline-border-strong active:scale-[0.98] disabled:opacity-50 data-[expanded]:border-border-strong data-[expanded]:bg-neutral-200 motion-reduce:transition-none",
        // Lo que falta para seguir (conectar una cuenta), en el lugar de la acción principal.
        attention:
          "border-warning/35 bg-warning/12 text-warning-strong hover:bg-warning/20 focus-visible:outline-1 focus-visible:outline-border-strong active:scale-[0.98] motion-reduce:transition-none",
        // Enviar o detener: tinta plena; sin nada que mandar baja al tono de `soft` y conserva su `title`.
        send: "border-neutral-950 bg-neutral-950 text-neutral-50 shadow-sm ease-spring hover:-translate-y-px hover:scale-[1.03] focus-visible:outline-1 focus-visible:outline-border-strong active:scale-95 disabled:pointer-events-auto disabled:translate-y-0 disabled:scale-100 disabled:border-border disabled:bg-neutral-100 disabled:text-neutral-500 disabled:opacity-75 disabled:shadow-none motion-reduce:transition-none",
      },
      size: {
        // Chips de acción dentro de una tarjeta o un menú (20 px).
        xs: "min-h-5 rounded-sm px-2 text-caption font-medium",
        compact: "min-h-6 px-2 text-xs font-medium",
        sm: "min-h-8 px-[11px] text-ui",
        md: "min-h-9 px-[14px] py-[7px] text-ui",
        // La llamada principal de planes y facturación (44 px).
        lg: "min-h-11 rounded-lg px-5 text-lead font-medium",
        iconCompact: "size-8 p-0",
        // El botón de icono de una barra (visor, terminal, navegador): 24 px y radio `sm`.
        iconBar: "size-6 rounded-sm p-0",
        icon: "size-9 p-0",
        // Cerrar dentro de una pestaña (16 px).
        iconMini: "size-4 rounded-sm p-0",
        // Redondos: la cabecera de un agente (32 px) y los controles de la caja del chat (34 px).
        pill: "h-8 gap-1.5 rounded-full px-3 text-xs font-medium",
        pillIcon: "size-8 rounded-full p-0",
        composer: "h-[34px] gap-1.5 rounded-full px-3 text-xs font-semibold",
        composerIcon: "size-[34px] rounded-full p-0",
      },
      // Tinta secundaria en reposo y plena al pasar: las acciones de icono que
      // no compiten con el contenido. Sobre `ghost` (en `surface`) o `chrome`
      // (en `surface-muted`, el riel).
      muted: {
        true: "text-neutral-500 hover:text-neutral-950 data-[expanded]:text-neutral-950 aria-pressed:text-neutral-950",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

/** Lo que este átomo decide. Todo lo demás son props del elemento que renderiza. */
type ButtonPropias = VariantProps<typeof buttonVariants> & {
  class?: string;
  children?: JSX.Element;
};

export type ButtonProps<T extends ValidComponent = "button"> = Polimorfico<
  T,
  ButtonPropias
>;

/** @layer atom — Toda acción con aspecto de botón; elige `variant`, `size` y `muted`, nunca pises su aspecto con `class`. */
export function Button<T extends ValidComponent = "button">(
  props: ButtonProps<T>,
) {
  const [propios, resto] = splitProps(props as ButtonProps, [
    "class",
    "variant",
    "size",
    "muted",
    "as",
  ]);

  return (
    <Dynamic
      component={propios.as ?? "button"}
      class={cn(
        buttonVariants({ variant: propios.variant, size: propios.size, muted: propios.muted }),
        propios.class,
      )}
      {...resto}
    />
  );
}
