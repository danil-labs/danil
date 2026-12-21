import { For, Show, type JSX } from "solid-js";
import Maximize2 from "lucide-solid/icons/maximize-2";
import MessageSquare from "lucide-solid/icons/message-square";
import Minimize2 from "lucide-solid/icons/minimize-2";
import Plus from "lucide-solid/icons/plus";
import X from "lucide-solid/icons/x";
import { Button } from "../../../../ui/src/Button";
import { Pressable } from "../../../../ui/src/Pressable";
import { t } from "../../../../ui/src/lib/i18n";
import { activeToolOf, type TaskFiles, type TaskTool } from "../../../../ui/src/lib/taskFiles";
import { cn } from "../../../../ui/src/lib/utils";
import { LOCATION_BAR } from "../../../../host/src/window";
import { TaskToolLauncher } from "./TaskToolLauncher";
import { TOOL_ICON, toolName } from "./task-tool-meta";

/**
 * The tabbed right-hand panel of a task: one tab per open tool (Subtasks, Changes, Files, Terminal,
 * Browser), «+» for a new tab that starts as the launcher, and «×» on each tab. The state is
 * `taskTools.ts` (through `TaskFiles`); the shell hands in what each tool shows.
 */
export default function TaskToolPanel(props: {
  files: TaskFiles;
  panelKey: string;
  project: string;
  /** Empty in a draft: no task yet, so nothing changed and no subtasks. */
  session: string;
  visible: boolean;
  /** Narrow windows show the panel instead of the chat; its button goes back to the chat. */
  narrow: boolean;
  /** Subtasks working now (the number on the Subtasks button). */
  working: number;
  /** Links the chat of this task mentioned. */
  links: () => string[];
  /** Files and Changes: the same card, on its Files or Changes side. */
  filesCard: JSX.Element;
  subtasks: JSX.Element;
  terminal?: () => JSX.Element;
  browser?: () => JSX.Element;
}) {
  const panel = () => props.files.panel(props.panelKey);
  const active = () => activeToolOf(panel());
  const has = (tool: TaskTool) => panel().tools.some((tab) => tab.tool === tool);
  const tool = "size-6 shrink-0 p-0 text-neutral-500";
  return (
    <div data-task-tool-panel="" class="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* The card's own top bar: as tall as the chat card's, so both bars line up across the gap. */}
      <div data-task-tool-tabs="" class={cn("flex shrink-0 items-center gap-1 border-b border-border px-2 pt-1", LOCATION_BAR)}>
        <div role="tablist" aria-label={t("code.tools.label")}
          class="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <For each={panel().tools}>{(tab) => {
            const on = () => panel().tool === tab.id;
            const name = () => (tab.tool === "launcher" ? t("code.tools.new_tab") : toolName(tab.tool));
            const Icon = () => (tab.tool === "launcher" ? null : TOOL_ICON[tab.tool]({ size: 13, class: "shrink-0" }));
            return (
              <div role="tab" aria-selected={on()} data-tool-tab={tab.tool}
                class={cn(
                  "group flex h-7 shrink-0 cursor-default items-center gap-1.5 rounded-md border pr-1 pl-2 text-xs select-none",
                  on() ? "border-border bg-surface-muted font-semibold text-neutral-950"
                    : "border-transparent font-medium text-neutral-500 hover:bg-neutral-950/5 hover:text-neutral-950",
                )}
                onClick={() => props.files.activateTool(props.panelKey, tab.id)}
                onAuxClick={() => props.files.closeTool(props.panelKey, tab.id)}>
                <Icon />
                <span class="max-w-[140px] truncate">{name()}</span>
                <Pressable aria-label={t("code.tools.close_tab")} title={t("code.tools.close_tab")}
                  class={cn("grid size-4 shrink-0 place-items-center rounded-sm text-neutral-500 hover:bg-neutral-950/10 hover:text-neutral-950",
                    !on() && "opacity-60 group-hover:opacity-100")}
                  onClick={(event) => { event.stopPropagation(); props.files.closeTool(props.panelKey, tab.id); }}>
                  <X size={11} />
                </Pressable>
              </div>
            );
          }}</For>
        </div>
        <Button variant="ghost" size="iconCompact" class={tool} title={t("code.tools.new_tab")} aria-label={t("code.tools.new_tab")}
          onClick={() => props.files.addTab(props.panelKey)}><Plus size={14} /></Button>
        <span class="flex-1" />
        <Show when={!props.narrow}>
          <Button variant="ghost" size="iconCompact" class={tool}
            title={panel().expanded ? t("code.panel.collapse") : t("code.panel.expand")}
            aria-label={panel().expanded ? t("code.panel.collapse") : t("code.panel.expand")}
            onClick={() => props.files.setExpanded(props.panelKey, !panel().expanded)}>
            <Show when={panel().expanded} fallback={<Maximize2 size={14} />}><Minimize2 size={14} /></Show>
          </Button>
        </Show>
        <Button variant="ghost" size="iconCompact" class={tool}
          title={props.narrow ? t("code.panel.collapse") : t("code.tools.close")}
          aria-label={props.narrow ? t("code.panel.collapse") : t("code.tools.close")}
          onClick={() => props.files.setOpen(props.panelKey, false)}>
          <Show when={props.narrow} fallback={<X size={14} />}><MessageSquare size={14} /></Show>
        </Button>
      </div>
      <div class="relative min-h-0 flex-1">
        <div class="absolute inset-0 flex min-h-0" classList={{ hidden: active() !== "files" && active() !== "changes" }}>
          {props.filesCard}
        </div>
        <Show when={has("subtasks")}>
          <div class="absolute inset-0 flex min-h-0 flex-col" classList={{ hidden: active() !== "subtasks" }}>
            {props.subtasks}
          </div>
        </Show>
        <Show when={has("terminal") && props.terminal}>
          {(render) => (
            <div class="absolute inset-0 flex min-h-0 flex-col" classList={{ hidden: active() !== "terminal" }}>
              {render()()}
            </div>
          )}
        </Show>
        <Show when={has("browser") && props.browser}>
          {(render) => (
            <div class="absolute inset-0 flex min-h-0 flex-col" classList={{ hidden: active() !== "browser" }}>
              {render()()}
            </div>
          )}
        </Show>
        <Show when={active() === "launcher"}>
          <div class="absolute inset-0 overflow-y-auto">
            <TaskToolLauncher
              files={props.files}
              panelKey={props.panelKey}
              project={props.project}
              session={props.session}
              visible={props.visible}
              working={props.working}
              links={props.links}
            />
          </div>
        </Show>
      </div>
    </div>
  );
}
