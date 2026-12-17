import MoreVertical from "lucide-solid/icons/more-vertical";
import { cn } from "./lib/utils";
import { PopoverTrigger } from "./Popover";
import { Pressable } from "./Pressable";

/**
 * Shared vertical 3-dots row menu trigger used by both Tasks (`sessions-row-menu.tsx`)
 * and Projects (`ProjectsSection.tsx`) so rail rows render the exact same button.
 * @layer atom — Botón de tres puntos que abre el menú de una fila del riel.
 */
export function RowMenuTrigger(props: {
  /** Rail mode (`size={14}`, `task-card-mark`, `rounded-[5px]`) vs standard list row (`size={15}`). */
  rail?: boolean;
  open?: boolean;
  label: string;
  title: string;
  class?: string;
  "data-project-menu-trigger"?: string;
}) {
  return (
    <PopoverTrigger
      as={(trigger: object) => (
        <Pressable
          {...trigger}
          data-project-menu-trigger={props["data-project-menu-trigger"]}
          class={cn(
            props.rail
              ? cn(
                  "task-card-mark rounded-[5px] border-0 bg-transparent p-0 text-neutral-500 hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-2 focus-visible:outline-primary",
                  props.open && "bg-neutral-200 text-neutral-950",
                )
              : "grid place-items-center rounded-sm border-0 bg-transparent px-1 py-0.5 leading-[1.3] text-neutral-500 hover:bg-neutral-200 hover:text-neutral-950",
            props.class,
          )}
          aria-label={props.label}
          aria-haspopup="menu"
          title={props.title}
        >
          <MoreVertical size={props.rail ? 14 : 15} aria-hidden="true" />
        </Pressable>
      )}
    />
  );
}
