import { leerPref } from "../../../session/src/prefs.ts";
import { sidebarViewKey, type SidebarView } from "../../../ui/src/lib/sidebarView.ts";

/**
 * Resuelve la clave de vista del riel. Durante la carga de un workspace
 * (`desk === null`), usa el último espacio guardado para que la vista y los
 * filtros guardados se apliquen desde el primer frame.
 */
export function resolvedSidebarViewKey(ws: string | null, desk: string | null): string {
  const space = desk ?? (ws ? leerPref<string | null>(`space.${ws}`, null) : null);
  return sidebarViewKey(ws, space);
}

/**
 * La vista que se aplica: de las carpetas elegidas, las que siguen teniendo
 * tareas. Mientras el workspace está cargando, conserva `v.folders` para no
 * descartar el filtro guardado mientras `counts` todavía está vacío.
 */
export function effectiveSidebarView(
  view: SidebarView,
  counts: ReadonlyMap<string, number>,
  loadingWorkspace?: boolean,
): SidebarView {
  if (loadingWorkspace) return view;
  const carpetas = view.folders.filter((f) => (counts.get(f) ?? 0) > 0);
  return carpetas.length === view.folders.length ? view : { ...view, folders: carpetas };
}
