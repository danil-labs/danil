import Archive from "lucide-solid/icons/archive";
import Ellipsis from "lucide-solid/icons/ellipsis";
import Settings from "lucide-solid/icons/settings";
import { createSignal, For, Show } from "solid-js";
import type {
  CreateWorkspaceProjectInput,
  UpdateWorkspaceProjectInput,
  WorkspaceProject,
} from "../../../platform-client/src/workspace-projects";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";
import { ITEM_DE_MENU, Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { Pressable } from "../../../ui/src/Pressable";
import { ProjectGlyph } from "../../../ui/src/ProjectIcon";
import {
  normalizeProjectColor,
  normalizeProjectIcon,
  normalizeProjectIconImage,
} from "../../../ui/src/projectIcons";

export type WorkspaceProjectItem = WorkspaceProject;
export type { CreateWorkspaceProjectInput, UpdateWorkspaceProjectInput };

/**
 * Collapsible Proyectos content placed below Danil Agents and above Tareas.
 * Renders minimalist single-line project rows reusing the Tasks hover highlight,
 * selected state, and hover/focus-revealed 3-dots action menu pattern.
 */
export function ProjectsSection(props: {
  projects: WorkspaceProjectItem[];
  loading?: boolean;
  reservedCount?: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onConfigure?: (id: string) => void;
  onArchive?: (id: string) => void | Promise<void>;
}) {
  const [openMenuId, setOpenMenuId] = createSignal<string | null>(null);

  return (
    <Show
      when={props.projects.length > 0}
      fallback={
        <Show
          when={props.loading}
          fallback={
            <p class="m-0 px-[18px] py-1 text-caption text-neutral-500 motion-safe:animate-fade-in" data-sidebar-projects-empty="">
              {t("shell.sidebar.projects_empty")}
            </p>
          }
        >
          <Show when={(props.reservedCount ?? 0) > 0}>
            <div class="flex min-w-0 flex-col gap-0.5 px-2 pb-1" aria-hidden="true" data-projects-reserved="">
              <For each={Array.from({ length: props.reservedCount ?? 0 })}>
                {() => <div class="h-[2.125rem]" />}
              </For>
            </div>
          </Show>
        </Show>
      }
    >
      <div class="flex min-w-0 flex-col gap-0.5 px-2 pb-1 motion-safe:animate-fade-in" data-projects-dock="">
        <For each={props.projects}>
          {(item) => {
            const active = () => props.selectedId === item.id;
            const menuOpen = () => openMenuId() === item.id;
            const color = () => normalizeProjectColor(item.color);
            const iconImage = () => normalizeProjectIconImage(item.iconImage);

            return (
              <div
                data-workspace-project={item.id}
                data-active={active() ? "true" : undefined}
                class={cn(
                  "group relative flex min-h-[2.125rem] w-full min-w-0 items-center rounded-lg border border-transparent bg-transparent transition-colors hover:bg-neutral-100",
                  active() && "border-border bg-neutral-200 hover:bg-neutral-200",
                  menuOpen() && !active() && "bg-neutral-100",
                )}
              >
                <Pressable
                  data-workspace-project-select={item.id}
                  aria-label={item.name}
                  aria-current={active() ? "page" : undefined}
                  onClick={() => props.onSelect(item.id)}
                  class={cn(
                    "flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                    menuOpen() ? "pr-8" : "group-hover:pr-8 group-focus-within:pr-8",
                  )}
                >
                  <Show
                    when={iconImage()}
                    fallback={
                      <span
                        data-project-row-icon=""
                        data-project-icon-id={normalizeProjectIcon(item.icon)}
                        data-project-color-hex={color()}
                        aria-hidden="true"
                        class="inline-flex shrink-0 items-center justify-center"
                        style={{ color: color() }}
                      >
                        <ProjectGlyph icon={item.icon} size={17} />
                      </span>
                    }
                  >
                    {(src) => (
                      <img
                        src={src()}
                        alt=""
                        data-project-row-icon=""
                        data-project-icon-id="image"
                        class="size-[18px] shrink-0 rounded-[4px] object-cover"
                        draggable={false}
                      />
                    )}
                  </Show>
                  <span
                    class={cn(
                      "min-w-0 flex-1 truncate text-sm text-neutral-950",
                      active() && "font-medium",
                    )}
                  >
                    {item.name}
                  </span>
                </Pressable>

                <Popover
                  open={menuOpen()}
                  onOpenChange={(open) => setOpenMenuId(open ? item.id : null)}
                  placement="bottom-end"
                  gutter={4}
                >
                  <div
                    class="absolute top-1/2 right-1 -translate-y-1/2"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <PopoverTrigger
                      as={(trigger: object) => (
                        <Pressable
                          {...trigger}
                          data-project-menu-trigger={item.id}
                          aria-label={t("shell.sidebar.project_actions", { name: item.name })}
                          aria-haspopup="menu"
                          title={t("shell.sidebar.actions")}
                          class={cn(
                            "grid size-6 shrink-0 place-items-center rounded-sm text-neutral-500 opacity-0 outline-none transition-opacity hover:bg-neutral-200 hover:text-neutral-950 focus-visible:opacity-100 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary group-hover:opacity-100 group-focus-within:opacity-100 data-[expanded]:opacity-100",
                            menuOpen() && "bg-neutral-200 text-neutral-950 opacity-100",
                          )}
                        >
                          <Ellipsis size={15} aria-hidden="true" />
                        </Pressable>
                      )}
                    />
                  </div>
                  <PopoverContent
                    role="menu"
                    data-project-menu={item.id}
                    class="w-44 p-1"
                  >
                    <Pressable
                      role="menuitem"
                      data-project-menu-settings={item.id}
                      class={cn(ITEM_DE_MENU, "flex items-center gap-2")}
                      onClick={() => {
                        setOpenMenuId(null);
                        props.onConfigure?.(item.id);
                      }}
                    >
                      <Settings size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
                      <span>{t("shell.sidebar.projects_settings")}</span>
                    </Pressable>
                    <Pressable
                      role="menuitem"
                      data-project-menu-archive={item.id}
                      class={cn(ITEM_DE_MENU, "flex items-center gap-2")}
                      onClick={() => {
                        setOpenMenuId(null);
                        void props.onArchive?.(item.id);
                      }}
                    >
                      <Archive size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
                      <span>{t("shell.sidebar.projects_archive")}</span>
                    </Pressable>
                  </PopoverContent>
                </Popover>
              </div>
            );
          }}
        </For>
      </div>
    </Show>
  );
}
