import { TEXT, type MachineFailureTone, machineFailureView } from "@terminus/design";
import { agentFolder, dockStatusText } from "@terminus/tasks";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { FlatList, type FlatListProps, StyleSheet, Text, View } from "react-native";
import { cardOf, marksOf } from "../../../lib/cards";
import { createTask, runShell, suggestedDefaults, type Task, taskKey } from "../../../lib/engine";
import { failureKey } from "../../../lib/failureNotice";
import { folderByKey } from "../../../lib/folderIcon";
import { HostError } from "../../../lib/hosts";
import { hasKey, lang, t, w } from "../../../lib/i18n";
import { useMachines } from "../../../lib/machines";
import { effectiveGit } from "../../../lib/taskGit";
import { useTaskGit } from "../../../lib/useTaskGit";
import { shortWhen } from "../../../lib/when";
import { useWorkspaces } from "../../../lib/workspaces";
import { AgentAvatar } from "../../../ui/AgentAvatar";
import { ChatHeroStage } from "../../../ui/ChatHeroStage";
import { openPreview, openTask } from "../../../ui/components";
import { Composer, type Submission } from "../../../ui/Composer";
import { HeaderToolsDial } from "../../../ui/HeaderToolsDial";
import { KeyboardScreen } from "../../../ui/KeyboardScreen";
import { MobileDrawer } from "../../../ui/MobileDrawer";
import { MobileScreenHeader } from "../../../ui/MobileScreenHeader";
import { Sheet } from "../../../ui/Sheet";
import { TaskCard } from "../../../ui/TaskCard";
import { useTheme } from "../../../ui/theme";
import { agentAlsoDefined, agentDisplayName, agentLevelText } from "../../../lib/accountAgents";

/**
 * Agent chat entry screen reusing the exact same mobile shell as Nueva tarea:
 * - Transparent 2-button `MobileScreenHeader` (left `=` drawer, right `HeaderToolsDial`)
 * - Centered `ChatHeroStage` with the agent's avatar, display name, status, and tap-to-read detail sheet
 * - Prior conversations rendered with the unified web-faithful `TaskCard`
 * - Bottom `Composer` pill and slide-over `MobileDrawer`
 */
