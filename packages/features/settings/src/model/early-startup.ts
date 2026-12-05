/**
 * El arranque en dos tiempos: la lista ligera abre la ventana y
 * `workspaces_startup` la confirma.
 *
 * `workspaces_startup` corre las migraciones dentro y puede tardar minutos;
 * `list_workspaces` contesta en segundos (es lo que usa cambiar de workspace).
 * La ventana aplica la lista en cuanto llega y, cuando llega el arranque,
 * decide con `reconciliar` (`features/workspace/src/model/apply-kind.ts`, la
 * misma regla que `aplicar`) si lo que pintó sigue valiendo.
 *
 * Lo que no se negocia: `bloqueo` (`workspaces::base_decidida`) solo lo trae el
 * arranque. Llegue cuando llegue, tapa la app aunque la lista ya se haya
 * aplicado; eso lo hace quien llama, antes de mirar `reconciliar`.
 */

type Forma = {
  workspaces: { id: string }[];
  active: string | null;
  migrations?: unknown[];
  bloqueo?: unknown;
};

/**
 * Si la lista ligera basta para abrir la ventana antes del arranque: con un
 * activo que esté en la lista. Sin activo, `aplicar` abriría el alta, y puede
 * ser una instalación que el arranque va a rechazar (`bloqueo`).
 */
export function listaBasta(lista: Forma): boolean {
  if (lista.bloqueo) return false;
  if (lista.active === null) return false;
  return lista.workspaces.some((w) => w.id === lista.active);
}
