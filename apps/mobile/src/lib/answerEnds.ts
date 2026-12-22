/**
 * Dónde terminó de contestar el agente, como la ventana
 * (`packages/features/chat/src/model/answerEnds.ts`). Lo dice el motor: en vivo con
 * `background` y `done`, y en lo guardado con `Turn.answer_ends`; nunca se deduce del
 * texto. Lo marcado queda a la vista y no se pliega como avance aunque el turno siga.
 * Sin React Native: se prueba en Node.
 */
import type { Turn } from "@danil/protocol";
import type { LivePiece } from "./activityStream.ts";

type Pieces = NonNullable<Turn["pieces"]>;

/** Marca lo dicho tras la última herramienta; un turno que acabó en herramienta contestó antes de ella. */
export function markAnswered(live: readonly LivePiece[]): readonly LivePiece[] {
  const answered = new Set<number>();
  for (let i = live.length - 1; i >= 0; i--) {
    const piece = live[i];
    if (piece.answered || ("step" in piece && answered.size)) break;
    if ("text" in piece && piece.text.trim()) answered.add(i);
  }
  return answered.size ? live.map((piece, i) => (answered.has(i) ? { ...piece, answered: true } : piece)) : live;
}

/** Qué piezas de texto de un turno guardado son una respuesta terminada. */
export function answeredPieces(pieces: Readonly<Pieces>, ends: readonly number[] | null | undefined): Set<number> {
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

/** Las respuestas vistas en vivo, que la lectura retira de `live` al guardarse. */
export function rememberAnswered(seen: ReadonlySet<string>, live: readonly LivePiece[]): ReadonlySet<string> {
  const fresh = live.flatMap((piece) => (piece.answered && "text" in piece && !seen.has(plain(piece.text)) ? [plain(piece.text)] : []));
  return fresh.length ? new Set([...seen, ...fresh]) : seen;
}

/** Lo guardado por un motor sin `answer_ends` conserva las marcas vistas en vivo. Sin nada que marcar, el mismo arreglo. */
export function keepAnswered(turns: readonly Turn[], seen: ReadonlySet<string>): readonly Turn[] {
  if (!seen.size) return turns;
  let changed = false;
  const next = turns.map((turn) => {
    if (turn.role === "user" || turn.answer_ends || !turn.pieces?.length) return turn;
    const ends = turn.pieces.flatMap((piece, i) => ("text" in piece && seen.has(plain(piece.text)) ? [i + 1] : []));
    if (!ends.length) return turn;
    changed = true;
    return { ...turn, answer_ends: ends };
  });
  return changed ? next : turns;
}