export default function AgentScreen() {
  const theme = useTheme();
  const { workspace, name } = useLocalSearchParams<{ workspace: string; name: string }>();
  const { attention, hosts, hostOf, preferred, rememberMachine } = useMachines();
  const { snapshot, hostsOfCurrent, current } = useWorkspaces();
  const agent = snapshot?.agents.find((a) => a.name === name);
  const displayName = agent ? agentDisplayName(agent) : name;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: MachineFailureTone } | null>(null);
  const marks = useMemo(
    () => marksOf(attention, current?.members, snapshot?.live ?? new Set()),
    [attention, current?.members, snapshot?.live],
  );
  const tasks = useMemo(
    () =>
      (snapshot?.tasks ?? [])
        .filter((task) => task.agent === name)
        .sort((a, b) => (b.last_turn_at ?? b.updated_at) - (a.last_turn_at ?? a.updated_at)),
    [snapshot?.tasks, name],
  );
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const onSeen = useRef<FlatListProps<Task>["onViewableItemsChanged"]>(({ viewableItems }) =>
    setSeen(new Set(viewableItems.map((v) => v.key))),
  ).current;
  const git = useTaskGit(hostOf, tasks.filter((task) => seen.has(taskKey(task))));

  const host = preferred(hostsOfCurrent.filter((h) => agent?.places.some((p) => p.host === h.id)));
  const places = agent?.places.filter((p) => p.host === host?.id).map((p) => p.folder) ?? [];
  const folder = agentFolder(places, null) ?? places[0] ?? null;
  const local = host ? (current?.members.get(host.id) ?? workspace) : workspace;
  const defaults = host ? suggestedDefaults(snapshot?.tasks ?? [], host.id, local, name) : { provider: null, model: null };
  const machineLabelOf = (id: string) => hosts.find((h) => h.id === id)?.label ?? id;

  async function message(s: Submission) {
    if (!host || folder === null) return false;
    setNote(null);
    try {
      const id = s.shell
        ? (
            await runShell(host, local, {
              folder,
              session: null,
              command: s.command,
              provider: s.provider,
              model: s.model,
              effort: s.effort,
              permissionMode: s.permissionMode,
              agent: name,
            })
          ).session
        : await createTask(host, local, {
            folder,
            prompt: s.prompt,
            provider: s.provider,
            model: s.model,
            effort: s.effort,
            permissionMode: s.permissionMode,
            attachments: s.attachments,
            agent: name,
          });
      rememberMachine(host.id);
      openTask(host.id, local, folder, id, true);
      return true;
    } catch (error) {
      const machineView = machineFailureView(error, lang, { machineName: host.label, wakes: host.canAct() === "wakes", power: host.power() });
      if (machineView) setNote({ text: machineView.message, tone: machineView.tone });
      else {
        const clave = failureKey(error);
        if (clave && hasKey(clave)) setNote({ text: t(clave), tone: "error" });
        else setNote({ text: t("task.error", { detail: error instanceof Error ? error.message : String(error) }), tone: "error" });
      }
      return false;
    }
  }

  // Su nivel y, si tapa el mismo nombre en otro nivel, dónde más está definido.
  const description = [agent?.description?.trim(), agent ? agentAlsoDefined(agent) : null].filter(Boolean).join("\n") || null;
  const statusText = agent ? [agentLevelText(agent), dockStatusText(lang, agent)].filter(Boolean).join(" · ") : null;

  return (
    <KeyboardScreen style={{ backgroundColor: theme.bg }}>
      <Stack.Screen options={{ headerShown: false }} />

      <MobileScreenHeader
        testID="agent-header"
        leftTestID="agent-open-drawer"
        leftLabel={t("drawer.open")}
        onLeftPress={() => setDrawerOpen(true)}
        right={
          <HeaderToolsDial
            testID="agent-tools-dial"
            actions={[
              {
                id: "search",
                testID: "agent-dial-search",
                icon: "search",
                label: w("search.title"),
                onPress: () => router.push("/search"),
              },
              {
                id: "info",
                testID: "agent-dial-info",
                icon: "sparkles",
                label: displayName,
                disabled: !description,
                onPress: () => setInfoOpen(true),
              },
              {
                id: "new",
                testID: "agent-dial-new",
                icon: "square-pen",
                label: w("shell.sidebar.new_task"),
                onPress: () => router.replace("/"),
              },
            ]}
          />
        }
      />

      {tasks.length === 0 ? (
        <ChatHeroStage
          testID="agent-chat-stage"
          badge={<AgentAvatar name={name} size={34} />}
          title={displayName}
          subtitle={statusText}
          description={description}
          onDescriptionPress={description ? () => setInfoOpen(true) : undefined}
        />
      ) : (
        <FlatList
          data={tasks}
          keyExtractor={taskKey}
          onViewableItemsChanged={onSeen}
          style={styles.list}
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            <ChatHeroStage
              testID="agent-chat-stage"
              compact
              badge={<AgentAvatar name={name} size={34} />}
              title={displayName}
              subtitle={statusText}
              description={description}
              onDescriptionPress={description ? () => setInfoOpen(true) : undefined}
            />
          }
          renderItem={({ item }) => (
            <TaskCard
              surface="card"
              task={item}
              card={cardOf(item, marks)}
              git={effectiveGit(git, item, snapshot?.tasks ?? [])}
              folderOf={(key) => folderByKey(snapshot?.folders ?? [], key)}
              machineLabel={machineLabelOf(item.host)}
              when={shortWhen(item.last_turn_at ?? item.updated_at, lang)}
              onPress={() => openTask(item.host, item.workspace, item.folder, item.id)}
              onLongPress={() => openPreview(item.host, item.id)}
              onFinish={() => openPreview(item.host, item.id, "finish")}
              online={hostOf(item.host)?.power() === "on" && hostOf(item.host)?.canAct() === "now"}
            />
          )}
        />
      )}

      {note ? <Text style={[styles.note, { color: note.tone === "error" ? theme.error : theme.textMuted }]}>{note.text}</Text> : null}

      <Composer
        testID="agent-composer"
        host={host ?? undefined}
        workspace={host ? local : null}
        folder={folder}
        session={null}
        providers={host ? (snapshot?.providers[host.id] ?? []) : []}
        provider={defaults.provider}
        model={defaults.model}
        permissionMode={current?.defaultPermissionMode ?? null}
        placeholder={t("agent.message", { name: displayName })}
        onSubmit={message}
        onAccounts={() => router.push("/accounts")}
      />

      <Sheet visible={infoOpen && Boolean(description)} title={displayName} onClose={() => setInfoOpen(false)}>
        <View style={styles.sheetBody}>
          {statusText ? <Text style={[styles.sheetStatus, { color: theme.textMuted }]}>{statusText}</Text> : null}
          {description ? <Text style={[styles.sheetDescription, { color: theme.text }]}>{description}</Text> : null}
        </View>
      </Sheet>

      <MobileDrawer
        visible={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onNewTask={() => router.replace("/")}
        onNewTaskInProject={(proj) =>
          router.replace({ pathname: "/", params: { folder: proj.id, host: proj.host } })
        }
      />
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 14,
    paddingBottom: 16,
    gap: 8,
  },
  note: {
    fontSize: TEXT.ui,
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  sheetBody: {
    paddingHorizontal: 18,
    paddingBottom: 16,
    gap: 8,
  },
  sheetStatus: {
    fontSize: TEXT.ui,
    fontWeight: "500",
  },
  sheetDescription: {
    fontSize: TEXT.body,
    lineHeight: 21,
  },
});
