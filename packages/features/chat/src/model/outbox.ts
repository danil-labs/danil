import type { Turn } from "./transcript-types.ts";

/**
 * Un mensaje escrito para una tarea cuya máquina no contestaba. Sale en orden
 * y una sola vez: `id` es el `clientMessageId` de `send_message`, y `args` lo
 * que se iba a mandar, igual en cada intento (el motor deduplica por la clave
 * solo si los argumentos coinciden).
 *
 * - `queued`: no salió; se manda al volver la máquina.
 * - `sending`: va en camino. Si la ventana se cierra así, al volver es `unconfirmed`.
 * - `unconfirmed`: pudo llegar. Antes de repetir se lee la tarea.
 * - `failed`: la máquina contestó que no; espera a que la persona reintente o cancele.
 */
export type OutboxState = "queued" | "sending" | "unconfirmed" | "failed";

export type OutboxEntry = {
  id: string;
  seq: number;
  context: string | null;
  workspace: string;
  machine: string;
  project: string;
  task: string;
  text: string;
  args: Record<string, unknown>;
  /** El último turno guardado cuando se escribió: lo entregado aparece después de él. */
  afterTurn: string | null;
  createdAt: number;
  state: OutboxState;
  attempts: number;
  sendingAt: number | null;
  error: string | null;
};

/** Otra ventana con la misma salida tiene este plazo para terminar un envío antes de darlo por incierto. */
export const SENDING_LEASE = 120_000;

const STATES: ReadonlySet<string> = new Set(["queued", "sending", "unconfirmed", "failed"]);

/** Lo guardado tal cual se pudo leer: lo que no tiene forma de entrada se descarta. */
export function parseEntries(value: unknown): OutboxEntry[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is OutboxEntry => !!row && typeof row === "object"
    && typeof row.id === "string" && typeof row.task === "string" && typeof row.machine === "string"
    && typeof row.workspace === "string" && typeof row.text === "string" && typeof row.seq === "number"
    && STATES.has(row.state) && !!row.args && typeof row.args === "object")
    .sort((a, b) => a.seq - b.seq);
}

/** Al abrir: lo que iba en camino hace más del plazo quedó a medias y es incierto. */
export function recover(entries: OutboxEntry[], now: number): OutboxEntry[] {
  return entries.map((entry) => entry.state === "sending" && now - (entry.sendingAt ?? 0) >= SENDING_LEASE
    ? { ...entry, state: "unconfirmed" as const, sendingAt: null }
    : entry);
}

/**
 * El siguiente que puede salir hacia `machine`: el primero de cada tarea, en el
 * orden en que se escribieron. Uno que falló retiene a los de su tarea; los de
 * otras tareas siguen.
 */
export function nextFor(entries: readonly OutboxEntry[], machine: string, now: number): OutboxEntry | null {
  const heads = new Map<string, OutboxEntry>();
  for (const entry of [...entries].sort((a, b) => a.seq - b.seq)) if (!heads.has(entry.task)) heads.set(entry.task, entry);
  const ready = [...heads.values()].filter((entry) => entry.machine === machine && entry.state !== "failed"
    && !(entry.state === "sending" && now - (entry.sendingAt ?? 0) < SENDING_LEASE));
  return ready.sort((a, b) => a.seq - b.seq)[0] ?? null;
}

/** Si la tarea ya tiene este mensaje después del turno que había al escribirlo. */
export function deliveredIn(entry: Pick<OutboxEntry, "text" | "afterTurn">, turns: readonly Turn[]): boolean {
  const anchor = entry.afterTurn ? turns.findIndex((turn) => turn.id === entry.afterTurn) : -1;
  return turns.slice(anchor + 1).some((turn) => turn.role === "user" && turn.text.trim() === entry.text.trim());
}

export const nextSeq = (entries: readonly OutboxEntry[]) => entries.reduce((max, entry) => Math.max(max, entry.seq), 0) + 1;
