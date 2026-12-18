import { DEFAULT_SIDEBAR_VIEW, GROUPINGS, SORTS, groupingLabel, sortLabel } from "@danil/tasks";
import { Linking, ScrollView, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MOBILE_WEB_DIR } from "@danil/design";
import { ALPHA_DEMO, ALPHA_ORDINARY, WEB_BASE } from "../lib/alpha-mode";
import { useCustomization } from "../lib/customization";
import { useHomeLabel } from "../lib/homeLabel";
import { lang, t, w } from "../lib/i18n";
import { BUILD_ALPHA } from "../lib/expoBuildEnv";
import { standaloneTasks } from "../lib/workspaceProjects";
import { useWorkspaces } from "../lib/workspaces";
import { Icon, type IconName } from "../ui/Icon";
import { Group, GroupFooter, GroupHeader, LargeTitle, ListRow, NavBar, pageColor, Tag } from "../ui/list";
import { ICON_TILE, ON_COLOR, useTheme } from "../ui/theme";

const ICONS: Record<string, { icon: IconName; color: string }> = {
  inbox: { icon: "inbox", color: ICON_TILE.violet },
  broadcasts: { icon: "megaphone", color: ICON_TILE.pink },
  agents: { icon: "bot", color: ICON_TILE.green },
  channels: { icon: "radio", color: ICON_TILE.sky },
  contacts: { icon: "contact", color: ICON_TILE.slate },
  funnels: { icon: "funnel", color: ICON_TILE.slate },
  calendar: { icon: "calendar", color: ICON_TILE.slate },
  inventory: { icon: "package", color: ICON_TILE.slate },
};

/**
 * Personalizar: secciones de Inicio (cuando aplica en alfa) y opciones de
 * Agrupar y Ordenar para la lista de Tareas (sin filtro de carpetas ni agente).
 */
export default function Personalize() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const back = useHomeLabel();
  const model = useCustomization();
  const { snapshot, projects, view, setView } = useWorkspaces();
  const sections = BUILD_ALPHA && !ALPHA_ORDINARY && model.ready;
  const tasks = standaloneTasks(snapshot?.tasks ?? [], projects);
  const machines = new Set(tasks.map((task) => task.host)).size > 1;

  return (
    <View style={{ flex: 1, backgroundColor: pageColor(theme) }}>
      <NavBar back={back} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
        <LargeTitle>{t("attention.personalize")}</LargeTitle>
        {sections ? (
          <>
            <GroupHeader>{t("customize.home_sections")}</GroupHeader>
            <Group inset={56}>
              {model.entries.map((entry) => {
                const look = ICONS[entry.id] ?? { icon: "square" as const, color: theme.textMuted };
                return (
                  <ListRow
                    key={entry.id}
                    testID={`personalize-${entry.id}`}
                    icon={{ name: look.icon, color: look.color }}
                    muted={!entry.available}
                    title={entry.title}
                    right={entry.available ? (
                      <Switch
                        value={entry.selected}
                        onValueChange={() => void model.toggle(entry.id)}
                        trackColor={{ true: theme.merged, false: theme.border }}
                        thumbColor={ON_COLOR}
                        {...({ activeThumbColor: ON_COLOR } as object)}
                        accessibilityLabel={entry.title}
                      />
                    ) : <Tag>{t("lists.soon")}</Tag>}
                  />
                );
              })}
            </Group>
            {model.temporary ? <GroupFooter>{t("attention.memory")}</GroupFooter> : null}
            {ALPHA_DEMO ? (
              <>
                <View style={{ height: 12 }} />
                <Group>
                  <ListRow testID="leave-demo" title={t("attention.leave_demo")} chevron onPress={() => void Linking.openURL(`${WEB_BASE}${MOBILE_WEB_DIR}/`)} />
                </Group>
              </>
            ) : null}
          </>
        ) : null}

        <GroupHeader>{w("shell.sidebar.view.group")}</GroupHeader>
        <Group>
          {GROUPINGS.filter((g) => g !== "machine" || view.group === g || machines).map((g) => (
            <ListRow
              key={g}
              testID={`personalize-group-${g}`}
              title={groupingLabel(lang, g)}
              value={g === DEFAULT_SIDEBAR_VIEW.group ? w("shell.sidebar.view.default") : undefined}
              right={view.group === g ? <Icon name="check" size={18} color={theme.merged} /> : <View style={{ width: 18 }} />}
              accessibilityLabel={groupingLabel(lang, g)}
              onPress={() => setView({ ...view, folders: [], agent: null, group: g })}
            />
          ))}
        </Group>

        <GroupHeader>{w("shell.sidebar.view.sort")}</GroupHeader>
        <Group>
          {SORTS.map((s) => (
            <ListRow
              key={s}
              testID={`personalize-sort-${s}`}
              title={sortLabel(lang, s)}
              value={s === DEFAULT_SIDEBAR_VIEW.sort ? w("shell.sidebar.view.default") : undefined}
              right={view.sort === s ? <Icon name="check" size={18} color={theme.merged} /> : <View style={{ width: 18 }} />}
              accessibilityLabel={sortLabel(lang, s)}
              onPress={() => setView({ ...view, folders: [], agent: null, sort: s })}
            />
          ))}
        </Group>
      </ScrollView>
    </View>
  );
}
