import ChevronDown from "lucide-solid/icons/chevron-down";
import { Show, type JSX } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";
import { Pressable } from "../../../ui/src/Pressable";

/**
 * Collapsible left-rail section with chevron toggle and right-side actions slot.
 */
export function RailSection(props: {
  id: string;
  title: string;
  collapsed: boolean;
  onToggle: () => void;
  role?: "group";
  badge?: JSX.Element;
  actions?: JSX.Element;
  children: JSX.Element;
  class?: string;
  dataSidebarPlugins?: boolean;
  dataSidebarBots?: boolean;
  dataSidebarProjects?: boolean;
  dataSidebarTasksSection?: boolean;
  headerDataDock?: boolean;
  headerDataTasks?: boolean;
}) {
  return (
    <section
      role={props.role}
      data-rail-section={props.id}
      data-collapsed={props.collapsed ? "true" : undefined}
      data-sidebar-plugins={props.dataSidebarPlugins ? "" : undefined}
      data-sidebar-bots={props.dataSidebarBots ? "" : undefined}
      data-sidebar-projects={props.dataSidebarProjects ? "" : undefined}
      data-sidebar-tasks-section={props.dataSidebarTasksSection ? "" : undefined}
      aria-label={props.title}
      class={cn("mt-0.5 flex min-w-0 shrink-0 flex-col", props.class)}
    >
      <div
        data-dock-header={props.headerDataDock ? "" : undefined}
        data-sidebar-tasks-header={props.headerDataTasks ? "" : undefined}
        class="group/rail-section flex h-8 min-w-0 items-center justify-between gap-1 pl-3.5 pr-3"
      >
        <Pressable
          class="flex min-w-0 items-center gap-1 rounded-sm px-1 py-0.5 text-ui font-medium text-neutral-500 transition-colors hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary"
          data-rail-section-toggle={props.id}
          aria-expanded={!props.collapsed}
          aria-label={
            props.collapsed
              ? t("shell.sidebar.rail.expand_section", { name: props.title })
              : t("shell.sidebar.rail.collapse_section", { name: props.title })
          }
          onClick={() => props.onToggle()}
        >
          <span class="truncate">{props.title}</span>
          <ChevronDown
            size={14}
            aria-hidden="true"
            class={cn(
              "shrink-0 text-neutral-500 transition-transform duration-150 motion-reduce:transition-none",
              props.collapsed && "-rotate-90",
            )}
          />
          <Show when={props.badge}>{props.badge}</Show>
        </Pressable>
        <Show when={props.actions}>
          <div class="flex shrink-0 items-center gap-0.5">{props.actions}</div>
        </Show>
      </div>
      <Show when={!props.collapsed}>
        <div class="mt-1 min-w-0">{props.children}</div>
      </Show>
    </section>
  );
}
