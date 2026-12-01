import Layers from "lucide-solid/icons/layers";
import Plus from "lucide-solid/icons/plus";
import { createSignal, For, Show } from "solid-js";
import type {
  CreateWorkspaceProjectInput,
  UpdateWorkspaceProjectInput,
  WorkspaceProject,
} from "../../../platform-client/src/workspace-projects";
import { Button } from "../../../ui/src/Button";
import { t } from "../../../ui/src/lib/i18n";
import { Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { Pressable } from "../../../ui/src/Pressable";
import { ProjectIconBadge } from "../../../ui/src/ProjectIcon";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../../../ui/src/sidebar";
import { RETARDO_TOOLTIP, TooltipContent, TooltipRoot, TooltipTrigger } from "../../../ui/src/Tooltip";

export type WorkspaceProjectItem = WorkspaceProject;
export type { CreateWorkspaceProjectInput, UpdateWorkspaceProjectInput };

/** Expanded Proyectos rail section (placed below Danil Bots, above Tareas). */
export function ProjectsSection(props: {
  projects: WorkspaceProjectItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
}) {
  return (
    <section
      aria-label={t("shell.sidebar.projects")}
      data-sidebar-projects=""
      class="shrink-0 border-t border-border pt-2"
    >
      <div class="flex h-7 items-center gap-1 px-2">
        <span class="text-caption font-medium text-neutral-500">{t("shell.sidebar.projects")}</span>
        <Button
          variant="ghost"
          size="icon"
          class="ml-auto size-6 shrink-0 text-neutral-500"
          data-new-workspace-project=""
          aria-label={t("shell.sidebar.projects_new")}
          title={t("shell.sidebar.projects_new")}
          onClick={() => props.onNew()}
        >
          <Plus size={14} aria-hidden="true" />
        </Button>
      </div>
      <Show
        when={props.projects.length > 0}
        fallback={
          <p class="m-0 px-2 py-1 text-caption text-neutral-500" data-sidebar-projects-empty="">
            {t("shell.sidebar.projects_empty")}
          </p>
        }
      >
        <SidebarMenu class="max-h-36 overflow-x-hidden overflow-y-auto px-1">
          <For each={props.projects}>
            {(item) => (
              <SidebarMenuItem>
                <SidebarMenuButton
                  data-workspace-project={item.id}
                  isActive={props.selectedId === item.id}
                  onClick={() => props.onSelect(item.id)}
                >
                  <ProjectIconBadge
                    icon={item.icon}
                    color={item.color}
                    iconImage={item.iconImage}
                    size={18}
                  />
                  <span>{item.name}</span>
                  <Show when={item.folderIds.length > 0}>
                    <span class="ui-sidebar-menu-badge text-2xs text-neutral-500 tabular-nums">
                      {item.folderIds.length}
                    </span>
                  </Show>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
          </For>
        </SidebarMenu>
      </Show>
    </section>
  );
}

/** Collapsed 34x34px Layers trigger + 256px Kobalte Popover Portal flyout for Proyectos. */
export function ProjectsFlyout(props: {
  projects: WorkspaceProjectItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
}) {
  const [open, setOpen] = createSignal(false);

  return (
    <Popover open={open()} onOpenChange={setOpen} placement="right-start" gutter={8}>
      <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="right" gutter={8}>
        <TooltipTrigger
          as={PopoverTrigger}
          type="button"
          data-sidebar-projects-trigger=""
          data-active={props.selectedId ? "true" : undefined}
          aria-label={t("shell.sidebar.projects")}
          class="marca-seleccion grid size-[34px] shrink-0 place-items-center rounded-md text-neutral-500 outline-none hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary data-[active=true]:bg-neutral-200 data-[active=true]:text-neutral-950 data-[expanded]:bg-neutral-200 data-[expanded]:text-neutral-950"
        >
          <Layers size={16} aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent class="whitespace-nowrap">{t("shell.sidebar.projects")}</TooltipContent>
      </TooltipRoot>
      <PopoverContent
        data-projects-flyout=""
        aria-label={t("shell.sidebar.projects")}
        class="flex max-h-[min(60vh,420px)] w-[256px] flex-col gap-1 overflow-hidden p-2"
      >
        <div class="flex items-center justify-between px-1.5 py-0.5">
          <span class="text-caption font-semibold text-neutral-950">{t("shell.sidebar.projects")}</span>
        </div>
        <div class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          <Show
            when={props.projects.length > 0}
            fallback={
              <p class="m-0 px-1.5 py-2 text-caption text-neutral-500">
                {t("shell.sidebar.projects_empty")}
              </p>
            }
          >
            <SidebarMenu>
              <For each={props.projects}>
                {(item) => (
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      data-workspace-project={item.id}
                      isActive={props.selectedId === item.id}
                      onClick={() => {
                        setOpen(false);
                        props.onSelect(item.id);
                      }}
                    >
                      <ProjectIconBadge
                        icon={item.icon}
                        color={item.color}
                        iconImage={item.iconImage}
                        size={18}
                      />
                      <span>{item.name}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
              </For>
            </SidebarMenu>
          </Show>
        </div>
        <div class="border-t border-border pt-1.5">
          <Pressable
            data-flyout-new-project=""
            class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-ui text-neutral-700 hover:bg-surface-muted hover:text-neutral-950"
            onClick={() => {
              setOpen(false);
              props.onNew();
            }}
          >
            <Plus size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
            <span class="truncate">{t("shell.sidebar.projects_new")}</span>
          </Pressable>
        </div>
      </PopoverContent>
    </Popover>
  );
}
