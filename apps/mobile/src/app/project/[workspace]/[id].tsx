import { TEXT } from "@terminus/design";
import * as Crypto from "expo-crypto";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { agentDisplayName } from "../../../lib/accountAgents";
import { cardOf, familyTasks, marksOf } from "../../../lib/cards";
import {
  baseBranchesOf,
  createTask,
  runShell,
  suggestedDefaults,
  taskKey,
  usableProviders,
  workspaceProjects as uniqueFolders,
  type BranchList,
  type Folder,
} from "../../../lib/engine";
import { failureKey } from "../../../lib/failureNotice";
import { folderByKey } from "../../../lib/folderIcon";
import { HostError } from "../../../lib/hosts";
import { hasKey, lang, t, w } from "../../../lib/i18n";
import { useMachines } from "../../../lib/machines";
import { shortWhen } from "../../../lib/when";
import { projectTasksOf } from "../../../lib/workspaceProjects";
import { useWorkspaces } from "../../../lib/workspaces";
import { AgentAvatar } from "../../../ui/AgentAvatar";
import { openTask } from "../../../ui/components";
import { Composer, SelectorChip, type Submission } from "../../../ui/Composer";
import { FolderIcon } from "../../../ui/FolderIcon";
import { HeaderToolsDial } from "../../../ui/HeaderToolsDial";
import { Icon } from "../../../ui/Icon";
import { KeyboardScreen } from "../../../ui/KeyboardScreen";
import { MobileDrawer } from "../../../ui/MobileDrawer";
import { MobileScreenHeader } from "../../../ui/MobileScreenHeader";
import { matches, NoMatch } from "../../../ui/Search";
import { Sheet, SheetOption } from "../../../ui/Sheet";
import { TaskCard } from "../../../ui/TaskCard";
import { useTheme } from "../../../ui/theme";

/**
 * Project view shell (`/project/[workspace]/[id]`):
 * Shows a Workspace Project's header, attached folders and Danil Bots,
 * its scoped task list (kept separate from standalone Tareas), and a Composer
 * to start new tasks inside the project.
 */
