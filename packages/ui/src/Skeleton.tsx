import { For } from "solid-js";
import { cn } from "./lib/utils";

/**
 * Que viene algo, dicho con forma en vez de con prosa.
 *
 * **Sustituye a los «Cargando cuentas…».** Un texto que anuncia una carga es la
 * interfaz narrando lo que hace, y eso no se lee: se ve. Un bloque del tamaño de
 * lo que va a aparecer dice lo mismo, no hay que traducirlo a ningún idioma, y
 * además dice **cuánto** viene.
 *
 * Los tres estados se distinguen —cargando, vacío, error—: dejar la lista como
 * estaba mientras se recarga hace pasar por vigente algo que no lo es.
 *
 * Se para con `prefers-reduced-motion`. Quien lo pide no quiere nada latiendo en
 * la pantalla, y el bloque sigue diciendo lo mismo quieto.
 * @layer atom — Bloque que late mientras llega un contenido de forma conocida.
 */
export function Skeleton(props: {
  class?: string;
  /** `rail`: sobre el riel y las tarjetas de tarea, donde `surface-muted` no se distingue del fondo. */
  tone?: "surface" | "rail";
  /** Cuántos bloques. Que sean varios es la única pista de cuánto viene. */
  filas?: number;
  /**
   * Anuncia la carga (`aria-busy` + `aria-live`). Solo uno por esqueleto: el que lo es entero o el
   * primero de uno compuesto. Si el contenedor ya es la región (`role="status"`), ninguno.
   */
  live?: boolean;
}) {
  const filas = () => Array.from({ length: props.filas ?? 1 }, (_, i) => i);

  return (
    <div class="flex flex-col gap-2" aria-busy={props.live ? "true" : undefined} aria-live={props.live ? "polite" : undefined}>
      <For each={filas()}>
        {(i) => (
          <div
            class={cn(
              "h-8 rounded-md",
              props.tone === "rail" ? "bg-neutral-200/70" : "bg-surface-muted",
              "motion-safe:animate-skeleton",
              props.class,
            )}
            // Desfasadas: a la vez parecen un solo bloque parpadeando, y en
            // cascada se leen como filas de una lista que todavía no llegó.
            style={{ "animation-delay": `${(i * 1000) / 12}ms` }}
          />
        )}
      </For>
    </div>
  );
}
