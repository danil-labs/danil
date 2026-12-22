import { type Accessor, createEffect, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js";
import Maximize2 from "lucide-solid/icons/maximize-2";
import Minimize2 from "lucide-solid/icons/minimize-2";
import Plus from "lucide-solid/icons/plus";
import X from "lucide-solid/icons/x";
import { Button } from "../../../../ui/src/Button";
import { IconButton } from "../../../../ui/src/IconButton";
import { t } from "../../../../ui/src/lib/i18n";
import { activeToolOf, type TaskFiles, type TaskTool } from "../../../../ui/src/lib/taskFiles";
import { cn } from "../../../../ui/src/lib/utils";
import { TaskPanelMenu } from "./TaskPanelMenu";
import { TaskToolLauncher } from "./TaskToolLauncher";
import { TOOL_ICON, toolName } from "./task-tool-meta";

/**
 * The tabbed right-hand panel of a task: one tab per open tool (Subtasks, Changes, Files, Terminal,
 * Browser), «+» for a new tab that starts as the launcher, and «×» on each tab. The state is
 * `taskTools.ts` (through `TaskFiles`); the shell hands in what each tool shows.
 */
export default function TaskToolDock(props: {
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
  /** Files and Changes: the same card, on its Files or Changes side. It puts what it can save in the tab row. */
  filesCard: (actionsMount: Accessor<HTMLElement | undefined>) => JSX.Element;
  /** Writes the conversation as a file of the task and opens it; nothing to export in a draft. */
  onExportChat: () => Promise<void>;
  subtasks: JSX.Element;
  terminal?: () => JSX.Element;
  browser?: () => JSX.Element;
}) {
  const panel = () => props.files.panel(props.panelKey);
  const active = () => activeToolOf(panel());
  const filesInFront = () => active() === "files" || active() === "changes";
  const [actionsMount, setActionsMount] = createSignal<HTMLElement>();
  // In a narrow panel the row scrolls: the tab in front is never left cut off, also when the row gets narrower.
  let row: HTMLDivElement | undefined;
  const reveal = () => row?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  createEffect(() => { void panel().tool; void active(); queueMicrotask(reveal); });
  onMount(() => {
    if (!row || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reveal);
    observer.observe(row);
    onCleanup(() => observer.disconnect());
  });
  const has = (tool: TaskTool) => panel().tools.some((tab) => tab.tool === tool);
  return (
    <div data-task-tool-panel="" class="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* The card's own top bar: centred on the chat card's bar, with the same air above and below the tabs. */}
      <div data-task-tool-tabs="" class="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
        <div ref={row} role="tablist" aria-label={t("code.tools.label")}
          class="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <For each={panel().tools}>{(tab) => {
            const on = () => panel().tool === tab.id;
            const name = () => (tab.tool === "launcher" ? t("code.tools.new_tab") : toolName(tab.tool));
            const Icon = () => (tab.tool === "launcher" ? null : TOOL_ICON[tab.tool]({ size: 14, class: "shrink-0" }));
            return (
              <div role="tab" aria-selected={on()} data-tool-tab={tab.tool}
                class={cn(
                  "group flex h-8 shrink-0 cursor-default items-center gap-2 rounded-md border pr-1.5 pl-3 text-ui select-none",
                  on() ? "border-border bg-surface-muted font-semibold text-neutral-950"
                    : "border-transparent font-medium text-neutral-500 hover:bg-neutral-950/5 hover:text-neutral-950",
                )}
                onClick={() => props.files.activateTool(props.panelKey, tab.id)}
                onAuxClick={() => props.files.closeTool(props.panelKey, tab.id)}>
                <Icon />
                <span class="max-w-[140px] truncate">{name()}</span>
                <Button type="button" variant="chrome" size="iconMini" muted aria-label={t("code.tools.close_tab")} title={t("code.tools.close_tab")}
                  class={cn(!on() && "opacity-60 group-hover:opacity-100")}
                  onClick={(event) => { event.stopPropagation(); props.files.closeTool(props.panelKey, tab.id); }}>
                  <X size={12} />
                </Button>
              </div>
            );
          }}</For>
        </div>
        <IconButton label={t("code.tools.new_tab")} onClick={() => props.files.addTab(props.panelKey)}><Plus size={14} /></IconButton>
        <span class="flex-1" />
        <div ref={setActionsMount} class="flex shrink-0 items-center" classList={{ hidden: !filesInFront() }} />
        <TaskPanelMenu files={props.files} panelKey={props.panelKey} project={props.project} session={props.session}
          filesInFront={filesInFront()} onExportChat={props.onExportChat} />
        <Show when={!props.narrow}>
          <IconButton label={panel().expanded ? t("code.panel.collapse") : t("code.panel.expand")}
            onClick={() => props.files.setExpanded(props.panelKey, !panel().expanded)}>
            <Show when={panel().expanded} fallback={<Maximize2 size={14} />}><Minimize2 size={14} /></Show>
          </IconButton>
        </Show>
        {/* Room for the panel button, which stays in the window's corner and closes the panel from here. */}
        <span aria-hidden="true" data-panel-button-room="" class="w-[38px] shrink-0" />
      </div>
      <div class="relative min-h-0 flex-1">
        <div class="absolute inset-0 flex min-h-0" classList={{ hidden: !filesInFront() }}>
          {props.filesCard(actionsMount)}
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
