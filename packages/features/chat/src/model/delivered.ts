type SavedTurn = { id?: string | null; role: string; text: string };
type Sent = { text: string; afterTurn: string | null };

const anchorIn = (entry: Sent, turns: readonly SavedTurn[]) => (entry.afterTurn ? turns.findIndex((turn) => turn.id === entry.afterTurn) : -1);

/** Si la tarea ya tiene este mensaje después del turno que había al escribirlo. Sin tipos de pantalla: también la usa `/m/`. */
export const deliveredIn = (entry: Sent, turns: readonly SavedTurn[]): boolean =>
  turns.slice(anchorIn(entry, turns) + 1).some((turn) => turn.role === "user" && turn.text.trim() === entry.text.trim());

/**
 * Si un mensaje a una subtarea quedó en su conversación. `yes` solo con el mismo texto después del turno de referencia:
 * sin esa referencia puede ser uno anterior, y uno sin texto (la respuesta a una pregunta, solo adjuntos) no se
 * distingue de otro.
 */
export function keptIn(entry: Sent, turns: readonly SavedTurn[]): "no" | "yes" | "unknown" {
  const at = anchorIn(entry, turns);
  if (entry.afterTurn && at < 0) return "unknown";
  if (!entry.text.trim()) return turns.slice(at + 1).some((turn) => turn.role === "user") ? "unknown" : "no";
  if (!deliveredIn(entry, turns)) return "no";
  return at < 0 ? "unknown" : "yes";
}
