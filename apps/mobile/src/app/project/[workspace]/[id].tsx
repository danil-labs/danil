import { TEXT } from "@terminus/design";
import { delegatedOf } from "@terminus/tasks";
import * as Crypto from "expo-crypto";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { cardOf, familyTasks, marksOf } from "../../../lib/cards";
import {
  createTask,
  runShell,
  suggestedDefaults,
  taskKey,
  usableProviders,
  workspaceProjects as uniqueFolders,
  type Folder,
} from "../../../lib/engine";
import { failureKey } from "../../../lib/failureNotice";
import { folderByKey } from "../../../lib/folderIcon";
import { HostError } from "../../../lib/hosts";
import { hasKey, lang, t, w } from "../../../lib/i18n";
import { useMachines } from "../../../lib/machines";
import { shortWhen } from "../../../lib/when";
import { projectTargetFolder, projectTasksOf, sendInWorkspaceProjectOnHost } from "../../../lib/workspaceProjects";
import { useWorkspaces } from "../../../lib/workspaces";
import { openTask } from "../../../ui/components";
import { Composer, SelectorChip, type Submission } from "../../../ui/Composer";
import { FolderIcon } from "../../../ui/FolderIcon";
import { HeaderToolsDial } from "../../../ui/HeaderToolsDial";
import { Icon } from "../../../ui/Icon";
import { KeyboardScreen } from "../../../ui/KeyboardScreen";
import { MobileDrawer } from "../../../ui/MobileDrawer";
import { MobileScreenHeader } from "../../../ui/MobileScreenHeader";
import { NewProjectSheet } from "../../../ui/NewProjectSheet";
import { ProjectBadge } from "../../../ui/ProjectBadge";
import { matches, NoMatch } from "../../../ui/Search";
import { Sheet, SheetOption } from "../../../ui/Sheet";
import { TaskCard } from "../../../ui/TaskCard";
import { TaskSubtasksSheet } from "../../../ui/TaskSubtasksSheet";
import { useTheme } from "../../../ui/theme";

/**
 * Project chat view (`/project/[workspace]/[id]`):
 * Behaves like a real Task chat scoped to a Workspace Project:
 * - Project badge (icon/color/image) + attached folder pills + quick Edit project action
 * - Reuses existing Search (`lupa`) and Subtasks (`TaskSubtasksSheet`)
 * - Keeps the Machine selector in the composer while hiding Folder & Base Branch selectors
 * - Uses single-folder workdir fallback (`folders.length === 1` -> that folder, else `""`)
 */
