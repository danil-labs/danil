import { type SidebarView } from "../../../ui/src/lib/sidebarView.ts";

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
