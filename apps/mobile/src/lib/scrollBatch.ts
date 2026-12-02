/**
 * Listas que cargan al hacer scroll: se pinta lo que cabe en la pantalla más
 * otra pantalla de margen, y se sigue pintando mientras la persona baja. Nunca
 * un tope fijo que deje tareas fuera.
 */

/** Cuántas filas de `rowHeight` llenan `viewport` dos veces. Sin medida todavía, al menos una pantalla típica. */
export function batchForViewport(viewport: number, rowHeight: number): number {
  const row = Number.isFinite(rowHeight) && rowHeight > 0 ? rowHeight : 54;
  const height = Number.isFinite(viewport) && viewport > 0 ? viewport : 800;
  return Math.max(1, Math.ceil(height / row)) * 2;
}

/**
 * Reparte `budget` filas entre los grupos en su orden. Un grupo plegado no
 * gasta presupuesto. `more` dice si queda algo sin pintar en un grupo abierto.
 */
export function revealInGroups(
  groups: readonly { key: string; size: number }[],
  budget: number,
  folded: readonly string[],
): { shown: Record<string, number>; more: boolean } {
  const shown: Record<string, number> = {};
  let left = Math.max(0, Math.trunc(budget));
  let more = false;
  for (const group of groups) {
    if (folded.includes(group.key)) {
      shown[group.key] = 0;
      continue;
    }
    const take = Math.min(group.size, left);
    shown[group.key] = take;
    left -= take;
    if (take < group.size) more = true;
  }
  return { shown, more };
}

/** Falta menos de una pantalla para el final (o el contenido no llena la pantalla). */
export function nearEnd(at: { offset: number; viewport: number; content: number }): boolean {
  return at.offset + at.viewport * 2 >= at.content;
}