export default function ProjectScreen() {
  const theme = useTheme();
  const { workspace: workspaceParam, id } = useLocalSearchParams<{ workspace: string; id: string }>();
  const { attention, hosts, hostOf, preferred, rememberMachine, tick } = useMachines();
  const { current, snapshot, projects, updateProject, recordProjectTask, hostsOfCurrent, loading } = useWorkspaces();

  const project = useMemo(() => projects.find((item) => item.id === id) ?? null, [projects, id]);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingOpen, setEditingOpen] = useState(false);
  const [subtasksOpen, setSubtasksOpen] = useState(false);
  const [hostId, setHostId] = useState<string | null>(null);
  const [picker, setPicker] = useState<"machine" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [waking, setWaking] = useState(false);
  void tick;

  const host =
    hostsOfCurrent.find((h) => h.id === (hostId ?? project?.machineId ?? null)) ??
    preferred(hostsOfCurrent);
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
  // Single-folder workdir fallback: 1 attached folder -> that folder; otherwise workspace root (`""`).
  const folderId = project ? projectTargetFolder(project) : "";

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

  const projectSubtasks = useMemo(() => {
    if (!project || !tasks.length) return [];
    const all = [...(snapshot?.tasks ?? []), ...(snapshot?.delegated ?? [])];
    const seen = new Set<string>();
    const out = [];
    for (const root of tasks) {
      for (const child of delegatedOf(all, root.id)) {
        const key = taskKey(child);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(child);
      }
    }
    return out;
  }, [project, tasks, snapshot?.tasks, snapshot?.delegated]);

  const act = host?.canAct();
  const power = host?.power();
  const defaults =
    host && workspace
      ? suggestedDefaults(snapshot?.tasks ?? [], host.id, workspace, null)
      : { provider: null, model: null };
  const hostProviders = host ? (snapshot?.providers[host.id] ?? []) : [];
  const hasProvider = Boolean(defaults.provider || usableProviders(hostProviders).length);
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
              baseRef: null,
            })
          ).session
        : await sendInWorkspaceProjectOnHost(host, workspace, project, (workspaceProjectId) =>
            createTask(host, workspace, {
              folder: folderId,
              prompt: s.prompt,
              provider: s.provider,
              model: s.model,
              effort: s.effort,
              permissionMode: s.permissionMode,
              attachments: s.attachments,
              agent: null,
              baseRef: null,
              clientMessageId,
              workspaceProjectId,
            }),
          );
      recordProjectTask(project.id, createdId, { hostId: host.id, folderId });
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

  // Inside a Project chat, keep the Machine selector and hide Folder & Base Branch selectors.
  const composerHeader =
    hostsOfCurrent.length > 0 && host ? (
      <View style={styles.selectors} testID="project-composer-selectors">
        <SelectorChip
          testID="project-pick-machine"
          icon="server"
          value={host.label}
          onPress={hostsOfCurrent.length > 1 ? () => setPicker("machine") : undefined}
        />
      </View>
    ) : null;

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
                id: "subtasks",
                testID: "dial-subtasks",
                icon: "list-tree",
                label: t("task.tools.subtasks_title"),
                badge: projectSubtasks.length || undefined,
                onPress: () => setSubtasksOpen(true),
              },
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
                  <ProjectBadge
                    testID="project-view-badge"
                    icon={project.icon}
                    color={project.color}
                    iconImage={project.iconImage}
                    size={40}
                    radius={12}
                  />
                  <View style={styles.titleCol}>
                    <Text testID="project-view-title" style={[styles.title, { color: theme.text }]}>
                      {project.name}
                    </Text>
                    {current?.name ? (
                      <Text style={[styles.subtitle, { color: theme.textMuted }]}>{current.name}</Text>
                    ) : null}
                  </View>
                  <Pressable
                    testID="project-edit-btn"
                    accessibilityRole="button"
                    accessibilityLabel={t("projects.edit")}
                    onPress={() => setEditingOpen(true)}
                    style={({ pressed }) => [
                      styles.editBtn,
                      {
                        borderColor: theme.border,
                        backgroundColor: pressed ? theme.muted : theme.surface,
                      },
                    ]}
                  >
                    <Icon name="pencil" size={14} color={theme.textMuted} />
                    <Text style={[styles.editBtnText, { color: theme.text }]}>{t("projects.edit")}</Text>
                  </Pressable>
                </View>

                <View style={styles.metaChips} testID="project-folder-pills">
                  {linkedFolders.length > 0 ? (
                    linkedFolders.map((f) => (
                      <View
                        key={f.key}
                        testID={`project-folder-pill-${f.id}`}
                        style={[styles.chip, { backgroundColor: theme.surface, borderColor: theme.border }]}
                      >
                        <FolderIcon folder={f} size={13} />
                        <Text numberOfLines={1} style={[styles.chipText, { color: theme.text }]}>
                          {f.name}
                        </Text>
                      </View>
                    ))
                  ) : (
                    <Text style={[styles.emptyFolders, { color: theme.textMuted }]}>
                      {t("projects.folders_empty")}
                    </Text>
                  )}
                </View>

                {tasks.length > 0 ? (
                  <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>{t("projects.tasks")}</Text>
                ) : null}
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

      <NewProjectSheet
        visible={editingOpen}
        folders={snapshot?.folders ?? []}
        hosts={hostsOfCurrent}
        defaultHostId={host?.id ?? null}
        project={project}
        onClose={() => setEditingOpen(false)}
        onSave={async (input, projectId) => {
          if (!projectId) return null;
          const saved = await updateProject(projectId, input);
          const nextHostId = saved?.machineId ?? input.machineId ?? null;
          if (nextHostId) {
            setHostId(nextHostId);
            rememberMachine(nextHostId);
          }
          return saved;
        }}
      />

      <TaskSubtasksSheet
        visible={subtasksOpen}
        subtasks={projectSubtasks}
        marks={marks}
        folders={snapshot?.folders ?? []}
        machineLabelOf={machineLabelOf}
        onClose={() => setSubtasksOpen(false)}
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
  titleCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
  },
  subtitle: {
    fontSize: TEXT.caption,
  },
  editBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
  },
  editBtnText: {
    fontSize: TEXT.caption,
    fontWeight: "600",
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
  emptyFolders: {
    fontSize: TEXT.caption,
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
