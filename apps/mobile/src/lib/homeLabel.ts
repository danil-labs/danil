import { w } from "./i18n";
import { useWorkspaces } from "./workspaces";

/** Lo que dice el atrás hacia Inicio: el workspace actual o el nombre de Danil. */
export function useHomeLabel(): string {
  const { current } = useWorkspaces();
  return current?.name ?? w("common.brand_name");
}
