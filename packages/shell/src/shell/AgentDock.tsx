import Bot from "lucide-solid/icons/bot";
import ChevronDown from "lucide-solid/icons/chevron-down";
import ChevronUp from "lucide-solid/icons/chevron-up";
import Plus from "lucide-solid/icons/plus";
import SquarePen from "lucide-solid/icons/square-pen";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { AgentAvatar } from "../../../features/projects/src/screens/AgentAvatar";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../../../ui/src/ContextMenu";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { Pressable } from "../../../ui/src/Pressable";
import { RETARDO_TOOLTIP, TooltipContent, TooltipRoot, TooltipTrigger } from "../../../ui/src/Tooltip";
import { agentFolder, type DockAgent, orderDockAgents } from "./dockLayout";

export type { DockAgent } from "./dockLayout";

/** Mismas palabras que la fila del agente en `AgentRows`. */
export function dockStatusText(agent: DockAgent): string {
  if (!agent.status || agent.status === "asleep") return t("projects.sessions.agent_asleep");
  if (agent.status === "working") {
    return agent.liveTasks > 0
      ? t("projects.sessions.agent_working", { count: agent.liveTasks })
      : t("projects.sessions.agent_working_alone");
  }
  return agent.minutesSinceLastTurn != null
    ? t("projects.sessions.agent_awake_since", { minutes: agent.minutesSinceLastTurn })
    : t("projects.sessions.agent_awake");
}

const CHEVRON = "grid size-6 place-items-center rounded-md border-0 bg-transparent text-neutral-500 hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-2 focus-visible:outline-primary";
const ADD_CIRCLE = "grid size-[26px] shrink-0 place-items-center rounded-full border-0 bg-neutral-200 p-0 text-neutral-700 hover:bg-neutral-300 hover:text-neutral-950 focus-visible:outline-2 focus-visible:outline-primary";
type DockFolder = { id: string; name: string };

export type AgentDockProps = {
  agents: DockAgent[];
  selected: string | null;
  foldersOf: (name: string) => DockFolder[];
  currentFolder: string | null;
  currentFolderName?: string | null;
  onTalk: (project: string, name: string) => void;
  onShowTasks: (name: string) => void;
  onProfile: (project: string, name: string) => void;
  onSeeAll: () => void;
  onNewAgent?: () => void;
  loading?: boolean;
};

/**
 * The bots resolved for the current folder (`resolveAgentsInContext` in `sidebar-dock.ts`), ordered and
 * without the ones hidden in their profile. The visible name is the one of their profile where they win.
 */
function useOrderedBots(props: Pick<AgentDockProps, "agents">) {
  const byName = createMemo(() => new Map(props.agents.map((a) => [a.name, a] as const)));
  const label = (name: string) => {
    const agent = byName().get(name);
    return agent?.displayName?.trim() || name;
  };
  const bots = createMemo(() => orderDockAgents(props.agents, (a) => label(a.name), (a) => a.hidden === true));
  return { label, bots };
}

