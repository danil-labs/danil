import { type Accessor, createMemo, createSignal, For, type JSX, onCleanup, Show } from "solid-js";
import { MarcaAgente } from "./icons";
import { type QuotaMode, quotaMode, resetShort } from "./lib/quotaStrip.ts";
import { createNow } from "./lib/sharedClock";
import { cn } from "./lib/utils";
import { QuotaRing, ringToneClass } from "./QuotaRing";

/**
 * Fila de cuentas de IA que mide su hueco y decide si caben líneas o van donas.
 * @layer molecule — Fila de cuentas con su cuota en el pie del sidebar; pinta cada una con `ProviderQuota`.
 */
export function ProviderQuotaStrip<T extends { remaining: number | null }>(props: {
  items: readonly T[];
  children: (item: T, mode: Accessor<QuotaMode>) => JSX.Element;
}) {
  const [width, setWidth] = createSignal(0);
  const mode = createMemo(() => {
    const measured = props.items.filter((item) => item.remaining !== null).length;
    return quotaMode(width(), measured, props.items.length - measured);
  });
  const watch = (el: HTMLElement) => {
    // La primera entrega llega antes de pintar; sin `ResizeObserver` (jsdom) quedan las donas.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    onCleanup(() => observer.disconnect());
  };
  return (
    <div
      ref={watch}
      data-quota-mode={mode()}
      class="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <For each={props.items}>{(item) => props.children(item, mode)}</For>
    </div>
  );
}

/** La caja de una cuenta en la fila: elástica con línea, cuadrada con dona o sin lectura. */
export function providerQuotaBox(mode: QuotaMode, remaining: number | null): string {
  return mode !== "ring" && remaining !== null
    ? "relative flex h-8 min-w-0 max-w-32 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left text-neutral-950"
    : "relative grid size-8 shrink-0 place-items-center rounded-md text-neutral-950";
}

/**
 * Marca de un proveedor con lo que le queda: línea con el tiempo al reset, o dona si no cabe.
 * @layer molecule — Marca de un proveedor con su cuota, dentro de `ProviderQuotaStrip`.
 */
export function ProviderQuota(props: {
  id: string;
  mode: QuotaMode;
  remaining: number | null;
  resetsAt?: number | null;
  stale?: boolean;
}) {
  const now = createNow(60_000);
  const reset = () => resetShort(props.resetsAt, now());
  // Agotada: todo en rojo y la marca atenuada; una pista vacía casi no se nota.
  const out = () => props.remaining === 0;
  return (
    <>
      <span class={cn("shrink-0", out() && "opacity-40")}><MarcaAgente id={props.id} size={18} /></span>
      <Show when={props.remaining !== null}>
        <Show when={props.mode !== "ring"} fallback={<QuotaRing remaining={props.remaining!} stale={props.stale} />}>
          <span class={cn("flex min-w-0 flex-1 flex-col gap-1", props.stale && "opacity-60")} aria-hidden="true">
            {/* Sin `ProgressBar`: el botón ya anuncia el valor y esta pieza viaja en el arranque de la web. */}
            <span class={cn("block h-1 overflow-hidden rounded-full", out() ? "bg-current/35" : "bg-neutral-500/25", ringToneClass(props.remaining!))}>
              <span class="block h-full rounded-full bg-current transition-[width] duration-200" style={{ width: `${props.remaining}%` }} />
            </span>
            <span class={cn("flex justify-between gap-1 whitespace-nowrap text-caption leading-none tabular-nums", out() ? "text-error-strong" : "text-neutral-500")}>
              {/* Sin fecha de reset, el porcentaje ocupa su lugar: la línea nunca va sin texto. */}
              <Show when={props.mode === "full" || !reset()}>
                <span class={cn("font-semibold", !out() && "text-neutral-950")}>{props.remaining}%</span>
              </Show>
              <Show when={reset()}>{(text) => <span data-quota-reset="">{text()}</span>}</Show>
            </span>
          </span>
        </Show>
      </Show>
    </>
  );
}
