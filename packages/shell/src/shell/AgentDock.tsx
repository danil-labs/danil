import ChevronRight from "lucide-solid/icons/chevron-right";
import Plus from "lucide-solid/icons/plus";
import { createMemo, createSignal, Show } from "solid-js";
import { describeAlsoIn, packageMarkKey } from "../../../features/settings/src/agent-packages.ts";
import { AgentAvatar } from "../../../features/projects/src/screens/AgentAvatar";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../../../ui/src/ContextMenu";
import { KeyedList } from "../../../ui/src/KeyedList";
import { SidebarCard } from "../../../ui/src/SidebarCard";
import { SignalDot } from "../../../ui/src/SignalDot";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";
import { Pressable } from "../../../ui/src/Pressable";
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
  selectedInboxAgentId?: string | null;
  foldersOf: (name: string) => DockFolder[];
  currentFolder: string | null;
  currentFolderName?: string | null;
  onTalk: (project: string, name: string) => void;
  onOpenInboxAgent?: (agentId: string, name: string) => void;
  onShowTasks: (name: string) => void;
  onProfile: (project: string, name: string) => void;
  onSeeAll: () => void;
  onNewAgent?: () => void;
  loading?: boolean;
  /** When `RailSection` already renders the collapsible header and `+` button. */
  embedded?: boolean;
  searchOpen?: boolean;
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
  const [query, setQuery] = createSignal("");
  const { label, bots } = useOrderedBots(props);
  const filteredBots = createMemo(() => {
    const list = bots();
    const q = props.searchOpen ? query().trim().toLowerCase() : "";
    if (!q) return list;
    return list.filter((agent) =>
      `${label(agent.name)} ${agent.name} ${agent.description ?? ""}`.toLowerCase().includes(q),
    );
  });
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
  const agentTitle = (agent: DockAgent) =>
    agent.inboxAgentId
      ? [label(agent.name), t("shell.agent_dock.inbox_badge"), agent.description?.trim()].filter(Boolean).join(" · ")
      : [label(agent.name), packageMark(agent.package), dockStatusText(agent), alsoDefined(agent)].filter(Boolean).join(" · ");
  const destination = (name: string) => agentFolder(props.foldersOf(name).map((folder) => folder.id), props.currentFolder) ?? "";

  return (
    <div
      role={props.embedded ? undefined : "group"}
      aria-label={props.embedded ? undefined : t("shell.agent_dock.title")}
      class={cn("flex min-w-0 shrink-0 flex-col gap-1.5", props.embedded ? "px-2 pb-1" : "px-2 pt-1.5 pb-1")}
      data-sidebar-bots={props.embedded ? undefined : ""}
      data-agent-dock=""
    >
      <Show when={!props.embedded}>
        <div class="flex h-6 items-center gap-1" data-dock-header="">
          <span class="text-caption font-medium text-neutral-500">{t("shell.agent_dock.team")}</span>
          <Pressable class={cn(ICON_BUTTON, "ml-auto border-0")} data-new-danil-bot="" aria-label={t("projects.agents.new_open")} title={t("projects.agents.new_open")} disabled={!props.onNewAgent} onClick={() => props.onNewAgent?.()}><Plus size={16} aria-hidden="true" /></Pressable>
        </div>
      </Show>
      <Show when={props.searchOpen}>
        <input
          type="search"
          value={query()}
          placeholder={t("chat.search.placeholder")}
          aria-label={t("chat.search.placeholder")}
          data-agent-dock-search=""
          class="h-7 w-full min-w-0 rounded-md border border-border bg-surface px-2 text-caption text-neutral-950 placeholder:text-neutral-500 focus-visible:border-primary focus-visible:outline-none"
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
      </Show>
      <Show
        when={bots().length > 0 || props.loading}
        fallback={<p class="m-0 px-2.5 py-1 text-caption text-neutral-500">{t("shell.agent_dock.empty")}</p>}
      >
        <Show
          when={!props.loading && bots().length > 0}
          fallback={
            <div class="flex min-w-0 flex-col gap-1.5" data-dock-loading="" aria-busy="true">
              <div class="h-12 w-full rounded-lg border border-border/50 bg-transparent motion-safe:animate-pulse" />
            </div>
          }
        >
          <ContextMenu>
            <ContextMenuTrigger
              class="min-w-0"
              onContextMenu={(event: MouseEvent) => {
                const card = (event.target as HTMLElement).closest<HTMLElement>("[data-dock-agent]");
                const name = card?.dataset.inboxAgent ? undefined : card?.dataset.dockAgent;
                if (!name) event.preventDefault();
                setMenu(name ?? null);
              }}
            >
              <div
                class="scroll-visible flex max-h-64 min-w-0 flex-col gap-1.5 overflow-x-hidden overflow-y-auto overscroll-contain"
                data-dock-list=""
              >
                <KeyedList each={filteredBots()} by={(agent) => agent.name}>
                  {(agent) => (
                    <SidebarCard
                      data-sidebar-card="agent"
                      data-dock-agent={agent().name}
                      data-dock-origin={agent().origin ?? undefined}
                      data-dock-package={agent().package ?? undefined}
                      data-inbox-agent={agent().inboxAgentId ?? undefined}
                      active={
                        agent().inboxAgentId
                          ? props.selectedInboxAgentId === agent().inboxAgentId
                          : props.selected === agent().name
                      }
                      ariaLabel={agentTitle(agent())}
                      onClick={() => {
                        const inboxId = agent().inboxAgentId;
                        if (inboxId) {
                          props.onOpenInboxAgent?.(inboxId, label(agent().name));
                          return;
                        }
                        props.onTalk(destination(agent().name), agent().name);
                      }}
                      leading={
                        <span class="relative grid size-8 shrink-0 place-items-center rounded-lg border border-border/60 bg-surface-raised">
                          <AgentAvatar
                            name={agent().inboxAgentId ? label(agent().name) : agent().name}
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
                      subtitle={
                        agent().inboxAgentId ? (
                          <span class="flex min-w-0 items-center gap-1.5">
                            <span
                              data-inbox-agent-badge=""
                              class="inline-flex shrink-0 items-center rounded bg-primary/12 px-1.5 py-0.5 text-[10px] leading-none font-medium text-primary"
                            >
                              {t("shell.agent_dock.inbox_badge")}
                            </span>
                            <Show when={agent().description?.trim()}>
                              <span class="truncate">{agent().description?.trim()}</span>
                            </Show>
                          </span>
                        ) : (
                          subtitleOf(agent())
                        )
                      }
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
    </div>
  );
}
