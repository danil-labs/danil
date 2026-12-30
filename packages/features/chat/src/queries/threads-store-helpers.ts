import { anexarDeltas, anexarRazonamientos } from "../model/transcript.ts";
import type { FrameChunk } from "../model/deltaFrames.ts";
import type { Msg } from "../screens/Chat.tsx";

/** Qué demora un envío: `router` espera el pase del Router IA gratis, con la máquina ya encendida. */
export type MachineWait = { machine: string; phase: "waking" | "connecting" | "router" };
export type MachineReadinessRow = { id: string; local?: boolean; on?: boolean; connection?: string };

/** Una máquina anunciada como `online` por el relay deja atrás «Encendiendo…» sin esperar a que resuelva `send_message`. */
export function isMachineReadyForWait(machineId: string, rows: readonly MachineReadinessRow[]): boolean {
  const row = rows.find((m) => m.id === machineId);
  return Boolean(row && (row.local || (row.on && row.connection !== "unknown")));
}

/** Si la espera ya terminó porque su máquina está lista; la del pase la retira quien envía. */
export const waitEnded = (wait: MachineWait, rows: readonly MachineReadinessRow[]) =>
  wait.phase !== "router" && isMachineReadyForWait(wait.machine, rows);

export function aplicarLote(mensajes: Msg[], chunks: FrameChunk[], afters: (() => void)[]): Msg[] {
  let current = mensajes;
  let pendingDeltas: Extract<FrameChunk, { kind: "delta" }>[] = [];
  let pendingReasoning: Extract<FrameChunk, { kind: "reasoning" }>[] = [];
  const flushPending = () => {
    if (pendingDeltas.length) { current = anexarDeltas(current, pendingDeltas); pendingDeltas = []; }
    if (pendingReasoning.length) { current = anexarRazonamientos(current, pendingReasoning); pendingReasoning = []; }
  };
  for (const chunk of chunks) {
    if (chunk.kind === "delta") { if (pendingReasoning.length) flushPending(); pendingDeltas.push(chunk); }
    else if (chunk.kind === "reasoning") { if (pendingDeltas.length) flushPending(); pendingReasoning.push(chunk); }
    else { flushPending(); current = chunk.apply(current); if (chunk.after) afters.push(chunk.after); }
  }
  flushPending();
  return current;
}

export function pruneResolvedMachineWaits(
  prev: Record<string, MachineWait>,
  rows: readonly MachineReadinessRow[],
): Record<string, MachineWait> {
  let changed = false;
  const next: Record<string, MachineWait> = { ...prev };
  for (const [id, wait] of Object.entries(prev)) {
    if (waitEnded(wait, rows)) {
      delete next[id];
      changed = true;
    }
  }
  return changed ? next : prev;
}
