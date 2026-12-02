/**
 * Qué tramos del hilo están montados. Un tramo son `CHUNK` bloques contados
 * desde el principio: su id no cambia cuando el hilo crece por el final, y
 * anteponer uno no mueve lo que ya está pintado. Abrir monta los dos últimos.
 */

export const CHUNK = 10;

// `origin` son los bloques antepuestos por páginas anteriores del historial: el tramo 0
// sigue empezando en el bloque que encabezaba, y los de antes tienen id negativo.

/** El primer tramo del hilo, a medias si `origin` no es múltiplo de `CHUNK`. */
export function headChunk(origin = 0): number {
  return Math.floor(-origin / CHUNK);
}

/** El bloque con que empieza lo montado desde el tramo `id`. */
export function chunkStart(id: number, origin = 0): number {
  return Math.max(0, id * CHUNK + origin);
}

export function chunkAt(block: number, origin = 0): number {
  return Math.floor((block - origin) / CHUNK);
}

/** El tramo en el que empieza lo montado al abrir un hilo de `total` bloques. */
export function tailChunk(total: number, origin = 0): number {
  return Math.max(headChunk(origin), chunkAt(total - 1, origin) - 1);
}

/** Los ids de tramo montados, del primero al último que tiene bloques. */
export function chunkIds(total: number, first: number, origin = 0): number[] {
  if (total <= 0) return [];
  const last = chunkAt(total - 1, origin);
  const ids: number[] = [];
  for (let id = Math.max(headChunk(origin), Math.min(first, last)); id <= last; id++) ids.push(id);
  return ids;
}

export function chunkOf<T>(blocks: T[], id: number, origin = 0): T[] {
  return blocks.slice(chunkStart(id, origin), Math.max(0, (id + 1) * CHUNK + origin));
}

/**
 * Dónde se quedó leyendo alguien: la clave del bloque y su distancia al borde de
 * arriba. Un índice de bloque cambia al plegarse un turno o al anteponer una página.
 */
export type Lectura = { clave: string; desfase: number };

export type MsgRef = {
  clave?: string;
  turno?: string;
};

export type BlockRef = {
  tipo: string;
  i: number;
  msg?: MsgRef;
  activity?: { key: string } | null;
};

const SYNTHETIC_HISTORICAL_KEY = /^historical:\d+$/;

function stableActivityKey(block: BlockRef | undefined): string | null {
  const key = block?.activity?.key;
  if (!key || SYNTHETIC_HISTORICAL_KEY.test(key)) return null;
  return key;
}

/**
 * Calcula cuántos bloques se antepusieron antes del primer tramo montado,
 * resistiendo recreación de mensajes (`conservarPorClave`) y fusiones en la frontera.
 */
export function prependedBlockShift<B extends BlockRef, M extends MsgRef>(
  beforeBlocks: readonly B[],
  beforeMsgs: readonly M[],
  afterBlocks: readonly B[],
  afterMsgs: readonly M[],
): number {
  const limit = Math.min(beforeBlocks.length, 32);
  for (let oldIdx = 0; oldIdx < limit; oldIdx++) {
    const b1 = beforeBlocks[oldIdx];
    if (!b1) continue;
    const m1 = beforeMsgs[b1.i] ?? b1.msg;
    const actKey1 = stableActivityKey(b1);
    const hasActivity1 = Boolean(b1.activity);
    const clave1 = b1.msg?.clave ?? m1?.clave ?? null;
    const turno1 = !actKey1 ? (b1.msg?.turno ?? m1?.turno ?? null) : null;
    const matchIdx = afterBlocks.findIndex((b2, idx) => {
      if (idx <= oldIdx) return false;
      if (b2.tipo !== b1.tipo || Boolean(b2.activity) !== hasActivity1) return false;
      if (actKey1 && stableActivityKey(b2) === actKey1) return true;
      const m2 = afterMsgs[b2.i];
      if (m1 && m2 === m1) return true;
      if (clave1 && (b2.msg?.clave === clave1 || m2?.clave === clave1)) return true;
      if (!hasActivity1 && turno1 && (b2.msg?.turno === turno1 || m2?.turno === turno1)) return true;
      return false;
    });
    if (matchIdx > oldIdx) return matchIdx - oldIdx;
  }
  return 0;
}
