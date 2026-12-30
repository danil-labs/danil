import type { SessionRow } from "@danil/protocol";
import { useEffect, useState } from "react";
import { router } from "expo-router";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { resolveLocalizedRailLabel } from "../../../../../packages/platform-client/src/extensions.ts";
import { type Notice, noticeRailItem, noticeSections } from "../../../../../packages/platform-client/src/notifications.ts";
import { useHomeLabel } from "../../lib/homeLabel";
import { lang, t } from "../../lib/i18n";
import { useMachines } from "../../lib/machines";
import { useNotices } from "../../lib/notices";
import { usePluginRail } from "../../lib/pluginRail";
import { shortWhen } from "../../lib/when";
import { useWorkspaces } from "../../lib/workspaces";
import { Avatar, openTask } from "../../ui/components";
import { Group, GroupFooter, GroupHeader, LargeTitle, ListRow, NavBar, pageColor } from "../../ui/list";
import { ICONS, type IconName } from "../../ui/lucide";
import { TaskMark, type TaskState, stateText } from "../../ui/TaskStatus";
import { ICON_TILE, RADIUS_FULL, useTheme } from "../../ui/theme";

const ORDER: TaskState[] = ["approving", "asked", "failed", "unseen"];

type Entry = { host: string; workspace: string; session: string; folder: string | null; state: TaskState; at?: number };

/**
 * Arriba, lo que espera a alguien en este workspace: la misma lista que la campana de la computadora, con lo que
 * declara cada plugin; se quita al resolverse. Abajo, las tareas de todas las máquinas y todos sus workspaces, con las marcas del
 * sidebar. «Ahora» es lo que cada motor sigue reportando en `attention` (con
 * la VM apagada, la copia del relay); «Antes», lo que llegó con la app abierta
 * y ya no espera.
 */
