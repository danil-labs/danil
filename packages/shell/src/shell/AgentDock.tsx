import Bot from "lucide-solid/icons/bot";
import ChevronRight from "lucide-solid/icons/chevron-right";
import Plus from "lucide-solid/icons/plus";
import { createMemo, createSignal, For, Show } from "solid-js";
import { describeAlsoIn, packageMarkKey } from "../../../features/settings/src/agent-packages.ts";
import { AgentAvatar } from "../../../features/projects/src/screens/AgentAvatar";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../../../ui/src/ContextMenu";
import { KeyedList } from "../../../ui/src/KeyedList";
import { SidebarCard } from "../../../ui/src/SidebarCard";
import { SignalDot } from "../../../ui/src/SignalDot";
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

const ICON_BUTTON = "relative grid size-4 shrink-0 place-items-center rounded-md bg-transparent p-0 text-neutral-500 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-30 disabled:hover:bg-transparent";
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
  const [menu, setMenu] = createSignal<string | null>(null);
  const { label, bots } = useOrderedBots(props);
  /** La marca de su paquete («Danil Business»), solo para un paquete conocido. */
  const packageMark = (pkg: string | null | undefined) => {
    const key = packageMarkKey(pkg);
    return key ? t(`settings.${key}`) : null;
  };
  const originLabel = (origin: NonNullable<DockAgent["origin"]>) => t(`settings.agents.origin.${origin}`);
  /** «También definido en Workspace (Danil Business), tapado por Repo»: los niveles que este agente tapa. */
  const alsoDefined = (agent: DockAgent) => describeAlsoIn({ origin: agent.origin ?? null, alsoIn: agent.alsoIn ?? [] }, {
    origin: originLabel,
    mark: packageMark,
    line: (levels, winner) => t("settings.agents.also_defined", { levels, winner }),
  });
  /** Un agente que solo está en la cuenta: lo mismo que dice Configuración. */
  const subtitleOf = (agent: DockAgent) =>
    agent.pendingSync ? t("settings.agent_packages.pending_sync") : agent.description?.trim() || packageMark(agent.package) || dockStatusText(agent);
  const agentTitle = (agent: DockAgent) => [label(agent.name), packageMark(agent.package), dockStatusText(agent), alsoDefined(agent)].filter(Boolean).join(" · ");
  const destination = (name: string) => agentFolder(props.foldersOf(name).map((folder) => folder.id), props.currentFolder) ?? "";

  return (
    <section role="group" aria-label={t("shell.agent_dock.title")} class="flex min-w-0 shrink-0 flex-col gap-1.5 px-2 pt-1.5 pb-1" data-sidebar-bots="" data-agent-dock="">
      <div class="flex h-6 items-center gap-1" data-dock-header="">
        <span class="text-caption font-medium text-neutral-500">{t("shell.agent_dock.team")}</span>
        <Pressable class={cn(ICON_BUTTON, "ml-auto border-0")} data-new-danil-bot="" aria-label={t("projects.agents.new_open")} title={t("projects.agents.new_open")} disabled={!props.onNewAgent} onClick={() => props.onNewAgent?.()}><Plus size={14} aria-hidden="true" /></Pressable>
      </div>
      <Show
        when={bots().length > 0 || props.loading}
        fallback={<p class="m-0 px-2 py-1 text-caption text-neutral-500">{t("shell.agent_dock.empty")}</p>}
      >
        <Show
          when={!props.loading && bots().length > 0}
          fallback={
            <div class="flex min-w-0 flex-col gap-1.5" data-dock-loading="" aria-busy="true">
              <For each={[0, 1, 2]}>
                {() => (
                  <div class="flex items-center gap-2.5 rounded-lg border border-border/60 bg-surface-muted/60 px-2.5 py-2 motion-safe:animate-pulse">
                    <span class="size-8 shrink-0 rounded-lg bg-neutral-200/70" />
                    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
                      <span class="h-3 w-24 rounded bg-neutral-200/70" />
                      <span class="h-2.5 w-36 rounded bg-neutral-200/50" />
                    </div>
                  </div>
                )}
              </For>
            </div>
          }
        >
          <ContextMenu>
            <ContextMenuTrigger
              class="min-w-0"
              onContextMenu={(event: MouseEvent) => {
                const name = (event.target as HTMLElement).closest<HTMLElement>("[data-dock-agent]")?.dataset.dockAgent;
                if (!name) event.preventDefault();
                setMenu(name ?? null);
              }}
            >
              <div class="flex min-w-0 flex-col gap-1.5" data-dock-list="">
                <KeyedList each={bots()} by={(agent) => agent.name}>
                  {(agent) => (
                    <SidebarCard
                      data-sidebar-card="agent"
                      data-dock-agent={agent().name}
                      data-dock-origin={agent().origin ?? undefined}
                      data-dock-package={agent().package ?? undefined}
                      active={props.selected === agent().name}
                      ariaLabel={agentTitle(agent())}
                      titleAttr={agentTitle(agent())}
                      onClick={() => props.onTalk(destination(agent().name), agent().name)}
                      leading={
                        <span class="relative grid size-8 shrink-0 place-items-center rounded-lg border border-border/60 bg-surface-raised">
                          <AgentAvatar
                            name={agent().name}
                            status={agent().status ?? "asleep"}
                            icon={agent().icon}
                            size={24}
                          />
                          <Show when={agent().status === "working"}>
                            <SignalDot tone="working" class="absolute -right-0.5 -bottom-0.5 ring-2 ring-surface" />
                          </Show>
                        </span>
                      }
                      title={<span class="block truncate">{label(agent().name)}</span>}
                      subtitle={subtitleOf(agent())}
                      trailing={<ChevronRight size={14} aria-hidden="true" class="text-neutral-500 transition-transform group-hover/sidebar-card:translate-x-0.5" />}
                    />
                  )}
                </KeyedList>
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <Show when={menu()}>
                {(name) => (
                  <>
                    <ContextMenuItem onSelect={() => props.onShowTasks(name())}>{t("shell.agent_dock.see_tasks")}</ContextMenuItem>
                    <ContextMenuItem onSelect={() => props.onProfile(destination(name()), name())}>{t("projects.agents.profile_open")}</ContextMenuItem>
                    <ContextMenuItem onSelect={props.onSeeAll}>{t("shell.agent_dock.see_all")}</ContextMenuItem>
                  </>
                )}
              </Show>
            </ContextMenuContent>
          </ContextMenu>
        </Show>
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