export default function AgentDock(props: AgentDockProps) {
  const [expanded, setExpanded] = createSignal(false);
  const [menu, setMenu] = createSignal<string | null>(null);
  const { label, bots } = useOrderedBots(props);
  const faces = createMemo(() => {
    const shown = bots().slice(0, 5);
    const selected = bots().find((a) => a.name === props.selected);
    if (selected && !shown.includes(selected)) shown[4] = selected;
    return shown;
  });

  const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setExpanded(false); };
  window.addEventListener("keydown", escape);
  onCleanup(() => window.removeEventListener("keydown", escape));

  const destination = (name: string) => agentFolder(props.foldersOf(name).map((f) => f.id), props.currentFolder) ?? "";
  const talk = (name: string) => { setExpanded(false); props.onTalk(destination(name), name); };
  const face = (agent: DockAgent, size: number) => (
    <AgentAvatar name={agent.name} status={agent.status ?? "asleep"} icon={agent.icon} size={size} />
  );

  const BotRow = (rowProps: { agent: DockAgent }) => (
    <Pressable
      data-dock-list-agent={rowProps.agent.name}
      data-dock-origin={rowProps.agent.origin ?? undefined}
      data-dock-package={rowProps.agent.package ?? undefined}
      aria-label={`${label(rowProps.agent.name)} · ${dockStatusText(rowProps.agent)}`}
      class="flex w-full items-center gap-2.5 rounded-md border-0 bg-transparent px-2 py-1.5 text-left hover:bg-neutral-200"
      onClick={() => talk(rowProps.agent.name)}
    >
      {face(rowProps.agent, 24)}
      <span class="grid min-w-0 flex-1">
        <span class="truncate text-ui text-neutral-950">{label(rowProps.agent.name)}</span>
        <span class="truncate text-2xs text-neutral-500">{dockStatusText(rowProps.agent)}</span>
      </span>
      <SquarePen size={13} class="shrink-0 text-neutral-500" aria-hidden="true" />
    </Pressable>
  );

  const group = (title: string, origin: NonNullable<DockAgent["origin"]>) => {
    const rows = () => bots().filter((a) => (a.origin ?? "workspace") === origin);
    return (
      <Show when={rows().length}>
        <div class="py-1">
          <div class="px-2 py-0.5 text-2xs font-medium text-neutral-500">{title}</div>
          <For each={rows()}>{(agent) => <BotRow agent={agent} />}</For>
        </div>
      </Show>
    );
  };

  return (
    <section
      role="group"
      aria-label={t("shell.agent_dock.title")}
      data-sidebar-bots=""
      data-dock-expanded={expanded() ? "" : undefined}
      class="shrink-0 px-2 pt-1.5 pb-1"
    >
      <div class="flex h-6 items-center gap-1" data-dock-header="">
        <span class="text-caption font-medium text-neutral-500">{t("shell.agent_dock.team")}</span>
        <Show when={bots().length > 5}>
          <span class="text-caption text-neutral-500 tabular-nums">+{bots().length - 5}</span>
        </Show>
        <Pressable
          class={cn(CHEVRON, "ml-auto")}
          aria-label={t(expanded() ? "shell.agent_dock.collapse" : "shell.agent_dock.expand")}
          aria-expanded={expanded()}
          onClick={() => setExpanded((v) => !v)}
        >
          <Show when={expanded()} fallback={<ChevronDown size={14} aria-hidden="true" />}>
            <ChevronUp size={14} aria-hidden="true" />
          </Show>
        </Pressable>
      </div>

      <div class="flex h-[38px] items-center gap-1">
        <div class="min-w-0 flex-1">
          <Show
            when={bots().length}
            fallback={
              <Show
                when={props.loading}
                fallback={<span class="text-caption text-neutral-500">{t("shell.agent_dock.empty")}</span>}
              >
                <div class="flex items-center gap-2" aria-busy="true" data-dock-loading="">
                  <For each={[0, 1, 2, 3, 4]}>
                    {() => <span class="size-[26px] rounded-full bg-neutral-200 motion-safe:animate-pulse" />}
                  </For>
                </div>
              </Show>
            }
          >
            <ContextMenu>
              <ContextMenuTrigger
                class="flex items-center gap-1"
                onContextMenu={(event: MouseEvent) => {
                  const name = (event.target as HTMLElement).closest<HTMLElement>("[data-dock-agent]")?.dataset.dockAgent;
                  if (!name) event.preventDefault();
                  setMenu(name ?? null);
                }}
              >
                <For each={faces()}>
                  {(agent) => (
                    <Pressable
                      data-dock-agent={agent.name}
                      data-dock-origin={agent.origin ?? undefined}
                      data-dock-package={agent.package ?? undefined}
                      aria-label={`${label(agent.name)} · ${dockStatusText(agent)}`}
                      class="grid size-8 shrink-0 place-items-center rounded-md border-0 bg-transparent p-0.5 hover:bg-neutral-200"
                      onClick={() => talk(agent.name)}
                    >
                      {face(agent, 26)}
                    </Pressable>
                  )}
                </For>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <Show when={menu()}>
                  {(name) => (
                    <>
                      <ContextMenuItem onSelect={() => props.onShowTasks(name())}>
                        {t("shell.agent_dock.see_tasks")}
                      </ContextMenuItem>
                      <ContextMenuItem onSelect={() => props.onProfile(destination(name()), name())}>
                        {t("projects.agents.profile_open")}
                      </ContextMenuItem>
                    </>
                  )}
                </Show>
              </ContextMenuContent>
            </ContextMenu>
          </Show>
        </div>
        <Pressable
          class={ADD_CIRCLE}
          data-new-danil-bot=""
          aria-label={t("projects.agents.new_open")}
          title={t("projects.agents.new_open")}
          onClick={() => props.onNewAgent?.()}
        >
          <Plus size={15} aria-hidden="true" />
        </Pressable>
      </div>

      <Show when={expanded()}>
        <div
          data-dock-panel=""
          class="mt-1 max-h-[220px] overflow-x-hidden overflow-y-auto border-t border-border pt-1"
        >
          {group(t("shell.agent_dock.workspace"), "workspace")}
          <Show when={props.currentFolder}>
            {group(t("shell.agent_dock.project"), "project")}
            {group(t("shell.agent_dock.repository"), "repo")}
          </Show>
          <div class="mt-1 flex items-center gap-1 border-t border-border pt-1">
            <Pressable
              class="flex flex-1 items-center gap-1.5 rounded-sm px-2 py-1 text-left text-caption text-neutral-700 hover:bg-neutral-200 hover:text-neutral-950"
              onClick={() => { setExpanded(false); props.onNewAgent?.(); }}
            >
              <Plus size={13} class="shrink-0 text-neutral-500" aria-hidden="true" />
              <span class="truncate">{t("projects.agents.new_open")}</span>
            </Pressable>
            <Pressable
              class="rounded-sm px-2 py-1 text-caption text-neutral-500 hover:bg-neutral-200 hover:text-neutral-950"
              onClick={() => { setExpanded(false); props.onSeeAll(); }}
            >
              {t("shell.agent_dock.see_all")}
            </Pressable>
          </div>
        </div>
      </Show>
    </section>
  );
}

