import { createEffect, createMemo, createSignal, on, onCleanup, type Accessor } from "solid-js";
import { afterPaint } from "./idle.ts";

/**
 * Cuántas filas de una lista larga se montan: las primeras `initial` y, después, tramos de `step` cuando lo que
 * falta se acerca a lo visible del contenedor con scroll. Lo montado no se desmonta: el teclado, el foco, el menú
 * abierto de una fila y la selección siguen intactos, y el DOM solo crece con lo que alguien llegó a ver.
 *
 * Es la ventana del riel de tareas: montar todas las filas de quien trabaja mucho era la mayor parte de la tarea
 * larga del arranque (cada fila trae su menú, su tarjeta y su estado). `keep` es el índice que tiene que estar
 * montado aunque quede lejos —la tarea abierta—, para que la fila marcada exista y se pueda llegar a ella.
 *
 * Lo que falta ocupa su sitio: un espaciador del alto de las filas que no están (el paso medido entre las montadas),
 * así que el alto del riel, la barra de scroll y lo que va debajo no se mueven. Si alguien salta por encima —rueda
 * rápida, ir al final—, el espaciador queda arriba de lo visible y la lista se completa igual: con el alto ya
 * reservado, montar ahí no desplaza lo que se está viendo.
 *
 * Sin `IntersectionObserver` (`node --test`, jsdom) se monta todo, como antes.
 */
export function createRowWindow(options: {
  total: Accessor<number>;
  keep?: Accessor<number>;
  initial?: number;
  step?: number;
  /** El paso de una fila (alto más hueco) antes de medir ninguna, en px. Si cambia (otro modo del riel), se vuelve a medir. */
  pitch?: Accessor<number>;
  /** El hueco entre filas: el espaciador ya lleva uno delante y lo descuenta. */
  gap?: Accessor<number>;
}) {
  const initial = options.initial ?? ROW_WINDOW_INITIAL;
  const step = options.step ?? ROW_WINDOW_STEP;
  const observable = typeof IntersectionObserver !== "undefined";
  const [grown, setGrown] = createSignal(initial);
  const estimate = () => options.pitch?.() ?? ROW_WINDOW_PITCH;
  const [measured, setMeasured] = createSignal<number>();
  createEffect(on(estimate, () => setMeasured(undefined), { defer: true }));
  const pitch = () => measured() ?? estimate();
  /**
   * Solo crece: si la tarea abierta montó la fila 300 y después se abre la 5, las de en medio siguen montadas (con
   * su foco, su menú abierto o su arrastre). Un filtro que encoge la lista lo acota `total`.
   */
  const shown = createMemo<number>((previous) => {
    if (!observable) return options.total();
    return Math.min(options.total(), Math.max(previous, grown(), (options.keep?.() ?? -1) + 1));
  }, 0);
  const complete = () => shown() >= options.total();
  /** El alto que reserva el espaciador para las filas que no están. */
  const reserved = () => Math.max(0, (options.total() - shown()) * pitch() - (options.gap?.() ?? 0));

  /**
   * El espaciador va justo después de la última fila montada y se observa contra el contenedor con scroll más
   * cercano: con la ventana como raíz, el margen no cuenta dentro de un riel que recorta. El margen de arriba es
   * todo lo recorrido: el espaciador cuenta mientras no quede más abajo de `ROW_WINDOW_MARGIN` bajo lo visible.
   * El contenedor se busca después del pintado, cuando leer su estilo no fuerza nada.
   */
  const spacer = (el: HTMLElement) => {
    if (!observable) return;
    let observer: IntersectionObserver | undefined;
    const cancel = afterPaint(() => {
      if (!el.isConnected) return;
      observer = new IntersectionObserver(
        (entries) => {
          if (!entries.at(-1)?.isIntersecting || complete()) return;
          // Dentro del aviso el layout está hecho: medir el paso real de las filas montadas no fuerza nada.
          const first = el.parentElement?.firstElementChild as HTMLElement | null;
          if (first && first !== el && shown() > 0) {
            const rowPitch = (el.getBoundingClientRect().top - first.getBoundingClientRect().top) / shown();
            if (rowPitch > 0) setMeasured(rowPitch);
          }
          setGrown(shown() + step);
        },
        { root: scrollParent(el), rootMargin: `${ROW_WINDOW_ABOVE}px 0px ${ROW_WINDOW_MARGIN}px 0px` },
      );
      observer.observe(el);
    });
    // Un tramo nuevo que no aleja el espaciador no cambia la intersección y no llega aviso: volver a observar
    // entrega el estado actual y monta el siguiente.
    createEffect(on(shown, () => {
      if (!observer || complete()) return;
      observer.unobserve(el);
      observer.observe(el);
    }, { defer: true }));
    onCleanup(() => {
      cancel();
      observer?.disconnect();
    });
  };

  return { shown, complete, reserved, spacer };
}

/** Las filas que llenan un riel de 800 px con su cabecera; lo demás llega tras el primer pintado. */
export const ROW_WINDOW_INITIAL = 12;
export const ROW_WINDOW_STEP = 12;
/** La tarjeta del riel: 52 px y 2 de hueco. Se corrige con la primera medida. */
export const ROW_WINDOW_PITCH = 54;
/** Cuánto por debajo de lo visible empieza a montar el siguiente tramo, en px. */
export const ROW_WINDOW_MARGIN = 240;
/** Todo lo que queda por encima de lo visible cuenta como visto. */
const ROW_WINDOW_ABOVE = 1_000_000;

function scrollParent(el: HTMLElement): Element | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}
