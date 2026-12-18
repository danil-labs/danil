import { RADIUS, TEXT } from "@danil/design";
import {
  applySidebarView,
  dockStatusText,
  groupKey,
  groupLabel,
  orderDockAgents,
  providerMark,
} from "@danil/tasks";
import { router } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  resolveLocalizedRailLabel,
  type PluginRailItem,
} from "../../../../packages/platform-client/src/extensions.ts";
import { useAccount } from "../lib/account";
import { agentDisplayName, agentLevelText, agentListKey, agentPendingText } from "../lib/accountAgents";
import { ALPHA_DEMO, ALPHA_ORDINARY } from "../lib/alpha-mode";
import { cardOf, familyTasks, marksOf } from "../lib/cards";
import { useCustomization } from "../lib/customization";
import { taskKey, workspaceProjects as uniqueFolders, type Folder, type Task } from "../lib/engine";
import { toggleFolded } from "../lib/foldedGroups";
import { folderByKey } from "../lib/folderIcon";
import { lang, t, w } from "../lib/i18n";
import { useInbox } from "../lib/inbox";
import { useMachines } from "../lib/machines";
import { usePluginRail } from "../lib/pluginRail";
import { shortWhen } from "../lib/when";
import { batchForViewport, nearEnd, revealInGroups } from "../lib/scrollBatch";
import { sanitizeTasksView, standaloneTasks, type WorkspaceProject } from "../lib/workspaceProjects";
import { useWorkspaces } from "../lib/workspaces";
import { AddFolderSheets, type AddFolderMode } from "./AddFolder";
import { AgentAvatar } from "./AgentAvatar";
import { BrandMark } from "./BrandMark";
import { openTask } from "./components";
import { Icon } from "./Icon";
import { ICONS, type IconName } from "./lucide";
import { CountBadge, Tap } from "./list";
import { NewProjectSheet } from "./NewProjectSheet";
import { NewTaskSheet } from "./NewTaskSheet";
import { ProjectBadge } from "./ProjectBadge";
import { Sheet, SheetOption } from "./Sheet";
import { SidebarCard } from "./SidebarCard";
import { TaskCard } from "./TaskCard";
import { ON_COLOR, RADIUS_FULL, SCRIM, SHADOW_COLOR, useTheme } from "./theme";
import { WorkspaceAvatar } from "./WorkspaceAvatar";
import { BUILD_ALPHA } from "../lib/expoBuildEnv";

