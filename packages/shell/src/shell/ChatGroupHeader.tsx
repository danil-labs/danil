import ChevronRight from "lucide-solid/icons/chevron-right";
import MessageSquare from "lucide-solid/icons/message-square";
import SquarePen from "lucide-solid/icons/square-pen";
import { Show } from "solid-js";
import { destinoEnVuelo } from "../../../ui/src/lib/drag";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";
import { rolledOutcome } from "../../../ui/src/index";
import { SidebarMenuButton } from "../../../ui/src/sidebar";
import type { SessionRow } from "../../../features/projects/src/screens/Sessions";
import EstadoDeTarea from "../../../features/projects/src/screens/TaskStatus";
import { Pressable } from "../../../ui/src/Pressable";

/** El rasgo que enciende la cabecera sobre la que se soltaría la tarea que va en la mano. */
const RECIBE_LA_TAREA = ["ring-2", "ring-primary"];

/** La cabecera del grupo «Chat» (tareas sin proyecto): plegable y destino de arrastre, sin menú de proyecto. */
export default function ChatGroupHeader(pp: {
  dragFolder?: string | null;
  rotulo: string;
  abierto: boolean;
  tareas: SessionRow[];
  vivas: string[];
  aprobando: string[];
  onToggle: () => void;
  onNuevaTarea: () => void;
}) {
  const recibiendo = () => (pp.dragFolder ?? destinoEnVuelo()) === "";
  return (
    <div
      data-chat-group=""
      class={cn(
        "group grid min-w-0 grid-cols-[20px_minmax(0,1fr)_auto] items-center rounded-sm",
        pp.abierto && "mb-1",
        recibiendo() && RECIBE_LA_TAREA,
      )}
      data-destino=""
    >
      <Pressable
        class="relative grid size-5 place-items-center rounded-sm text-neutral-500 outline-none hover:bg-surface-muted hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        aria-expanded={pp.abierto}
        aria-label={
          pp.abierto
            ? t("shell.sidebar.collapse_group", { name: pp.rotulo })
            : t("shell.sidebar.expand_group", { name: pp.rotulo })
        }
        onClick={() => pp.onToggle()}
      >
        <span class="transition-opacity group-hover:opacity-0">
          <MessageSquare size={13} aria-hidden="true" />
        </span>
        <ChevronRight
          size={14}
          aria-hidden="true"
          class={cn("absolute opacity-0 transition-[opacity,transform] group-hover:opacity-100", pp.abierto && "rotate-90")}
        />
      </Pressable>

      <SidebarMenuButton
        class="h-[34px] min-h-[34px] grid-cols-[minmax(0,1fr)_auto] text-label font-semibold"
        selectionMark={false}
        onClick={() => pp.onToggle()}
      >
        <span class="truncate">{pp.rotulo}</span>
        <Show when={!pp.abierto}>
          <EstadoDeTarea
            ambito="plegadas"
            aprobando={pp.tareas.some((x) => pp.aprobando.includes(x.id))}
            viva={pp.tareas.some((x) => pp.vivas.includes(x.id))}
            esperando={pp.tareas.some((x) => x.esperando)}
            outcome={rolledOutcome(pp.tareas.filter((x) => x.sin_ver))}
            sinVer={pp.tareas.some((x) => x.sin_ver)}
          />
        </Show>
      </SidebarMenuButton>

      <Pressable
        class="mr-1 grid size-6 shrink-0 place-items-center rounded-sm text-neutral-500 opacity-0 outline-none hover:bg-surface-muted hover:text-neutral-950 focus-visible:opacity-100 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary group-hover:opacity-100 group-focus-within:opacity-100"
        data-loose-task=""
        aria-label={t("shell.sidebar.new_loose_task")}
        title={t("shell.sidebar.new_loose_task")}
        onClick={(e) => {
          e.stopPropagation();
          pp.onNuevaTarea();
        }}
      >
        <SquarePen size={14} aria-hidden="true" />
      </Pressable>
    </div>
  );
}
