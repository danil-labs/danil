/**
 * Batches incoming stream chunks across frames so rapid deltas coalesce into
 * single reactive updates instead of re-rendering per token.
 */

import type { Author, Msg } from "./messageTypes.ts";
import { anexarDeltas, anexarRazonamiento, type Delta } from "./transcript.ts";

export type StreamChunk =
  | ({ kind: "delta" } & Delta)
  | { kind: "reasoning"; text: string; messageId?: string; segmentId?: string; author: Author | null };

export type Lote = { session: string; workspace: string | undefined; chunks: StreamChunk[] };

/** Requests `run` for a future paint frame and returns a cancel handle. */
export type Programar = (run: () => void) => () => void;

const STREAM_INTERVAL_MS = 32;
const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

function createFrameScheduler(): Programar {
  let lastFlushAt = -Infinity;
  return (run) => {
    const visible = typeof requestAnimationFrame === "function" && document.visibilityState !== "hidden";
    const elapsed = nowMs() - lastFlushAt;
    let frameId: number | null = null;
    let nestedFrameId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      frameId = null;
      nestedFrameId = null;
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      lastFlushAt = nowMs();
      run();
    };

    if (visible) {
      if (elapsed >= STREAM_INTERVAL_MS) {
        frameId = requestAnimationFrame(finish);
      } else {
        frameId = requestAnimationFrame(() => {
          frameId = null;
          nestedFrameId = requestAnimationFrame(finish);
        });
      }
    }
    timerId = setTimeout(finish, visible ? 1000 : 50);

    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
      if (nestedFrameId !== null) cancelAnimationFrame(nestedFrameId);
      if (timerId !== undefined) clearTimeout(timerId);
      lastFlushAt = nowMs();
    };
  };
}

/**
 * Queues chunks per session/workspace and invokes `aplicar` once for all
 * pending sessions when the batch flushes.
 */
export function lotesDeDeltasAgrupados(
  aplicar: (lotes: readonly Lote[]) => void,
  programar: Programar = createFrameScheduler(),
) {
  const pendientes = new Map<string, Lote>();
  let cancelar: (() => void) | null = null;
  const vaciar = () => {
    cancelar?.();
    cancelar = null;
    if (pendientes.size === 0) return;
    const lotes = [...pendientes.values()];
    pendientes.clear();
    aplicar(lotes);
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
  };
}

export function applyStreamBatch(mensajes: Msg[], chunks: readonly StreamChunk[]): Msg[] {
  let current = mensajes;
  let pendingDeltas: Extract<StreamChunk, { kind: "delta" }>[] = [];
  const flushDeltas = () => {
    if (!pendingDeltas.length) return;
    current = anexarDeltas(current, pendingDeltas);
    pendingDeltas = [];
  };
  for (const chunk of chunks) {
    if (chunk.kind === "delta") pendingDeltas.push(chunk);
    else {
      flushDeltas();
      current = anexarRazonamiento(current, chunk);
    }
  }
  flushDeltas();
  return current;
}

export function lotesDeDeltas(
  aplicar: (session: string, workspace: string | undefined, chunks: StreamChunk[]) => void,
  programar?: Programar,
) {
  return lotesDeDeltasAgrupados((lotes) => {
    for (const l of lotes) aplicar(l.session, l.workspace, l.chunks);
  }, programar);
}
