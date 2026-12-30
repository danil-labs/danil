/**
 * Cajas que el compositor reserva antes de tener la ruta.
 * Cada una ocupa el índice en el que va a aterrizar el archivo. Cuando la
 * lista llega a ese índice, la caja se apaga en el mismo pintado: no hay un
 * segundo cuadro al lado del archivo que acaba de aparecer.
 */

import { nombreDe } from "../../../../ui/src/lib/steps.ts";

const PARECE_IMAGEN = /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif|svg)$/i;

export function pareceImagen(rel: string) {
  return PARECE_IMAGEN.test(nombreDe(rel));
}

export type FormaDeCaja = "imagen" | "archivo";

/** Cuánto lleva un archivo grande: subiendo a S3 o bajando a la máquina de la tarea. */
export type ProgresoDeCaja = { fase: "subiendo" | "llevando"; hecho: number; total: number; nombre: string };

export type CajaEnCamino = {
  id: number;
  forma: FormaDeCaja;
  /** Índice que ocupará el archivo cuando entre en la lista. */
  orden: number;
  cancelada: boolean;
  /**
   * Un archivo grande no reserva índice: tarda minutos y los demás entran
   * antes. Su caja va al final hasta que llega, y entonces entra al final.
   */
  fija?: boolean;
  progreso?: ProgresoDeCaja;
};

export function reservar(
  cajas: CajaEnCamino[],
  formas: FormaDeCaja[],
  yaEnLaCaja: number,
  siguienteId: () => number,
): { cajas: CajaEnCamino[]; ids: number[] } {
  const quedan = cajas.filter((c) => c.cancelada || yaEnLaCaja <= c.orden);
  const esperando = quedan.filter((c) => !c.fija && yaEnLaCaja <= c.orden).length;
  const inicio = yaEnLaCaja + esperando;
  const ids: number[] = [];
  const nuevas = formas.map((forma, i) => {
    const id = siguienteId();
    ids.push(id);
    return { id, forma, orden: inicio + i, cancelada: false };
  });
  return { cajas: [...quedan, ...nuevas], ids };
}

/** La caja de un archivo grande, al final de la fila y sin índice. */
export function reservarFija(cajas: CajaEnCamino[], forma: FormaDeCaja, nombre: string, total: number, id: number): CajaEnCamino[] {
  return [...cajas, { id, forma, orden: Number.POSITIVE_INFINITY, cancelada: false, fija: true, progreso: { fase: "subiendo", hecho: 0, total, nombre } }];
}

export function ponerProgreso(cajas: CajaEnCamino[], id: number, progreso: ProgresoDeCaja): CajaEnCamino[] {
  return cajas.map((c) => (c.id === id ? { ...c, progreso } : c));
}

/** Suelta la caja de un archivo grande: llegó, falló o se canceló. */
export function quitarFija(cajas: CajaEnCamino[], id: number): CajaEnCamino[] {
  return cajas.filter((c) => c.id !== id);
}

/** Las que todavía no tienen archivo en la lista. Una cancelada no se pinta. Las fijas van al final. */
export function visibles(cajas: CajaEnCamino[], yaEnLaCaja: number): CajaEnCamino[] {
  const vivas = cajas.filter((c) => !c.cancelada && (c.fija || yaEnLaCaja <= c.orden));
  return [...vivas.filter((c) => !c.fija), ...vivas.filter((c) => c.fija)];
}

export function cancelar(cajas: CajaEnCamino[], id: number): CajaEnCamino[] {
  return cajas.map((c) => (c.id === id ? { ...c, cancelada: true } : c));
}

/** Índices de este vuelo que la persona quitó antes de que el archivo entrara. */
export function ordenesCanceladas(cajas: CajaEnCamino[], ids: number[]): number[] {
  const mias = new Set(ids);
  return cajas.filter((c) => mias.has(c.id) && c.cancelada && !c.fija).map((c) => c.orden);
}

/**
 * Cierra el vuelo. `noLlegaron` son las que no se quedaron en la lista: las
 * cajas posteriores bajan su índice esa cantidad.
 */
export function cerrar(cajas: CajaEnCamino[], ids: number[], noLlegaron: number): CajaEnCamino[] {
  const mias = new Set(ids);
  const tope = cajas.reduce((max, c) => (mias.has(c.id) && !c.fija ? Math.max(max, c.orden) : max), -1);
  return cajas.flatMap((c) => {
    if (mias.has(c.id)) return [];
    if (noLlegaron > 0 && !c.fija && c.orden > tope) return [{ ...c, orden: c.orden - noLlegaron }];
    return [c];
  });
}
