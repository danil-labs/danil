type SavedTurn = { id?: string | null; role: string; text: string };

/** Si la tarea ya tiene este mensaje después del turno que había al escribirlo. Sin tipos de pantalla: también la usa `/m/`. */
export function deliveredIn(entry: { text: string; afterTurn: string | null }, turns: readonly SavedTurn[]): boolean {
  const anchor = entry.afterTurn ? turns.findIndex((turn) => turn.id === entry.afterTurn) : -1;
  return turns.slice(anchor + 1).some((turn) => turn.role === "user" && turn.text.trim() === entry.text.trim());
}
