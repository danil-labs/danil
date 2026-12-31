/**
 * Junta los fragmentos de respuesta que llegan entre dos cuadros y los aplica
 * de una vez: un turno rápido manda decenas de deltas por cuadro, y aplicar
 * cada uno copia el hilo, recalcula sus memos y toca el DOM sin que nadie
 * alcance a ver el paso intermedio.
 */

import type { Author, Msg } from "./messageTypes.ts";
import type { Delta } from "./transcript.ts";

export type StreamChunk =
  | ({ kind: "delta" } & Delta)
  | { kind: "reasoning"; text: string; messageId?: string; segmentId?: string; author: Author | null };

type TransformChunk = { kind: "transform"; apply: (messages: Msg[]) => Msg[]; after?: () => void };
export type FrameChunk = StreamChunk | TransformChunk;

type Lote<C> = { session: string; workspace: string | undefined; chunks: C[] };

/** Pide `run` para el próximo cuadro y devuelve con qué cancelarlo. */
export type Programar = (run: () => void) => () => void;

/**
 * Cadencia mínima entre pintados de streaming (~30 fps): agrupa fragmentos
 * dentro de un mismo cuadro sin pausar la entrega en vivo.
 */
const CADENCIA_STREAM_MS = 32;
/** Cadencia reducida para hilos en segundo plano fuera de `rAF` (~3 fps). */
const CADENCIA_FONDO_MS = 350;
/** Con la ventana oculta o tapada nadie mira: el hilo abierto se pone al día cuatro veces por segundo. */
const HIDDEN_CADENCE_MS = 250;

function crearProgramadorDeFondo(): Programar {
  return (run) => {
    const espera = setTimeout(run, CADENCIA_FONDO_MS);
    return () => clearTimeout(espera);
  };
}

/**
 * El próximo cuadro (respetando la cadencia), o un reloj si no va a haberlo:
 * `requestAnimationFrame` no corre con la ventana oculta, y el reloj de respaldo
 * cubre la que se oculta con el cuadro ya pedido.
 */
function crearProgramadorPorCuadro(): Programar {
  let ultimoPintado = 0;
  return (run) => {
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    const hasRaf = typeof requestAnimationFrame === "function";
    let cuadro: number | null = null;
    let espera: ReturnType<typeof setTimeout> | null = null;
    let respaldo: ReturnType<typeof setTimeout> | null = null;
    const ejecutar = () => {
      espera = null;
      cuadro = null;
      if (respaldo !== null) {
        clearTimeout(respaldo);
        respaldo = null;
      }
      ultimoPintado = typeof performance !== "undefined" ? performance.now() : Date.now();
      run();
    };
    const pedirCuadro = () => {
      espera = null;
      cuadro = requestAnimationFrame(ejecutar);
      respaldo = setTimeout(ejecutar, 1000);
    };
    if (hidden || !hasRaf) {
      respaldo = setTimeout(ejecutar, hidden ? HIDDEN_CADENCE_MS : 16);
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
export function lotesDeDeltas<C extends FrameChunk = StreamChunk>(
  aplicar: (session: string, workspace: string | undefined, chunks: C[]) => void,
  programar: Programar = crearProgramadorPorCuadro(),
  envolver: (run: () => void) => void = (run) => run(),
  esPrioritaria?: (session: string, workspace: string | undefined) => boolean,
  programarFondo: Programar = crearProgramadorDeFondo(),
) {
  const pendientes = new Map<string, Lote<C>>();
  const pendientesFondo = new Map<string, Lote<C>>();
  let cancelar: (() => void) | null = null;
  let cancelarFondo: (() => void) | null = null;
  const vaciarMapa = (mapa: Map<string, Lote<C>>) => {
    if (mapa.size === 0) return;
    const lotes = [...mapa.values()];
    mapa.clear();
    envolver(() => {
      for (const l of lotes) aplicar(l.session, l.workspace, l.chunks);
    });
  };
  const vaciarPrioritarios = () => {
    cancelar?.();
    cancelar = null;
    vaciarMapa(pendientes);
  };
  const vaciarFondo = () => {
    cancelarFondo?.();
    cancelarFondo = null;
    vaciarMapa(pendientesFondo);
  };
  const vaciar = () => {
    cancelar?.();
    cancelar = null;
    cancelarFondo?.();
    cancelarFondo = null;
    if (pendientes.size === 0 && pendientesFondo.size === 0) return;
    const lotes = [...pendientes.values(), ...pendientesFondo.values()];
    pendientes.clear();
    pendientesFondo.clear();
    envolver(() => {
      for (const l of lotes) aplicar(l.session, l.workspace, l.chunks);
    });
  };
  const vaciarUno = (session: string, workspace: string | undefined) => {
    const clave = `${workspace ?? ""}\u0000${session}`;
    const lote = pendientes.get(clave);
    if (lote) {
      pendientes.delete(clave);
      if (pendientes.size === 0) {
        cancelar?.();
        cancelar = null;
      }
      envolver(() => aplicar(lote.session, lote.workspace, lote.chunks));
      return;
    }
    const loteFondo = pendientesFondo.get(clave);
    if (!loteFondo) return;
    pendientesFondo.delete(clave);
    if (pendientesFondo.size === 0) {
      cancelarFondo?.();
      cancelarFondo = null;
    }
    envolver(() => aplicar(loteFondo.session, loteFondo.workspace, loteFondo.chunks));
  };
  return {
    meter(session: string, workspace: string | undefined, chunk: C | Delta) {
      const normalized = ("kind" in chunk ? chunk : { kind: "delta", ...chunk }) as C;
      const clave = `${workspace ?? ""}\u0000${session}`;
      const prioritaria = !esPrioritaria || esPrioritaria(session, workspace);
      if (prioritaria) {
        const fondo = pendientesFondo.get(clave);
        if (fondo) {
          pendientesFondo.delete(clave);
          if (pendientesFondo.size === 0) {
            cancelarFondo?.();
            cancelarFondo = null;
          }
          fondo.chunks.push(normalized);
          pendientes.set(clave, fondo);
        } else {
          const lote = pendientes.get(clave);
          if (lote) lote.chunks.push(normalized);
          else pendientes.set(clave, { session, workspace, chunks: [normalized] });
        }
        cancelar ??= programar(vaciarPrioritarios);
        return;
      }
      const loteActivo = pendientes.get(clave);
      if (loteActivo) {
        loteActivo.chunks.push(normalized);
        return;
      }
      const loteFondo = pendientesFondo.get(clave);
      if (loteFondo) loteFondo.chunks.push(normalized);
      else pendientesFondo.set(clave, { session, workspace, chunks: [normalized] });
      cancelarFondo ??= programarFondo(vaciarFondo);
    },
    vaciar,
    vaciarUno,
  };
}
