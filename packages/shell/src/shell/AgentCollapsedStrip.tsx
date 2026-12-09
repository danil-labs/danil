import { createEffect, createMemo, For, Show } from "solid-js";
import { AgentAvatar } from "../../../features/projects/src/screens/AgentAvatar";
import { readBootAgentsCount, writeBootAgentsCount } from "../../../session/src/rail-boot-hints";
import { t } from "../../../ui/src/lib/i18n";
import { KeyedList } from "../../../ui/src/KeyedList";
import { Pressable } from "../../../ui/src/Pressable";
import { SignalDot } from "../../../ui/src/SignalDot";
import { RETARDO_TOOLTIP, TooltipContent, TooltipRoot, TooltipTrigger } from "../../../ui/src/Tooltip";
import { agentFolder, type DockAgent } from "./dockLayout";

type DockFolder = { id: string; name: string };

function statusLabel(agent: DockAgent): string {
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

/**
 * Compact overlapping avatar cluster rendered on the right side of the collapsed
 * Danil Agents header next to `+`.
 */
export function AgentCollapsedStrip(props: {
  agents: DockAgent[];
  foldersOf: (name: string) => DockFolder[];
  currentFolder: string | null;
  workspaceId?: string | null;
  loading?: boolean;
  onTalk: (project: string, name: string) => void;
  onOpenInboxAgent?: (agentId: string, name: string) => void;
}) {
  const visible = createMemo(() =>
    props.agents.filter((agent) => !agent.hidden).slice(0, 4),
  );
  createEffect(() => {
    if (!props.loading && props.workspaceId) {
      writeBootAgentsCount(props.workspaceId, visible().length);
    }
  });
  const reserved = () => readBootAgentsCount(props.workspaceId);
  const label = (agent: DockAgent) => agent.displayName || agent.name;
  const destination = (name: string) => agentFolder(props.foldersOf(name).map((folder) => folder.id), props.currentFolder) ?? "";
  return (
    <Show
      when={!props.loading}
      fallback={
        <Show when={reserved() > 0}>
          <div class="flex shrink-0 items-center" aria-hidden="true" data-agent-collapsed-skeleton="">
            <For each={Array.from({ length: reserved() })}>
              {() => (
                <span class="-ml-1.5 size-6 shrink-0 rounded-full border border-surface bg-neutral-200/70 first:ml-0 motion-safe:animate-skeleton" />
              )}
            </For>
          </div>
        </Show>
      }
    >
      <Show when={visible().length > 0}>
        <div class="flex shrink-0 items-center motion-safe:animate-fade-in" data-agent-collapsed-strip="">
          <KeyedList each={visible()} by={(agent) => agent.name}>
            {(agent) => (
              <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="top" gutter={6}>
                <TooltipTrigger
                  as={Pressable}
                  data-dock-agent-pill={agent().name}
                  aria-label={
                    agent().inboxAgentId
                      ? `${label(agent())} · ${t("shell.agent_dock.inbox_badge")}`
                      : `${label(agent())} · ${statusLabel(agent())}`
                  }
                  class="relative -ml-1.5 grid size-6 shrink-0 place-items-center rounded-full border border-surface bg-surface-muted transition-transform first:ml-0 hover:z-10 hover:scale-105 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-primary"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (agent().inboxAgentId) {
                      props.onOpenInboxAgent?.(agent().inboxAgentId!, label(agent()));
                      return;
                    }
                    props.onTalk(destination(agent().name), agent().name);
                  }}
                >
                  <AgentAvatar
                    name={agent().inboxAgentId ? label(agent()) : agent().name}
                    status={agent().status ?? "asleep"}
                    icon={agent().icon}
                    size={18}
                  />
                  <Show when={agent().status === "working"}>
                    <SignalDot tone="working" class="absolute -right-0.5 -bottom-0.5 ring-1 ring-surface" />
                  </Show>
                </TooltipTrigger>
                <TooltipContent>
                  {agent().inboxAgentId ? `${label(agent())} · ${t("shell.agent_dock.inbox_badge")}` : label(agent())}
                </TooltipContent>
              </TooltipRoot>
            )}
          </KeyedList>
        </div>
      </Show>
    </Show>
  );
}
