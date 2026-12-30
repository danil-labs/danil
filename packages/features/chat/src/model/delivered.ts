type SavedTurn = { id?: string | null; role: string; text: string };

/** Si la tarea ya tiene este mensaje después del turno que había al escribirlo. Sin tipos de pantalla: también la usa `/m/`. */
export function deliveredIn(entry: { text: string; afterTurn: string | null }, turns: readonly SavedTurn[]): boolean {
  const anchor = entry.afterTurn ? turns.findIndex((turn) => turn.id === entry.afterTurn) : -1;
  return turns.slice(anchor + 1).some((turn) => turn.role === "user" && turn.text.trim() === entry.text.trim());
}

/**
 * Si un mensaje a una subtarea quedó en su conversación. `yes` solo con el mismo texto después del turno de referencia:
 * sin esa referencia puede ser uno anterior, y uno sin texto (la respuesta a una pregunta, solo adjuntos) no se
 * distingue de otro.
 */
export function keptIn(entry: { text: string; afterTurn: string | null }, turns: readonly SavedTurn[]): "no" | "yes" | "unknown" {
  const at = entry.afterTurn ? turns.findIndex((turn) => turn.id === entry.afterTurn) : -1;
  if (entry.afterTurn && at < 0) return "unknown";
  const text = entry.text.trim();
  const written = turns.slice(at + 1).filter((turn) => turn.role === "user");
  if (text ? !written.some((turn) => turn.text.trim() === text) : !written.length) return "no";
  return text && at >= 0 ? "yes" : "unknown";
}