const initials = (text: string | null | undefined) =>
  (text ?? "")
    .split(/[@\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "?";

type DrawerSheet = "new-project" | "new-task" | AddFolderMode | null;

/** Alto mínimo de una `TaskCard` del cajón: mide el lote que llena la pantalla. */
const TASK_ROW_HEIGHT = 54;
/** La lista sin agrupar se reparte como un solo grupo. */
const UNGROUPED = "\u0000all";

/**
 * Left navigation drawer for mobile web (`apps/mobile` & `<base>m/`).
 *
 * Hierarchy (matching desktop/web):
 *   1. Nueva tarea (fixed top button)
 *   2. Plugins (collapsible — manifest-driven `ui.rail[]`, max 5 pinned + «Más»)
 *   3. Danil Bots (collapsible, compact avatar strip when collapsed)
 *   4. Proyectos (compact rows + `+` New Project sheet; Project tasks stay inside their Project)
 *   5. Tareas (standalone tasks only, with Filter trigger and `+` New Task sheet)
 * Footer: account / profile row only.
 * @layer organism — Cajón de navegación izquierdo del teléfono.
 */
export function MobileDrawer({
  visible,
  onClose,
  activeTaskId = null,
  activeProjectId = null,
  onNewTask,
  onNewTaskInProject,
}: {
  visible: boolean;
  onClose: () => void;
  activeTaskId?: string | null;
  activeProjectId?: string | null;
  onNewTask: () => void;
  onNewTaskInProject: (folder: Folder) => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const drawerWidth = Math.min(Math.round(windowWidth * 0.92), 388);

  const account = useAccount();
  const { email, name } = account;
  const customization = useCustomization();
  const inbox = useInbox();
  const { attention, hosts, hostOf, preferred, rememberMachine } = useMachines();
  const { current, snapshot, view, projects, createProject, updateProject, archiveProject, hostsOfCurrent, reload } = useWorkspaces();

  const activeOrgId = account.organizations?.state.kind === "ready" ? account.organizations.state.active : null;
  const pluginRail = usePluginRail(activeOrgId, current?.id ?? null);

  const [mounted, setMounted] = useState(visible);
  const [pluginsOpen, setPluginsOpen] = useState(true);
  const [pluginsMoreOpen, setPluginsMoreOpen] = useState(false);
  const [pluginsOrganizerOpen, setPluginsOrganizerOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [tasksOpen, setTasksOpen] = useState(true);
  const [agentSearchOpen, setAgentSearchOpen] = useState(false);
  const [agentQuery, setAgentQuery] = useState("");
  const [hoveredAgent, setHoveredAgent] = useState<string | null>(null);
  const [activeSheet, setActiveSheet] = useState<DrawerSheet>(null);
  const [menuProject, setMenuProject] = useState<WorkspaceProject | null>(null);
  const [editingProject, setEditingProject] = useState<WorkspaceProject | null>(null);
  const [foldedGroups, setFoldedGroups] = useState<string[]>([]);

  const progress = useSharedValue(visible ? 1 : 0);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = withTiming(1, { duration: 240, easing: Easing.out(Easing.cubic) });
    } else {
      setHoveredAgent(null);
      progress.value = withTiming(0, { duration: 200, easing: Easing.in(Easing.cubic) }, (finished) => {
        if (finished) runOnJS(setMounted)(false);
      });
    }
  }, [visible, progress]);

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
  }));

  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (progress.value - 1) * drawerWidth }],
  }));

  const marks = useMemo(
    () => marksOf(attention, current?.members, snapshot?.live ?? new Set()),
    [attention, current?.members, snapshot?.live],
  );

  const allFamilyTasks = useMemo(
    () =>
      familyTasks(snapshot?.tasks ?? [], snapshot?.delegated ?? [], marks).sort(
        (a, b) => (b.last_turn_at ?? b.updated_at) - (a.last_turn_at ?? a.updated_at),
      ),
    [snapshot?.tasks, snapshot?.delegated, marks],
  );

  // Standalone tasks only: tasks belonging to any Workspace Project never spill into Tareas.
  const tasks = useMemo(() => standaloneTasks(allFamilyTasks, projects), [allFamilyTasks, projects]);

  const cleanView = useMemo(() => sanitizeTasksView(view), [view]);

  const taskGroups = useMemo(() => {
    const live = new Set<string>();
    const approving = new Set<string>();
    for (const task of tasks) {
      const key = taskKey(task);
      if (marks.live.has(key)) live.add(task.id);
      if (marks.attention.get(key) === "approving") approving.add(task.id);
    }
    return applySidebarView(tasks, cleanView, {
      live,
      approving,
      folderOf: (task) => (task.folder ? task.folderKey : ""),
      machineOf: (task) => task.machine ?? "",
    });
  }, [tasks, cleanView, marks]);

  // Tareas que cargan al hacer scroll: lo que cabe en pantalla más un margen, y
  // otro lote cada vez que la persona se acerca al final. Nunca un tope fijo.
  const [scrollViewport, setScrollViewport] = useState(0);
  const [taskBudget, setTaskBudget] = useState(0);
  const scrollAt = useRef({ offset: 0, content: 0 });
  const taskBatch = batchForViewport(scrollViewport || windowHeight, TASK_ROW_HEIGHT);
  const budget = Math.max(taskBudget, taskBatch);
  useEffect(() => setTaskBudget(0), [cleanView, current?.id]);
  const revealed = useMemo(() => {
    if (!tasksOpen) return { shown: {} as Record<string, number>, more: false };
    if (cleanView.group === "none") {
      return revealInGroups([{ key: UNGROUPED, size: (taskGroups[0]?.tasks ?? tasks).length }], budget, []);
    }
    return revealInGroups(
      taskGroups.map((group) => ({ key: groupKey(group), size: group.tasks.length })),
      budget,
      foldedGroups,
    );
  }, [tasksOpen, cleanView.group, taskGroups, tasks, budget, foldedGroups]);
  const growTasksIfNearEnd = (viewport: number) => {
    if (!revealed.more) return;
    if (!nearEnd({ offset: scrollAt.current.offset, viewport, content: scrollAt.current.content })) return;
    setTaskBudget((prev) => Math.max(prev, budget) + taskBatch);
  };

  const folders = useMemo(
    () => uniqueFolders(snapshot?.folders ?? [], undefined),
    [snapshot?.folders],
  );

  const allAgents = useMemo(() => {
    const raw = snapshot?.agents ?? [];
    return orderDockAgents(raw, agentDisplayName);
  }, [snapshot?.agents]);

  const filteredAgents = useMemo(() => {
    const q = agentSearchOpen ? agentQuery.trim().toLowerCase() : "";
    if (!q) return allAgents;
    return allAgents.filter((a) =>
      `${agentDisplayName(a)} ${a.name} ${a.description || ""}`.toLowerCase().includes(q),
    );
  }, [allAgents, agentSearchOpen, agentQuery]);

  const machineName = (id: string) => hosts.find((h) => h.id === id)?.label ?? id;
  const folderName = (key: string) => snapshot?.folders.find((f) => f.key === key)?.name ?? key;
  const agentName = (agentId: string) => {
    const lower = agentId.toLowerCase();
    const found = allAgents.find((a) => a.name.toLowerCase() === lower);
    return found ? agentDisplayName(found) : agentId;
  };

  const alphaInboxEnabled =
    BUILD_ALPHA && !ALPHA_ORDINARY && customization.enabled("inbox");
  const unread = alphaInboxEnabled ? inbox.rows.reduce((sum, row) => sum + row.unread_count, 0) : 0;

  const railIconName = (icon: string): IconName => (icon in ICONS ? (icon as IconName) : "plug");

  const openPluginRailItem = (item: PluginRailItem) => {
    const label = resolveLocalizedRailLabel(item.label, lang);
    onClose();
    if (Platform.OS === "web") {
      router.push({
        pathname: "/chats",
        params: { entry: item.entry, title: label, extensionId: item.extensionId },
      } as never);
      return;
    }
    void Linking.openURL(item.entry);
  };

  const openAgent = (agentName: string) => {
    onClose();
    if (current) {
      router.push({ pathname: "/agent/[workspace]/[name]", params: { workspace: current.id, name: agentName } });
    } else {
      router.push("/agents");
    }
  };

  const openProject = (projectId: string) => {
    onClose();
    if (current) {
      router.push({ pathname: "/project/[workspace]/[id]", params: { workspace: current.id, id: projectId } });
    }
  };

  const openSheet = (sheet: DrawerSheet) => {
    onClose();
    setActiveSheet(sheet);
  };

  const preferredHost = preferred(hostsOfCurrent);
  const preferredWorkspace = preferredHost ? (current?.members.get(preferredHost.id) ?? null) : null;
  const canAddFolder = Boolean(
    preferredHost && preferredWorkspace && preferredHost.canAct() !== "asleep" && preferredHost.canAct() !== "outdated",
  );

  const renderTaskRow = (task: Task) => {
    const card = cardOf(task, marks, cleanView.group === "folder", cleanView.group === "machine");
    const when = shortWhen(task.last_turn_at ?? task.updated_at, lang);
    const host = hostOf(task.host);
    return (
      <TaskCard
        key={taskKey(task)}
        testID={`drawer-task-${task.id}`}
        surface="card"
        active={activeTaskId === task.id}
        task={task}
        card={card}
        folderOf={(key) => folderByKey(snapshot?.folders ?? [], key)}
        machineLabel={machineName(task.host)}
        when={when}
        online={host?.power() === "on" && host?.canAct() === "now"}
        onPress={() => {
          onClose();
          openTask(task.host, task.workspace, task.folder, task.id);
        }}
      />
    );
  };

  return (
    <>
      {mounted ? (
        <Modal
          visible={mounted}
          transparent
          animationType="none"
          onRequestClose={onClose}
          statusBarTranslucent
          navigationBarTranslucent
        >
          <View style={styles.root}>
            <Animated.View style={[styles.scrim, scrimStyle]}>
              <Pressable
                testID="drawer-scrim"
                accessibilityRole="button"
                accessibilityLabel={t("drawer.close")}
                style={StyleSheet.absoluteFill}
                onPress={onClose}
              />
            </Animated.View>

            <Animated.View
              testID="mobile-drawer"
              style={[
                styles.panel,
                panelStyle,
                {
                  width: drawerWidth,
                  backgroundColor: theme.surface,
                  borderRightColor: theme.border,
                  paddingTop: insets.top + 8,
                  paddingBottom: Math.max(insets.bottom, 10),
                },
              ]}
            >
              {/* Drawer top bar: compact workspace logo switcher (no name text) + close */}
              <View style={styles.topBar}>
                <Tap
                  testID="drawer-workspace-switcher"
                  accessibilityRole="button"
                  accessibilityLabel={current?.name ? `${t("home.switch")}: ${current.name}` : t("home.switch")}
                  onPress={() => {
                    onClose();
                    router.push("/workspaces");
                  }}
                  style={[styles.brandButton, { backgroundColor: theme.muted }]}
                >
                  <WorkspaceAvatar id={current?.id} name={current?.name ?? "D"} size={28} />
                </Tap>
                <Tap
                  testID="drawer-close"
                  accessibilityRole="button"
                  accessibilityLabel={t("drawer.close")}
                  onPress={onClose}
                  style={styles.iconBtn}
                >
                  <Icon name="x" size={19} color={theme.textMuted} />
                </Tap>
              </View>

              <ScrollView
                style={styles.scroll}
                contentContainerStyle={styles.scrollContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                scrollEventThrottle={32}
                onLayout={(event) => setScrollViewport(event.nativeEvent.layout.height)}
                onScroll={(event) => {
                  const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
                  scrollAt.current = { offset: contentOffset.y, content: contentSize.height };
                  growTasksIfNearEnd(layoutMeasurement.height);
                }}
                onContentSizeChange={(_width, height) => {
                  scrollAt.current = { ...scrollAt.current, content: height };
                  growTasksIfNearEnd(scrollViewport || windowHeight);
                }}
              >
                {/* 1. Nueva tarea (ONLY at top — never duplicated in footer) */}
                <Pressable
                  testID="drawer-new-task"
                  accessibilityRole="button"
                  accessibilityLabel={w("shell.sidebar.new_task")}
                  onPress={() => {
                    onClose();
                    onNewTask();
                  }}
                  style={({ pressed }) => [
                    styles.newTaskBtn,
                    { backgroundColor: pressed ? theme.border : theme.muted },
                  ]}
                >
                  <View style={styles.newTaskLeft}>
                    <Icon name="square-pen" size={16} color={theme.textMuted} />
                    <Text style={[styles.newTaskText, { color: theme.text }]}>
                      {w("shell.sidebar.new_task")}
                    </Text>
                  </View>
                  <Icon name="plus" size={16} color={theme.textMuted} />
                </Pressable>

                {/* 2. Plugins (collapsible, driven by ui.rail[] of resolved org manifests; max 5 pinned + «Más») */}
                {pluginRail.items.length > 0 ? (
                  <View style={styles.section} testID="drawer-plugins-section">
                    <View style={styles.sectionHeader}>
                      <Pressable
                        testID="drawer-plugins-toggle"
                        accessibilityRole="button"
                        accessibilityState={{ expanded: pluginsOpen }}
                        onPress={() => setPluginsOpen((open) => !open)}
                        style={styles.sectionTitleBtn}
                      >
                        <Icon
                          name={pluginsOpen ? "chevron-down" : "chevron-right"}
                          size={15}
                          color={theme.textMuted}
                        />
                        <Text style={[styles.sectionTitle, { color: theme.text }]}>
                          {t("drawer.plugins")}
                        </Text>
                      </Pressable>
                      <Tap
                        testID="drawer-plugins-manage"
                        accessibilityRole="button"
                        accessibilityLabel={t("drawer.plugins_manage")}
                        onPress={() => {
                          onClose();
                          setPluginsOrganizerOpen(true);
                        }}
                        style={styles.smallAction}
                      >
                        <Icon name="sliders-horizontal" size={15} color={theme.textMuted} />
                      </Tap>
                    </View>

                    {pluginsOpen ? (
                      <View style={styles.compactList}>
                        {pluginRail.resolved.pinned.map((item) => {
                          const label = resolveLocalizedRailLabel(item.label, lang);
                          const badge = item.badge?.source === "messaging_unread" ? unread : 0;
                          return (
                            <Pressable
                              key={item.key}
                              testID={`drawer-plugin-${item.id}`}
                              accessibilityRole="button"
                              accessibilityLabel={label}
                              onPress={() => openPluginRailItem(item)}
                              style={({ pressed }) => [
                                styles.navRow,
                                { backgroundColor: pressed ? theme.muted : "transparent" },
                              ]}
                            >
                              <Icon name={railIconName(item.icon)} size={17} color={theme.textMuted} />
                              <Text numberOfLines={1} style={[styles.navRowLabel, { color: theme.text }]}>
                                {label}
                              </Text>
                              {badge > 0 ? <CountBadge count={badge} /> : null}
                            </Pressable>
                          );
                        })}

                        {pluginRail.resolved.more.length > 0 ? (
                          <>
                            <Pressable
                              testID="drawer-plugins-more"
                              accessibilityRole="button"
                              accessibilityState={{ expanded: pluginsMoreOpen }}
                              onPress={() => setPluginsMoreOpen((open) => !open)}
                              style={({ pressed }) => [
                                styles.navRow,
                                { backgroundColor: pressed ? theme.muted : "transparent" },
                              ]}
                            >
                              <Icon name="ellipsis" size={17} color={theme.textMuted} />
                              <Text numberOfLines={1} style={[styles.navRowLabel, { color: theme.textMuted }]}>
                                {t("drawer.plugins_more")}
                              </Text>
                              <Text style={[styles.countText, { color: theme.textMuted }]}>
                                {pluginRail.resolved.more.length}
                              </Text>
                            </Pressable>
                            {pluginsMoreOpen
                              ? pluginRail.resolved.more.map((item) => {
                                  const label = resolveLocalizedRailLabel(item.label, lang);
                                  const badge = item.badge?.source === "messaging_unread" ? unread : 0;
                                  return (
                                    <Pressable
                                      key={item.key}
                                      testID={`drawer-plugin-more-${item.id}`}
                                      accessibilityRole="button"
                                      accessibilityLabel={label}
                                      onPress={() => openPluginRailItem(item)}
                                      style={({ pressed }) => [
                                        styles.navRow,
                                        { paddingLeft: 26, backgroundColor: pressed ? theme.muted : "transparent" },
                                      ]}
                                    >
                                      <Icon name={railIconName(item.icon)} size={16} color={theme.textMuted} />
                                      <Text numberOfLines={1} style={[styles.navRowLabel, { color: theme.text }]}>
                                        {label}
                                      </Text>
                                      {badge > 0 ? <CountBadge count={badge} /> : null}
                                    </Pressable>
                                  );
                                })
                              : null}
                          </>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ) : null}

                <View style={[styles.divider, { backgroundColor: theme.border }]} />

                {/* 3. Danil Bots (positioned above Proyectos) */}
                <View style={styles.section} testID="drawer-bots-section">
                  <View style={styles.sectionHeader}>
                    <Pressable
                      testID="drawer-agents-toggle"
                      accessibilityRole="button"
                      accessibilityState={{ expanded: agentsOpen }}
                      onPress={() => setAgentsOpen((open) => !open)}
                      style={styles.sectionTitleBtn}
                    >
                      <Icon
                        name={agentsOpen ? "chevron-down" : "chevron-right"}
                        size={15}
                        color={theme.textMuted}
                      />
                      <Text style={[styles.sectionTitle, { color: theme.text }]}>
                        {t("drawer.bots")}
                      </Text>
                    </Pressable>

                    <View style={styles.sectionRight}>
                      {!agentsOpen ? (
                        allAgents.length > 0 ? (
                          <View style={styles.avatarCluster} testID="drawer-agents-strip">
                            {allAgents.slice(0, 5).map((agent, idx) => (
                              <View
                                key={agent.name}
                                style={{ marginLeft: idx === 0 ? 0 : -7, zIndex: hoveredAgent === agent.name ? 1 : 0 }}
                              >
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={agentDisplayName(agent)}
                                  onHoverIn={() => setHoveredAgent(agent.name)}
                                  onHoverOut={() => setHoveredAgent(null)}
                                  onFocus={() => setHoveredAgent(agent.name)}
                                  onBlur={() => setHoveredAgent(null)}
                                  onPress={() => openAgent(agent.name)}
                                  style={[
                                    styles.miniAvatarWrap,
                                    {
                                      borderColor: theme.surface,
                                      backgroundColor: theme.muted,
                                    },
                                  ]}
                                >
                                  <AgentAvatar name={agent.name} size={22} />
                                  {agent.status === "working" ? (
                                    <View
                                      style={[
                                        styles.miniStatusDot,
                                        { backgroundColor: theme.success, borderColor: theme.surface },
                                      ]}
                                    />
                                  ) : null}
                                </Pressable>
                                {Platform.OS === "web" && hoveredAgent === agent.name ? (
                                  <View pointerEvents="none" style={[styles.agentTooltip, { backgroundColor: theme.text }]}>
                                    <Text
                                      style={{
                                        color: theme.onPrimary,
                                        fontSize: TEXT.caption,
                                        lineHeight: 16,
                                        minHeight: 16,
                                        flexShrink: 0,
                                      }}
                                    >
                                      {agentDisplayName(agent)}
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                            ))}
                          </View>
                        ) : null
                      ) : (
                        <Tap
                          testID="drawer-agents-search-toggle"
                          accessibilityRole="button"
                          accessibilityLabel={t("search.bots")}
                          onPress={() => setAgentSearchOpen((open) => !open)}
                          style={[
                            styles.smallAction,
                            agentSearchOpen ? { backgroundColor: theme.muted } : null,
                          ]}
                        >
                          <Icon name="search" size={15} color={agentSearchOpen ? theme.text : theme.textMuted} />
                        </Tap>
                      )}

                      <Tap
                        testID="drawer-agents-all"
                        accessibilityRole="button"
                        accessibilityLabel={w("shell.agent_dock.see_all")}
                        onPress={() => {
                          onClose();
                          router.push("/agents");
                        }}
                        style={styles.smallAction}
                      >
                        <Icon name="plus" size={16} color={theme.textMuted} />
                      </Tap>
                    </View>
                  </View>

                  {agentsOpen ? (
                    <View style={styles.cardList}>
                      {agentSearchOpen ? (
                        <View style={[styles.searchBox, { backgroundColor: theme.muted, borderColor: theme.border }]}>
                          <Icon name="search" size={14} color={theme.textMuted} />
                          <TextInput
                            testID="drawer-agents-search"
                            value={agentQuery}
                            onChangeText={setAgentQuery}
                            placeholder={t("search.bots")}
                            placeholderTextColor={theme.textMuted}
                            autoCorrect={false}
                            autoCapitalize="none"
                            style={[styles.searchInput, { color: theme.text }]}
                          />
                        </View>
                      ) : null}

                      {filteredAgents.length === 0 ? (
                        <Text style={[styles.emptyHint, { color: theme.textMuted }]}>
                          {t("drawer.bots_empty")}
                        </Text>
                      ) : (
                        filteredAgents.map((agent) => {
                          const display = agentDisplayName(agent);
                          const subtitle = [
                            agentLevelText(agent),
                            agentPendingText(agent) || agent.description?.trim() || dockStatusText(lang, agent),
                          ]
                            .filter(Boolean)
                            .join(" · ");
                          return (
                            <SidebarCard
                              key={agentListKey(agent)}
                              testID={`drawer-agent-${agent.name}`}
                              title={display}
                              subtitle={subtitle}
                              onPress={() => openAgent(agent.name)}
                              leading={
                                <View
                                  style={[
                                    styles.agentAvatarBox,
                                    { backgroundColor: theme.surface, borderColor: theme.border },
                                  ]}
                                >
                                  <AgentAvatar name={agent.name} size={26} />
                                  {agent.status === "working" ? (
                                    <View
                                      style={[
                                        styles.cardStatusDot,
                                        { backgroundColor: theme.success, borderColor: theme.surface },
                                      ]}
                                    />
                                  ) : null}
                                </View>
                              }
                              trailing={<Icon name="chevron-right" size={15} color={theme.textMuted} />}
                            />
                          );
                        })
                      )}
                    </View>
                  ) : null}
                </View>

                <View style={[styles.divider, { backgroundColor: theme.border }]} />

                {/* 4. Proyectos (replaces Spaces — compact rows below Danil Bots, above Tareas) */}
                <View style={styles.section} testID="drawer-projects-section">
                  <View style={styles.sectionHeader}>
                    <Pressable
                      testID="drawer-projects-toggle"
                      accessibilityRole="button"
                      accessibilityState={{ expanded: projectsOpen }}
                      onPress={() => setProjectsOpen((open) => !open)}
                      style={styles.sectionTitleBtn}
                    >
                      <Icon
                        name={projectsOpen ? "chevron-down" : "chevron-right"}
                        size={15}
                        color={theme.textMuted}
                      />
                      <Text style={[styles.sectionTitle, { color: theme.text }]}>
                        {t("drawer.projects")}
                      </Text>
                    </Pressable>
                    <Tap
                      testID="drawer-new-project"
                      accessibilityRole="button"
                      accessibilityLabel={t("projects.new")}
                      onPress={() => openSheet("new-project")}
                      style={styles.smallAction}
                    >
                      <Icon name="plus" size={16} color={theme.textMuted} />
                    </Tap>
                  </View>

                  {projectsOpen ? (
                    <View style={styles.compactList}>
                      {projects.length === 0 ? (
                        <Text testID="drawer-projects-empty" style={[styles.emptyHint, { color: theme.textMuted }]}>
                          {t("drawer.projects_empty")}
                        </Text>
                      ) : (
                        projects.map((project) => {
                          const isActive = activeProjectId === project.id;
                          return (
                            <View
                              key={project.id}
                              style={[
                                styles.projectRow,
                                {
                                  backgroundColor: isActive ? theme.muted : "transparent",
                                },
                              ]}
                            >
                              <Pressable
                                testID={`drawer-project-${project.id}`}
                                accessibilityRole="button"
                                accessibilityLabel={project.name}
                                onPress={() => openProject(project.id)}
                                style={({ pressed }) => [
                                  styles.projectRowMain,
                                  pressed && !isActive ? { backgroundColor: theme.muted } : null,
                                ]}
                              >
                                <ProjectBadge
                                  bare
                                  icon={project.icon}
                                  color={project.color}
                                  iconImage={project.iconImage}
                                  size={18}
                                  radius={4}
                                />
                                <Text
                                  numberOfLines={1}
                                  style={[
                                    styles.projectRowLabel,
                                    { color: theme.text, fontWeight: isActive ? "600" : "400" },
                                  ]}
                                >
                                  {project.name}
                                </Text>
                              </Pressable>
                              <Tap
                                testID={`drawer-project-menu-${project.id}`}
                                accessibilityRole="button"
                                accessibilityLabel={t("projects.actions", { name: project.name })}
                                onPress={() => {
                                  onClose();
                                  setMenuProject(project);
                                }}
                                style={styles.projectRowMenuBtn}
                              >
                                <Icon name="ellipsis-vertical" size={16} color={theme.textMuted} />
                              </Tap>
                            </View>
                          );
                        })
                      )}
                    </View>
                  ) : null}
                </View>

                <View style={[styles.divider, { backgroundColor: theme.border }]} />

                {/* 5. Tareas (standalone tasks only + Filter trigger + `+` creation flow) */}
                <View style={styles.section} testID="drawer-tasks-section">
                  <View style={styles.sectionHeader}>
                    <Pressable
                      testID="drawer-tasks-toggle"
                      accessibilityRole="button"
                      accessibilityState={{ expanded: tasksOpen }}
                      onPress={() => setTasksOpen((open) => !open)}
                      style={styles.sectionTitleBtn}
                    >
                      <Icon
                        name={tasksOpen ? "chevron-down" : "chevron-right"}
                        size={15}
                        color={theme.textMuted}
                      />
                      <Text style={[styles.sectionTitle, { color: theme.text }]}>
                        {t("home.title")}
                      </Text>
                      {tasks.length > 0 ? (
                        <Text style={[styles.countText, { color: theme.textMuted }]}>{tasks.length}</Text>
                      ) : null}
                    </Pressable>
                    <View style={styles.sectionRight}>
                      <Tap
                        testID="drawer-tasks-filter"
                        accessibilityRole="button"
                        accessibilityLabel={w("shell.sidebar.view.trigger")}
                        onPress={() => {
                          onClose();
                          router.push("/filter");
                        }}
                        style={styles.smallAction}
                      >
                        <Icon
                          name="sliders-horizontal"
                          size={15}
                          color={theme.textMuted}
                        />
                      </Tap>
                      <Tap
                        testID="drawer-tasks-add"
                        accessibilityRole="button"
                        accessibilityLabel={w("shell.sidebar.new_task")}
                        onPress={() => openSheet("new-task")}
                        style={styles.smallAction}
                      >
                        <Icon name="plus" size={16} color={theme.textMuted} />
                      </Tap>
                    </View>
                  </View>

                  {tasksOpen ? (
                    <View style={styles.cardList}>
                      {tasks.length === 0 ? (
                        <Text style={[styles.emptyHint, { color: theme.textMuted }]}>
                          {t("home.empty")}
                        </Text>
                      ) : cleanView.group === "none" ? (
                        (taskGroups[0]?.tasks ?? tasks).slice(0, revealed.shown[UNGROUPED] ?? 0).map(renderTaskRow)
                      ) : (
                        taskGroups.map((group) => {
                          const key = groupKey(group);
                          const label = groupLabel(lang, group, folderName, machineName, agentName);
                          const collapsed = foldedGroups.includes(key);
                          const providerIcon = group.kind === "provider" && group.key ? providerMark(group.key) : null;
                          return (
                            <View
                              key={key}
                              testID={`drawer-task-group-${group.kind}-${group.key || "none"}`}
                              style={styles.taskGroup}
                            >
                              <Pressable
                                testID={`drawer-task-group-toggle-${group.kind}-${group.key || "none"}`}
                                accessibilityRole="button"
                                accessibilityState={{ expanded: !collapsed }}
                                accessibilityLabel={t(collapsed ? "home.group.expand" : "home.group.collapse", { name: label })}
                                onPress={() => setFoldedGroups((prev) => toggleFolded(prev, key))}
                                style={styles.taskGroupHeader}
                              >
                                <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={13} color={theme.textMuted} />
                                {group.kind === "agent" && group.key ? <AgentAvatar name={group.key} size={14} /> : null}
                                {providerIcon ? <BrandMark id={providerIcon} size={13} color={theme.textMuted} /> : null}
                                <Text numberOfLines={1} style={[styles.taskGroupLabel, { color: theme.textMuted }]}>
                                  {label}
                                </Text>
                              </Pressable>
                              {!collapsed ? group.tasks.slice(0, revealed.shown[key] ?? 0).map(renderTaskRow) : null}
                            </View>
                          );
                        })
                      )}
                    </View>
                  ) : null}
                </View>
              </ScrollView>

              {/* Clean footer: account / profile ONLY (NO duplicate Nueva tarea button) */}
              <View style={[styles.footer, { borderTopColor: theme.border }]}>
                <Pressable
                  testID="drawer-profile"
                  accessibilityRole="button"
                  accessibilityLabel={t("profile.title")}
                  onPress={() => {
                    onClose();
                    router.push("/profile");
                  }}
                  style={({ pressed }) => [
                    styles.profileRow,
                    { backgroundColor: pressed ? theme.muted : "transparent" },
                  ]}
                >
                  <View style={[styles.avatar, { backgroundColor: theme.merged }]}>
                    <Text style={styles.avatarText}>{initials(name ?? email)}</Text>
                  </View>
                  <View style={styles.profileInfo}>
                    <Text numberOfLines={1} style={[styles.profileName, { color: theme.text }]}>
                      {name || email || t("profile.title")}
                    </Text>
                    {name && email ? (
                      <Text numberOfLines={1} style={[styles.profileSub, { color: theme.textMuted }]}>
                        {email}
                      </Text>
                    ) : null}
                  </View>
                  <Icon name="settings" size={17} color={theme.textMuted} />
                </Pressable>
              </View>
            </Animated.View>
          </View>
        </Modal>
      ) : null}

      {/* Secondary sheets stay mounted after the drawer closes so modal transitions never clip */}
      <Sheet
        visible={pluginsOrganizerOpen}
        title={t("drawer.plugins_manage")}
        onClose={() => setPluginsOrganizerOpen(false)}
      >
        <View testID="drawer-plugins-organizer" style={{ gap: 10, paddingBottom: 8 }}>
          <Text style={[styles.emptyHint, { color: theme.textMuted }]}>
            {t("drawer.plugins_pinned", {
              count: String(pluginRail.resolved.pinned.length),
              max: String(pluginRail.resolved.maxPinned),
            })}
          </Text>
          {pluginRail.resolved.pinned.map((item, idx) => {
            const label = resolveLocalizedRailLabel(item.label, lang);
            return (
              <View key={item.key} style={styles.projectRow}>
                <View style={styles.projectRowMain}>
                  <Icon name={railIconName(item.icon)} size={16} color={theme.text} />
                  <Text numberOfLines={1} style={[styles.projectRowLabel, { color: theme.text, fontWeight: "500" }]}>
                    {label}
                  </Text>
                </View>
                <Tap
                  accessibilityRole="button"
                  accessibilityLabel={`${label} ↑`}
                  disabled={idx === 0}
                  onPress={() => pluginRail.move(item.key, "up")}
                  style={styles.smallAction}
                >
                  <Icon name="arrow-up" size={15} color={idx === 0 ? theme.border : theme.textMuted} />
                </Tap>
                <Tap
                  accessibilityRole="button"
                  accessibilityLabel={`${label} ↓`}
                  disabled={idx === pluginRail.resolved.pinned.length - 1}
                  onPress={() => pluginRail.move(item.key, "down")}
                  style={styles.smallAction}
                >
                  <Icon
                    name="arrow-down"
                    size={15}
                    color={idx === pluginRail.resolved.pinned.length - 1 ? theme.border : theme.textMuted}
                  />
                </Tap>
                <Tap
                  accessibilityRole="button"
                  accessibilityLabel={t("drawer.plugins_unpin", { name: label })}
                  onPress={() => pluginRail.unpin(item.key)}
                  style={styles.smallAction}
                >
                  <Icon name="pin-off" size={15} color={theme.textMuted} />
                </Tap>
              </View>
            );
          })}
          {pluginRail.resolved.more.length > 0 ? (
            <>
              <View style={[styles.divider, { backgroundColor: theme.border }]} />
              <Text style={[styles.emptyHint, { color: theme.textMuted }]}>
                {pluginRail.resolved.canPinMore
                  ? t("drawer.plugins_more")
                  : t("drawer.plugins_max_pinned", { max: String(pluginRail.resolved.maxPinned) })}
              </Text>
              {pluginRail.resolved.more.map((item) => {
                const label = resolveLocalizedRailLabel(item.label, lang);
                return (
                  <View key={item.key} style={styles.projectRow}>
                    <View style={styles.projectRowMain}>
                      <Icon name={railIconName(item.icon)} size={16} color={theme.textMuted} />
                      <Text numberOfLines={1} style={[styles.projectRowLabel, { color: theme.textMuted }]}>
                        {label}
                      </Text>
                    </View>
                    <Tap
                      accessibilityRole="button"
                      accessibilityLabel={t("drawer.plugins_pin", { name: label })}
                      disabled={!pluginRail.resolved.canPinMore}
                      onPress={() => pluginRail.pin(item.key)}
                      style={styles.smallAction}
                    >
                      <Icon
                        name="pin"
                        size={15}
                        color={pluginRail.resolved.canPinMore ? theme.text : theme.border}
                      />
                    </Tap>
                  </View>
                );
              })}
            </>
          ) : null}
        </View>
      </Sheet>

      <Sheet
        visible={Boolean(menuProject)}
        title={menuProject?.name}
        onClose={() => setMenuProject(null)}
      >
        {menuProject ? (
          <View testID="project-actions-sheet">
            <SheetOption
              testID="project-action-settings"
              icon="settings"
              label={t("projects.settings")}
              onPress={() => {
                const target = menuProject;
                setMenuProject(null);
                setEditingProject(target);
              }}
            />
            <SheetOption
              testID="project-action-archive"
              icon="archive"
              label={t("projects.archive")}
              onPress={() => {
                const target = menuProject;
                setMenuProject(null);
                void archiveProject(target.id);
                if (activeProjectId === target.id) {
                  router.replace("/");
                }
              }}
            />
          </View>
        ) : null}
      </Sheet>

      <NewProjectSheet
        visible={activeSheet === "new-project" || Boolean(editingProject)}
        folders={snapshot?.folders ?? []}
        hosts={hostsOfCurrent}
        defaultHostId={preferredHost?.id ?? null}
        project={editingProject}
        onClose={() => {
          setActiveSheet(null);
          setEditingProject(null);
        }}
        onSave={async (input, projectId) => {
          if (input.machineId) rememberMachine(input.machineId);
          return projectId ? updateProject(projectId, input) : createProject(input);
        }}
        onCreated={(project) => {
          if (project.machineId) rememberMachine(project.machineId);
          if (current) {
            router.push({ pathname: "/project/[workspace]/[id]", params: { workspace: current.id, id: project.id } });
          }
        }}
      />

      <NewTaskSheet
        visible={activeSheet === "new-task"}
        folders={folders}
        machineLabelOf={machineName}
        multipleMachines={hostsOfCurrent.length > 1}
        canAddFolder={canAddFolder}
        hasGitHub={Boolean(current)}
        onClose={() => setActiveSheet(null)}
        onNewChat={() => onNewTask()}
        onNewTaskInFolder={(folder) => onNewTaskInProject(folder)}
        onAddGitHub={() => {
          if (current) router.push({ pathname: "/github/[workspace]", params: { workspace: current.id } });
        }}
        onAddFromUrl={() => setActiveSheet("clone")}
        onAddEmptyFolder={() => setActiveSheet("new-folder")}
      />

      <AddFolderSheets
        mode={activeSheet === "clone" || activeSheet === "new-folder" ? activeSheet : null}
        host={preferredHost ?? undefined}
        workspace={preferredWorkspace}
        onClose={() => setActiveSheet(null)}
        onDone={(project) => {
          setActiveSheet(null);
          void reload();
          if (preferredHost) {
            onNewTaskInProject({ ...project, key: `${preferredHost.id}/${project.id}`, host: preferredHost.id });
          }
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: "row",
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: SCRIM,
  },
  panel: {
    height: "100%",
    borderRightWidth: StyleSheet.hairlineWidth,
    shadowColor: SHADOW_COLOR,
    shadowOpacity: 0.24,
    shadowRadius: 24,
    shadowOffset: { width: 4, height: 0 },
    elevation: 16,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  brandButton: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 14,
    paddingBottom: 16,
    gap: 10,
  },
  newTaskBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: RADIUS.lg,
    paddingHorizontal: 14,
    minHeight: 44,
  },
  newTaskLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  newTaskText: {
    fontSize: TEXT.body,
    fontWeight: "500",
  },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: RADIUS.lg,
    paddingHorizontal: 10,
    minHeight: 40,
  },
  navRowLabel: {
    flex: 1,
    fontSize: TEXT.body,
    fontWeight: "500",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 2,
  },
  section: {
    gap: 8,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    minHeight: 34,
  },
  sectionTitleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    paddingVertical: 4,
  },
  sectionTitle: {
    fontSize: TEXT.ui,
    fontWeight: "600",
  },
  sectionRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  smallAction: {
    position: "relative",
    width: 28,
    height: 28,
    borderRadius: RADIUS.lg,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarCluster: {
    flexDirection: "row",
    alignItems: "center",
  },
  miniAvatarWrap: {
    position: "relative",
    width: 26,
    height: 26,
    borderRadius: RADIUS_FULL,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  agentTooltip: {
    position: "absolute",
    bottom: 32,
    right: 0,
    width: 180,
    minHeight: 26,
    borderRadius: RADIUS.md,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  miniStatusDot: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 8,
    height: 8,
    borderRadius: RADIUS_FULL,
    borderWidth: 1.5,
  },
  agentAvatarBox: {
    position: "relative",
    width: 34,
    height: 34,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  cardStatusDot: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 9,
    height: 9,
    borderRadius: RADIUS_FULL,
    borderWidth: 1.5,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    height: 36,
  },
  searchInput: {
    flex: 1,
    fontSize: TEXT.ui,
    paddingVertical: 4,
    minWidth: 0,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null),
  },
  compactList: {
    gap: 2,
  },
  projectRow: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: RADIUS.lg,
    minHeight: 38,
    overflow: "hidden",
  },
  projectRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingLeft: 10,
    paddingRight: 4,
    minHeight: 38,
    borderRadius: RADIUS.lg,
  },
  projectRowLabel: {
    flex: 1,
    fontSize: TEXT.body,
  },
  projectRowMenuBtn: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.lg,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 4,
  },
  cardList: {
    gap: 6,
  },
  taskGroup: {
    gap: 6,
    marginBottom: 4,
  },
  taskGroupHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  taskGroupLabel: {
    flex: 1,
    fontSize: TEXT.caption,
    fontWeight: "600",
  },
  countText: {
    fontSize: TEXT.caption,
    fontVariant: ["tabular-nums"],
    marginLeft: 2,
  },
  emptyHint: {
    fontSize: TEXT.ui,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingTop: 8,
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: RADIUS.lg,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: RADIUS_FULL,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: ON_COLOR,
    fontSize: TEXT.ui,
    fontWeight: "700",
  },
  profileInfo: {
    flex: 1,
    minWidth: 0,
  },
  profileName: {
    fontSize: TEXT.body,
    fontWeight: "600",
  },
  profileSub: {
    fontSize: TEXT.caption,
  },
});