export default function ProjectScreen() {
  const theme = useTheme();
  const { workspace: workspaceParam, id } = useLocalSearchParams<{ workspace: string; id: string }>();
  const { attention, hosts, hostOf, preferred, rememberMachine, tick } = useMachines();
  const { current, snapshot, projects, recordProjectTask, hostsOfCurrent, loading } = useWorkspaces();

  const project = useMemo(() => projects.find((item) => item.id === id) ?? null, [projects, id]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hostId, setHostId] = useState<string | null>(null);
  const [folderIdState, setFolderIdState] = useState<string | null>(null);
  const [branch, setBranch] = useState<string | null>(null);
  const [branches, setBranches] = useState<BranchList | null>(null);
  const [picker, setPicker] = useState<"machine" | "folder" | "branch" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [waking, setWaking] = useState(false);
  void tick;

  const host = hostsOfCurrent.find((h) => h.id === hostId) ?? preferred(hostsOfCurrent);
  const workspace = host ? (current?.members.get(host.id) ?? workspaceParam ?? null) : null;
  const allFolders = useMemo(() => uniqueFolders(snapshot?.folders ?? [], host?.id), [snapshot?.folders, host?.id]);
  const linkedFolders = useMemo<Folder[]>(() => {
    if (!project) return [];
    const byId = new Map(allFolders.map((f) => [f.id, f]));
    return project.folderIds.flatMap((fid) => {
      const found = byId.get(fid);
      return found ? [found] : [];
    });
  }, [project, allFolders]);
  const selectableFolders = linkedFolders.length ? linkedFolders : allFolders;
  const targetFolder =
    folderIdState === ""
      ? null
      : (selectableFolders.find((f) => f.id === folderIdState) ?? linkedFolders[0] ?? null);
  const folderId = targetFolder?.id ?? "";

  const linkedBots = useMemo(() => {
    if (!project) return [];
    const all = snapshot?.agents ?? [];
    return project.botNames.map((name) => {
      const found = all.find((a) => a.name === name);
      return { name, display: found ? agentDisplayName(found) : name };
    });
  }, [project, snapshot?.agents]);

  const marks = useMemo(
    () => marksOf(attention, current?.members, snapshot?.live ?? new Set()),
    [attention, current?.members, snapshot?.live],
  );

  const tasks = useMemo(() => {
    if (!project) return [];
    const all = familyTasks(snapshot?.tasks ?? [], snapshot?.delegated ?? [], marks);
    return projectTasksOf(project, all).sort(
      (a, b) => (b.last_turn_at ?? b.updated_at) - (a.last_turn_at ?? a.updated_at),
    );
  }, [project, snapshot?.tasks, snapshot?.delegated, marks]);

  const act = host?.canAct();
  const power = host?.power();
  const defaults =
    host && workspace
      ? suggestedDefaults(snapshot?.tasks ?? [], host.id, workspace, null)
      : { provider: null, model: null };
  const hostProviders = host ? (snapshot?.providers[host.id] ?? []) : [];
  const hasProvider = Boolean(defaults.provider || usableProviders(hostProviders).length);

  useEffect(() => {
    setBranches(null);
    setBranch(null);
    if (!host || !workspace || !targetFolder || power !== "on") return;
    let alive = true;
    void baseBranchesOf(host, workspace, targetFolder.id).then((b) => alive && setBranches(b));
    return () => {
      alive = false;
    };
  }, [host, workspace, targetFolder?.id, power]);

  const selectedBranch = branch ?? branches?.selected ?? null;
  const branchLabel = branches?.branches.find((b) => b.reference === selectedBranch)?.name ?? selectedBranch;
  const machineLabelOf = (hid: string) => hosts.find((h) => h.id === hid)?.label ?? hid;

  async function start(s: Submission) {
    if (!project || !host || workspace === null) return false;
    setNote(null);
    const wakes = act === "wakes" && power !== "on";
    setWaking(wakes);
    try {
      const clientMessageId = Crypto.randomUUID();
      const createdId = s.shell
        ? (
            await runShell(host, workspace, {
              folder: folderId,
              session: null,
              command: s.command,
              provider: s.provider,
              model: s.model,
              effort: s.effort,
              permissionMode: s.permissionMode,
              agent: null,
              baseRef: branch,
            })
          ).session
        : await createTask(host, workspace, {
            folder: folderId,
            prompt: s.prompt,
            provider: s.provider,
            model: s.model,
            effort: s.effort,
            permissionMode: s.permissionMode,
            attachments: s.attachments,
            agent: null,
            baseRef: branch,
            clientMessageId,
          });
      recordProjectTask(project.id, createdId);
      rememberMachine(host.id);
      openTask(host.id, workspace, folderId, createdId, false);
      return true;
    } catch (error) {
      if (error instanceof HostError && error.code === "machine_asleep") {
        setNote(w("web.machines.off_action", { name: host.label }));
      } else if (error instanceof HostError && error.code === "machine_outdated") {
        setNote(w("web.machines.outdated_action", { name: host.label }));
      } else if (error instanceof HostError && (error.code === "start_failed" || error.code === "start_timeout")) {
        setNote(t("machines.start_failed", { name: host.label }));
      } else {
        const clave = failureKey(error);
        if (clave && hasKey(clave)) setNote(t(clave));
        else setNote(t("task.error", { detail: error instanceof Error ? error.message : String(error) }));
      }
      return false;
    } finally {
      setWaking(false);
    }
  }

  const notice = !host
    ? current
      ? t("new.no_workspace")
      : null
    : act === "asleep"
      ? w("web.machines.off_action", { name: host.label })
      : act === "outdated"
        ? w("web.machines.outdated_action", { name: host.label })
        : !loading && snapshot && power === "on" && !hasProvider
          ? t("new.no_provider")
          : null;

  const composerHeader = (
    <View style={styles.selectors}>
      {hostsOfCurrent.length > 1 && host ? (
        <SelectorChip
          testID="project-pick-machine"
          icon="server"
          value={host.label}
          onPress={() => setPicker("machine")}
        />
      ) : null}
      <SelectorChip
        testID="project-pick-folder"
        left={targetFolder ? <FolderIcon folder={targetFolder} size={13} /> : undefined}
        value={targetFolder?.name ?? t("home.no_project")}
        muted={!targetFolder}
        onPress={host && workspace ? () => setPicker("folder") : undefined}
      />
      {branches?.branches.length ? (
        <SelectorChip
          testID="project-pick-branch"
          icon="git-branch"
          value={branchLabel ?? w("worktrees.base.choose")}
          onPress={() => setPicker("branch")}
        />
      ) : null}
    </View>
  );

  return (
    <KeyboardScreen style={{ backgroundColor: theme.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <MobileScreenHeader
        leftTestID="project-open-drawer"
        leftLabel={t("drawer.open")}
        onLeftPress={() => setDrawerOpen(true)}
        right={
          <HeaderToolsDial
            testID="project-tools-dial"
            actions={[
              {
                id: "search",
                testID: "dial-search",
                icon: "search",
                label: w("search.title"),
                onPress: () => router.push("/search"),
              },
            ]}
          />
        }
      />

      {!project ? (
        <View testID="project-not-found" style={styles.missing}>
          <Icon name="layers" size={28} color={theme.textMuted} />
          <Text style={[styles.missingTitle, { color: theme.text }]}>{t("projects.not_found")}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.replace("/")}
            style={[styles.homeBtn, { backgroundColor: theme.muted }]}
          >
            <Text style={{ color: theme.text, fontWeight: "600", fontSize: TEXT.ui }}>
              {t("task.unavailable.home")}
            </Text>
          </Pressable>
        </View>
      ) : (
        <>
          <FlatList
            testID="project-view"
            data={tasks}
            keyExtractor={(task) => taskKey(task)}
            style={styles.list}
            contentContainerStyle={styles.listContent}
            ListHeaderComponent={
              <View style={styles.hero}>
                <View style={styles.titleRow}>
                  <View style={[styles.iconBadge, { backgroundColor: theme.muted }]}>
                    <Icon name="layers" size={18} color={theme.text} />
                  </View>
                  <View style={styles.titleCol}>
                    <Text testID="project-view-title" style={[styles.title, { color: theme.text }]}>
                      {project.name}
                    </Text>
                    {current?.name ? (
                      <Text style={[styles.subtitle, { color: theme.textMuted }]}>{current.name}</Text>
                    ) : null}
                  </View>
                </View>

                {linkedFolders.length > 0 || linkedBots.length > 0 ? (
                  <View style={styles.metaChips}>
                    {linkedFolders.map((f) => (
                      <Pressable
                        key={f.key}
                        onPress={() => setFolderIdState(f.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: targetFolder?.id === f.id ? theme.muted : theme.surface,
                            borderColor: theme.border,
                          },
                        ]}
                      >
                        <FolderIcon folder={f} size={13} />
                        <Text numberOfLines={1} style={[styles.chipText, { color: theme.text }]}>
                          {f.name}
                        </Text>
                      </Pressable>
                    ))}
                    {linkedBots.map((bot) => (
                      <Pressable
                        key={bot.name}
                        onPress={() => {
                          if (current) {
                            router.push({
                              pathname: "/agent/[workspace]/[name]",
                              params: { workspace: current.id, name: bot.name },
                            });
                          }
                        }}
                        style={[styles.chip, { backgroundColor: theme.surface, borderColor: theme.border }]}
                      >
                        <AgentAvatar name={bot.name} size={16} />
                        <Text numberOfLines={1} style={[styles.chipText, { color: theme.text }]}>
                          {bot.display}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}

                <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>{t("projects.tasks")}</Text>
              </View>
            }
            ListEmptyComponent={
              <Text testID="project-tasks-empty" style={[styles.empty, { color: theme.textMuted }]}>
                {t("projects.empty_tasks")}
              </Text>
            }
            renderItem={({ item: task }) => {
              const card = cardOf(task, marks);
              const when = shortWhen(task.last_turn_at ?? task.updated_at, lang);
              const taskHost = hostOf(task.host);
              return (
                <TaskCard
                  testID={`project-task-${task.id}`}
                  surface="card"
                  task={task}
                  card={card}
                  folderOf={(key) => folderByKey(snapshot?.folders ?? [], key)}
                  machineLabel={machineLabelOf(task.host)}
                  when={when}
                  online={taskHost?.power() === "on" && taskHost?.canAct() === "now"}
                  onPress={() => openTask(task.host, task.workspace, task.folder, task.id)}
                />
              );
            }}
          />

          {notice || note ? (
            <View style={styles.notes}>
              {notice ? <Text style={{ color: theme.textMuted, fontSize: TEXT.ui }}>{notice}</Text> : null}
              {note ? <Text style={{ color: theme.error, fontSize: TEXT.ui }}>{note}</Text> : null}
            </View>
          ) : null}

          <Composer
            testID="project-composer"
            host={host ?? undefined}
            workspace={workspace}
            folder={host && workspace !== null ? folderId : null}
            session={null}
            providers={host ? (snapshot?.providers[host.id] ?? []) : []}
            provider={defaults.provider}
            model={defaults.model}
            permissionMode={current?.defaultPermissionMode ?? null}
            disabled={!host || workspace === null || act === "asleep" || act === "outdated" || waking}
            placeholder={t("new.placeholder")}
            header={composerHeader}
            onSubmit={start}
            onAccounts={() => router.push("/accounts")}
          />
        </>
      )}

      <MobileDrawer
        visible={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeProjectId={project?.id ?? null}
        onNewTask={() => router.replace("/")}
        onNewTaskInProject={(folder) =>
          router.replace({ pathname: "/", params: { folder: folder.id, host: folder.host } })
        }
      />

      <Sheet
        visible={picker === "machine"}
        title={w("shell.machines.label")}
        search={t("search.machines")}
        onClose={() => setPicker(null)}
      >
        {(query) => {
          const shown = hostsOfCurrent.filter((h) => matches(query, h.label));
          return shown.length ? (
            shown.map((h) => (
              <SheetOption
                key={h.id}
                icon="server"
                label={h.label}
                selected={h.id === host?.id}
                onPress={() => {
                  setHostId(h.id);
                  setPicker(null);
                }}
              />
            ))
          ) : (
            <NoMatch />
          );
        }}
      </Sheet>

      <Sheet
        visible={picker === "folder"}
        title={t("home.project")}
        search={t("search.folders")}
        onClose={() => setPicker(null)}
      >
        {(query) => {
          const shown = selectableFolders.filter((f) => matches(query, f.name, f.working_directory));
          return (
            <>
              {!query.trim() ? (
                <SheetOption
                  icon="message-square"
                  label={t("home.no_project")}
                  selected={!targetFolder}
                  onPress={() => {
                    setFolderIdState("");
                    setPicker(null);
                  }}
                />
              ) : null}
              {shown.length ? (
                shown.map((f) => (
                  <SheetOption
                    key={f.key}
                    left={<FolderIcon folder={f} size={13} />}
                    label={f.name}
                    detail={f.working_directory ?? null}
                    selected={f.id === targetFolder?.id}
                    onPress={() => {
                      setFolderIdState(f.id);
                      setPicker(null);
                    }}
                  />
                ))
              ) : (
                <NoMatch />
              )}
            </>
          );
        }}
      </Sheet>

      <Sheet
        visible={picker === "branch"}
        title={w("worktrees.base.from")}
        search={t("search.branches")}
        onClose={() => setPicker(null)}
      >
        {(query) => {
          const shown = (branches?.branches ?? []).filter((b) => matches(query, b.name, b.detail));
          return shown.length ? (
            shown.map((b) => (
              <SheetOption
                key={b.reference}
                icon="git-branch"
                label={b.name}
                detail={b.detail}
                selected={b.reference === selectedBranch}
                onPress={() => {
                  setBranch(b.reference === branches?.selected ? null : b.reference);
                  setPicker(null);
                }}
              />
            ))
          ) : (
            <NoMatch />
          );
        }}
      </Sheet>
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 16,
    gap: 8,
  },
  hero: {
    paddingTop: 8,
    paddingBottom: 6,
    gap: 12,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  titleCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 22,
    fontWeight: "700",
  },
  subtitle: {
    fontSize: TEXT.ui,
  },
  metaChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chipText: {
    fontSize: TEXT.caption,
    fontWeight: "500",
    maxWidth: 160,
  },
  sectionLabel: {
    fontSize: TEXT.caption,
    fontWeight: "600",
    paddingTop: 4,
  },
  empty: {
    fontSize: TEXT.ui,
    paddingVertical: 12,
  },
  notes: {
    paddingHorizontal: 16,
    paddingBottom: 6,
    gap: 4,
  },
  selectors: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingHorizontal: 2,
  },
  missing: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 12,
  },
  missingTitle: {
    fontSize: TEXT.lead,
    fontWeight: "600",
  },
  homeBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
});
