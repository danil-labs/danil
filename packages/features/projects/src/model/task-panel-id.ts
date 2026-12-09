/**
 * Los ids de panel de una familia de tareas, escritos como la lista ya escribe la raíz.
 *
 * La lista pinta una tarea de la máquina de la ventana con su id suelto (`pqznergq`) y la de otra máquina como
 * `<machine>~<id>` (`features/machines/src/model/fleet/ids.ts`, `SEP`). Recalcular el prefijo desde la lista de
 * máquinas falla cuando la máquina local llega escrita de otra forma (`mch_…` sin `local`, o sin entrada local):
 * el borrado aplicado quitaba `mch_…~pqznergq` y la fila `pqznergq` se quedaba (2026-12-09). Las hijas viven en la
 * misma máquina que su raíz, así que llevan el mismo prefijo que la fila que la persona borró.
 */
const SEP = "~";

/** El id crudo, sin prefijo de máquina. */
export const rawTaskId = (id: string) => id.slice(id.lastIndexOf(SEP) + 1);

/** El id de panel de `member` con el mismo prefijo (o sin él) que `root`, el id de la fila en la lista. */
export function memberPanelId(root: string, member: string): string {
  const cut = root.lastIndexOf(SEP);
  return cut < 0 ? rawTaskId(member) : `${root.slice(0, cut)}${SEP}${rawTaskId(member)}`;
}

/**
 * Las tareas que la ventana pinta mientras nacen y que todavía no llegan del disco. Una que ya aparece en
 * cualquier carpeta deja de nacer (su fila de verdad la sustituye, aunque la carpeta no coincida con la de
 * nacimiento): así, si el motor después deja de listarla, la siguiente lectura la suelta.
 */
export function stillBorn<T extends { row: { id: string } }>(born: readonly T[], lists: Readonly<Record<string, readonly { id: string }[]>>): readonly T[] {
  const listed = new Set(Object.values(lists).flatMap((rows) => rows.map((row) => row.id)));
  const pending = born.filter((n) => !listed.has(n.row.id));
  return pending.length === born.length ? born : pending;
}
