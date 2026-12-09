/**
 * Junta los fragmentos de respuesta que llegan entre dos cuadros y los aplica
 * de una vez: un turno rápido manda decenas de deltas por cuadro, y aplicar
 * cada uno copia el hilo, recalcula sus memos y toca el DOM sin que nadie
 * alcance a ver el paso intermedio.
 */

import type { Author } from "./messageTypes.ts";
import type { Delta } from "./transcript.ts";

export type StreamChunk =
  | ({ kind: "delta" } & Delta)
  | { kind: "reasoning"; text: string; messageId?: string; segmentId?: string; author: Author | null };

type Lote = { session: string; workspace: string | undefined; chunks: StreamChunk[] };

/** Pide `run` para el próximo cuadro y devuelve con qué cancelarlo. */
export type Programar = (run: () => void) => () => void;

/**
 * Cadencia mínima entre pintados de streaming (~30 fps): el primer fragmento
 * pinta en el cuadro inmediato y los siguientes dentro de la ventana se agrupan
 * para dejar cuadros libres al tecleo del composer sin sacrificar fluidez.
 */
const CADENCIA_STREAM_MS = 32;

/**
 * El próximo cuadro (respetando la cadencia), o un reloj si no va a haberlo:
 * `requestAnimationFrame` no corre con la ventana oculta, y el reloj de respaldo
 * cubre la que se oculta con el cuadro ya pedido.
 */
function crearProgramadorPorCuadro(): Programar {
  let ultimoPintado = 0;
  return (run) => {
    const visible = typeof requestAnimationFrame === "function" && document.visibilityState !== "hidden";
    let cuadro: number | null = null;
    let espera: ReturnType<typeof setTimeout> | null = null;
    let respaldo: ReturnType<typeof setTimeout> | null = null;
    const ejecutar = () => {
      ultimoPintado = typeof performance !== "undefined" ? performance.now() : Date.now();
      run();
    };
    const pedirCuadro = () => {
      espera = null;
      cuadro = requestAnimationFrame(ejecutar);
      respaldo = setTimeout(ejecutar, 1000);
    };
    if (!visible) {
      respaldo = setTimeout(ejecutar, 50);
    } else {
      const ahora = typeof performance !== "undefined" ? performance.now() : Date.now();
      const falta = CADENCIA_STREAM_MS - (ahora - ultimoPintado);
      if (falta > 1) espera = setTimeout(pedirCuadro, falta);
      else pedirCuadro();
    }
    return () => {
      if (cuadro !== null) cancelAnimationFrame(cuadro);
      if (espera !== null) clearTimeout(espera);
      if (respaldo !== null) clearTimeout(respaldo);
    };
  };
}

/**
 * `meter` guarda un fragmento (`delta` o `reasoning`); `vaciar` aplica lo guardado ya.
 * Quien vaya a tocar un hilo por otro camino vacía antes, o el orden de lo que se pinta cambia.
 */
export function lotesDeDeltas(
  aplicar: (session: string, workspace: string | undefined, chunks: StreamChunk[]) => void,
  programar: Programar = crearProgramadorPorCuadro(),
  envolver: (run: () => void) => void = (run) => run(),
) {
  const pendientes = new Map<string, Lote>();
  let cancelar: (() => void) | null = null;
  const vaciar = () => {
    cancelar?.();
    cancelar = null;
    if (pendientes.size === 0) return;
    const lotes = [...pendientes.values()];
    pendientes.clear();
    envolver(() => {
      for (const l of lotes) aplicar(l.session, l.workspace, l.chunks);
    });
  };
  const vaciarUno = (session: string, workspace: string | undefined) => {
    const clave = `${workspace ?? ""}\u0000${session}`;
    const lote = pendientes.get(clave);
    if (!lote) return;
    pendientes.delete(clave);
    if (pendientes.size === 0) {
      cancelar?.();
      cancelar = null;
    }
    envolver(() => aplicar(lote.session, lote.workspace, lote.chunks));
  };
  return {
    meter(session: string, workspace: string | undefined, chunk: StreamChunk | Delta) {
      const normalized: StreamChunk = "kind" in chunk ? chunk : { kind: "delta", ...chunk };
      const clave = `${workspace ?? ""}\u0000${session}`;
      const lote = pendientes.get(clave);
      if (lote) lote.chunks.push(normalized);
      else pendientes.set(clave, { session, workspace, chunks: [normalized] });
      cancelar ??= programar(vaciar);
    },
    vaciar,
    vaciarUno,
  };
}
