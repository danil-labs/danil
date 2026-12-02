import Server from "lucide-solid/icons/server";
import { sharedLazy } from "../../../ui/src/lib/sharedLazy";

const Almacenamiento = sharedLazy(
  () => import("./Storage"),
  (props: { vertical?: boolean }) => (
    <span
      aria-hidden="true"
      class={props.vertical ? "grid size-8 shrink-0 place-items-center rounded-md text-neutral-500" : "inline-flex items-center gap-1 px-1.5 py-0.5 text-neutral-500"}
    >
      <Server size={props.vertical ? 16 : 12} aria-hidden="true" />
    </span>
  ),
);

// Lo de la app que avisa de algo, al pie de la columna de organizaciones; tema, mantener despierta y bug viven en el perfil (`ProfileMenu`).

export default function AppTools(props: {
  workspace: string | null;
  /** Para el panel de archivos: tareas con turno vivo y con pestaña. */
  trabajando: string[];
  conPestana: string[];
  onAbrirTarea: (project: string, session: string) => void;
  /** El título y la carpeta de una tarea, para la pestaña Memoria de «Máquinas». */
  lookup?: (session: string) => { title: string; project?: string } | undefined;
}) {
  return (
    <div class="flex shrink-0 flex-col items-center gap-1 text-xs" data-app-tools="">
      <Almacenamiento
        vertical
        workspace={props.workspace}
        trabajando={props.trabajando}
        conPestana={props.conPestana}
        onAbrirTarea={props.onAbrirTarea}
        lookup={props.lookup}
      />
    </div>
  );
}