export default function Notifications() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const back = useHomeLabel();
  const notices = useNotices();
  const rail = usePluginRail(notices.orgId, notices.workspaceId);
  const sections = notices.list ? noticeSections(notices.list, { lang, workspace: notices.workspaceName, names: notices.names }) : [];
  useEffect(() => notices.refresh(), [notices.refresh]);
  /** La pantalla del plugin en este teléfono; las que solo se dibujan en la computadora no se abren aquí. */
  const screenOf = (notice: Notice) => {
    const item = noticeRailItem(rail.items, notice);
    return item?.entry ? item : null;
  };
  const openNotice = (notice: Notice, direct: boolean) => {
    const item = screenOf(notice);
    if (!item) return;
    router.push({
      pathname: "/chats",
      params: { entry: item.entry, title: resolveLocalizedRailLabel(item.label, lang), extensionId: item.extensionId, ...(direct ? { subjectType: notice.subject.type, subjectId: notice.subject.id } : {}) },
    } as never);
  };
  const { attention, activity, titleOf, reasonOf, hostOf, hosts } = useMachines();
  const { list } = useWorkspaces();
  const [titles, setTitles] = useState<Record<string, string>>({});
  // El nombre del workspace por el id que le da su máquina.
  const nameOf = (host: string, id: string) => list.find((w) => w.members.get(host) === id)?.name ?? id;
  const several = hosts.length > 1;

  const now: Entry[] = Object.entries(attention)
    .flatMap(([host, ws]) => ws.flatMap((w) => w.tasks.map((task) => ({ host, workspace: w.workspace, session: task.session, folder: task.project, state: task.state as TaskState }))))
    .filter((entry) => ORDER.includes(entry.state))
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const waiting = new Set(now.map((entry) => `${entry.host}/${entry.session}`));
  const earlier: Entry[] = activity
    .filter(({ notice }) => !waiting.has(`${notice.host}/${notice.session}`))
    .map(({ notice, at }) => ({
      host: notice.host,
      workspace: notice.workspace,
      session: notice.session,
      folder: notice.folder,
      state: notice.state === "finished" ? "unseen" : (notice.state as TaskState),
      at,
    }));

  // Títulos de tareas de otros workspaces: la lista de Tareas solo conoce el actual.
  useEffect(() => {
    const missing = [...now, ...earlier].filter((e) => e.folder !== null && !titleOf(`${e.host}/${e.session}`) && !titles[`${e.host}/${e.session}`]);
    const asked = new Set<string>();
    for (const entry of missing) {
      const host = hostOf(entry.host);
      const scope = `${entry.host}/${entry.workspace}/${entry.folder}`;
      if (!host || asked.has(scope)) continue;
      asked.add(scope);
      void host
        .call<SessionRow[]>("list_live_sessions", entry.workspace, { project: entry.folder, open: [] })
        .then(({ value }) => setTitles((old) => ({ ...old, ...Object.fromEntries((value ?? []).map((row) => [`${entry.host}/${row.id}`, row.title])) })))
        .catch(() => {});
    }
  }, [attention, activity]);

  const row = (entry: Entry, key: string) => {
    const time = entry.at ? new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
    const id = `${entry.host}/${entry.session}`;
    const machine = several ? hostOf(entry.host)?.label : null;
    const reason = entry.state === "failed" ? reasonOf(`${entry.host}/${entry.session}`) : undefined;
    return (
      <ListRow
        key={key}
        testID={`notification-${entry.session}`}
        left={
          <View>
            <Avatar name={nameOf(entry.host, entry.workspace)} size={36} />
            <View style={[styles.mark, { backgroundColor: theme.surface }]}>
              <TaskMark state={entry.state} size={16} />
            </View>
          </View>
        }
        title={titleOf(id) ?? titles[id] ?? t("notify.untitled")}
        subtitle={[reason || stateText(entry.state), nameOf(entry.host, entry.workspace), machine, time].filter(Boolean).join(" · ")}
        onPress={() => openTask(entry.host, entry.workspace, entry.folder ?? "", entry.session)}
      />
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: pageColor(theme) }}>
      <NavBar back={back} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
        <LargeTitle>{t("tabs.notifications")}</LargeTitle>
        {notices.stale ? <GroupFooter>{t("notices.stale")}</GroupFooter> : null}
        {sections.map((section) => {
          const first = section.rows[0];
          return (
            <View key={section.key}>
              <GroupHeader count={section.count}>{section.title}</GroupHeader>
              <Group inset={56}>
                {section.rows.map(({ notice, title, body, plugin, openedAt }) => (
                  <ListRow
                    key={notice.id}
                    testID={`notice-${notice.id}`}
                    icon={{ name: notice.icon in ICONS ? (notice.icon as IconName) : "plug", color: ICON_TILE.steel }}
                    title={title}
                    subtitle={[shortWhen(openedAt, lang), body, plugin].filter(Boolean).join(" · ")}
                    onPress={screenOf(notice) ? () => openNotice(notice, true) : undefined}
                  />
                ))}
                {section.hidden > 0 && first && screenOf(first.notice) ? <ListRow testID="notices-all" title={t("notices.see_all", { count: String(section.count) })} chevron onPress={() => openNotice(first.notice, false)} /> : null}
              </Group>
            </View>
          );
        })}
        {now.length ? <GroupHeader>{sections.length ? t("notices.tasks") : t("notifications.now")}</GroupHeader> : null}
        <Group inset={64}>{now.map((entry) => row(entry, `n-${entry.host}-${entry.session}`))}</Group>
        {earlier.length ? <GroupHeader>{t("notifications.earlier")}</GroupHeader> : null}
        <Group inset={64}>{earlier.map((entry) => row(entry, `e-${entry.at}-${entry.host}-${entry.session}`))}</Group>
        {!sections.length && !now.length && !earlier.length ? <Text style={[styles.empty, { color: theme.textMuted }]}>{t("notifications.empty")}</Text> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { position: "absolute", right: -6, bottom: -6, borderRadius: RADIUS_FULL, padding: 2 },
  empty: { padding: 32, textAlign: "center" },
});
