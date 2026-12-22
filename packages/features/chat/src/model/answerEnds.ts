/**
 * Dónde terminó de contestar el agente.
 *
 * Lo dice el motor: en vivo con `background` y `done`, y en lo guardado con
 * `Turn.answer_ends`. Nunca se deduce del texto. Lo marcado es respuesta a la
 * persona y no vuelve a la fila de actividad como narración, aunque el turno siga
 * o el aviso de un proceso abra otro turno antes de releer el que cerró.
 */
import type { Msg } from "./messageTypes.ts";
import type { Piece } from "./transcript-types.ts";

const isStep = (m: Msg) => Boolean(m.paso) || (m.role === "system" && m.meta === "usó");
const isBoundary = (m: Msg) => m.role === "user" && !m.permission && !m.respuestas?.length && !m.shell;

/**
 * Marca como respuesta lo dicho tras la última herramienta. Un turno que acabó en
 * herramienta dijo lo último antes de ella (`orchestration::mensaje_final`).
 */
export function markAnswered(messages: Msg[]): Msg[] {
  const answered = new Set<number>();
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (isBoundary(m) || m.respondido) break;
    if (isStep(m) && answered.size) break;
    if (m.role === "agent" && m.text.trim()) answered.add(i);
  }
  return answered.size ? messages.map((m, i) => (answered.has(i) ? { ...m, respondido: true } : m)) : messages;
}

/** Lo mismo para un turno guardado: qué piezas de texto son una respuesta terminada. */
export function answeredPieces(pieces: readonly Piece[], ends: readonly number[] | null | undefined): Set<number> {
  const answered = new Set<number>();
  let from = 0;
  for (const end of [...(ends ?? [])].sort((a, b) => a - b)) {
    let i = Math.min(end, pieces.length) - 1;
    while (i >= from && "tool" in pieces[i]) i--;
    for (; i >= from && "text" in pieces[i]; i--) answered.add(i);
    from = Math.max(from, end);
  }
  return answered;
}

const plain = (text: string) => text.replace(/\s+/g, " ").trim();

/** Al cerrar, lo guardado por un motor sin `answer_ends` conserva las marcas vistas en vivo. */
export function keepAnswered(live: readonly Msg[], saved: Msg[]): Msg[] {
  if (!live.some((m) => m.respondido)) return saved;
  const said = live.filter((m) => m.role === "agent" && m.text.trim());
  let next = 0;
  return saved.map((m) => {
    if (m.role !== "agent" || !m.text.trim()) return m;
    const at = said.findIndex((row, i) => i >= next && plain(row.text) === plain(m.text));
    if (at < 0) return m;
    next = at + 1;
    return said[at].respondido && !m.respondido ? { ...m, respondido: true } : m;
  });
}
