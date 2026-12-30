import Server from "lucide-solid/icons/server";
import { sharedLazy } from "../../../ui/src/lib/sharedLazy";
import type { AppToolsProps } from "./AppToolsBody";

const AppToolsBody = sharedLazy<AppToolsProps>(
  () => import("./AppToolsBody"),
  () => (
    <span aria-hidden="true" class="grid size-8 shrink-0 place-items-center rounded-md text-neutral-500">
      <Server size={16} aria-hidden="true" />
    </span>
  ),
);

// Lo de la app que avisa de algo, al pie de la columna de organizaciones; tema, mantener despierta y bug viven en el perfil (`ProfileMenu`).

export default function AppTools(props: AppToolsProps) {
  return (
    <div class="flex shrink-0 flex-col items-center gap-1 text-xs" data-app-tools="">
      <AppToolsBody {...props} />
    </div>
  );
}
