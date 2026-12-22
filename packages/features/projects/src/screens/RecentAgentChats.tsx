import { createMemo, Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import Sessions, { type SessionRow, type SessionsProps } from "./Sessions";

export type RecentAgentChatList = Omit<SessionsProps, "sessions" | "relatedSessions" | "onPick" | "card" | "flat" | "groupByAuthor">;

export default function RecentAgentChats(props: {
  project: string;
  agent: string;
  sessions: SessionRow[];
  list: RecentAgentChatList;
  onPick: (id: string) => void;
}) {
  const recent = createMemo(() => props.sessions
    .filter(row => row.agent === props.agent && !row.chat_de_agente && !row.subagent
      && !row.archived && row.stage !== "done")
    .sort((a, b) => b.updated_at - a.updated_at)
    .slice(0, 5));

  return <Show when={recent().length > 0}>
    <section data-recent-agent-chats class="mt-5 w-full min-w-0">
      <div class="mb-1 flex h-7 items-center gap-2">
        <h2 class="m-0 text-xs font-semibold text-neutral-700">{t("projects.agent_tasks.recent")}</h2>
        <span class="font-mono text-caption text-neutral-500">{recent().length}</span>
      </div>
      <Sessions
        {...props.list}
        sessions={recent()}
        relatedSessions={props.sessions}
        card
        flat
        groupByAuthor={false}
        onPick={props.onPick}
      />
    </section>
  </Show>;
}