/** Collapsed 34x34px Bot icon trigger + 248px Kobalte Popover Portal flyout listing all Danil Bots. */
export function DanilBotsFlyout(props: AgentDockProps) {
  const [open, setOpen] = createSignal(false);
  const { label, bots } = useOrderedBots(props);
  const destination = (name: string) => agentFolder(props.foldersOf(name).map((f) => f.id), props.currentFolder) ?? "";

  return (
    <Popover open={open()} onOpenChange={setOpen} placement="right-start" gutter={8}>
      <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="right" gutter={8}>
        <TooltipTrigger
          as={PopoverTrigger}
          type="button"
          data-sidebar-bots-trigger=""
          aria-label={t("shell.agent_dock.team")}
          class="marca-seleccion grid size-[34px] shrink-0 place-items-center rounded-md text-neutral-500 outline-none hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary data-[expanded]:bg-neutral-200 data-[expanded]:text-neutral-950"
        >
          <Bot size={16} aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent class="whitespace-nowrap">{t("shell.agent_dock.team")}</TooltipContent>
      </TooltipRoot>
      <PopoverContent
        data-bots-flyout=""
        aria-label={t("shell.agent_dock.team")}
        class="flex max-h-[min(60vh,420px)] w-[248px] flex-col gap-1 overflow-hidden p-2"
      >
        <div class="flex items-center justify-between px-1.5 py-0.5">
          <span class="text-caption font-semibold text-neutral-950">{t("shell.agent_dock.team")}</span>
          <Show when={bots().length > 0}>
            <span class="text-2xs text-neutral-500 tabular-nums">{bots().length}</span>
          </Show>
        </div>
        <div class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          <Show
            when={bots().length > 0}
            fallback={
              <p class="m-0 px-1.5 py-2 text-caption text-neutral-500">
                {t("shell.agent_dock.empty")}
              </p>
            }
          >
            <div class="grid gap-0.5">
              <For each={bots()}>
                {(agent) => (
                  <Pressable
                    data-flyout-bot={agent.name}
                    class="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-surface-muted"
                    onClick={() => {
                      setOpen(false);
                      props.onTalk(destination(agent.name), agent.name);
                    }}
                  >
                    <AgentAvatar name={agent.name} status={agent.status ?? "asleep"} icon={agent.icon} size={24} />
                    <span class="grid min-w-0 flex-1">
                      <span class="truncate text-ui text-neutral-950">{label(agent.name)}</span>
                      <span class="truncate text-2xs text-neutral-500">{dockStatusText(agent)}</span>
                    </span>
                  </Pressable>
                )}
              </For>
            </div>
          </Show>
        </div>
        <div class="border-t border-border pt-1.5">
          <Pressable
            data-flyout-new-bot=""
            class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-ui text-neutral-700 hover:bg-surface-muted hover:text-neutral-950"
            onClick={() => {
              setOpen(false);
              props.onNewAgent?.();
            }}
          >
            <Plus size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
            <span class="truncate">{t("projects.agents.new_open")}</span>
          </Pressable>
        </div>
      </PopoverContent>
    </Popover>
  );
}
