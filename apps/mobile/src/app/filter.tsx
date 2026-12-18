import { TEXT } from "@danil/design";
import { DEFAULT_SIDEBAR_VIEW, GROUPINGS, SORTS, type SidebarView, groupingLabel, sortLabel } from "@danil/tasks";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { lang, w } from "../lib/i18n";
import { standaloneTasks } from "../lib/workspaceProjects";
import { useWorkspaces } from "../lib/workspaces";
import { SheetTitle } from "../ui/components";
import { RADIUS_FULL, useTheme } from "../ui/theme";

/**
 * «Filtrar y agrupar» para Tareas (paridad con escritorio PR 4):
 * únicamente Agrupar y Ordenar (sin filtros de carpeta ni de agente).
 */
export default function Filter() {
  const theme = useTheme();
  const { snapshot, projects, view, setView } = useWorkspaces();
  const set = (patch: Partial<SidebarView>) => setView({ ...view, folders: [], agent: null, ...patch });
  const tasks = standaloneTasks(snapshot?.tasks ?? [], projects);

  const Option = ({
    on,
    onPress,
    children,
    aside,
    testID,
  }: {
    on: boolean;
    onPress: () => void;
    children: ReactNode;
    aside?: ReactNode;
    testID?: string;
  }) => (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={styles.option}
    >
      <View style={[styles.radio, { borderColor: on ? theme.text : theme.textMuted }]}>
        {on ? <View style={[styles.dot, { backgroundColor: theme.text }]} /> : null}
      </View>
      <View style={styles.label}>{children}</View>
      {aside !== undefined ? (
        <Text style={{ color: theme.textMuted, fontVariant: ["tabular-nums"] }}>{aside}</Text>
      ) : null}
    </Pressable>
  );

  const Title = ({ children }: { children: string }) => (
    <View style={styles.titleRow}>
      <Text style={[styles.title, { color: theme.textMuted }]}>{children}</Text>
    </View>
  );

  const text = (s: string) => (
    <Text style={{ color: theme.text, fontSize: TEXT.lead }} numberOfLines={1}>
      {s}
    </Text>
  );

  return (
    <ScrollView testID="filter-sheet" contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic">
      <SheetTitle>{w("shell.sidebar.view.trigger")}</SheetTitle>

      <Title>{w("shell.sidebar.view.group")}</Title>
      {GROUPINGS.filter((g) => g !== "machine" || view.group === g || tasks.some((task) => !!task.machine)).map((g) => (
        <Option
          key={g}
          testID={`filter-group-${g}`}
          on={view.group === g}
          onPress={() => set({ group: g })}
          aside={g === DEFAULT_SIDEBAR_VIEW.group ? w("shell.sidebar.view.default") : undefined}
        >
          {text(groupingLabel(lang, g))}
        </Option>
      ))}

      <View style={[styles.rule, { backgroundColor: theme.border }]} />
      <Title>{w("shell.sidebar.view.sort")}</Title>
      {SORTS.map((s) => (
        <Option
          key={s}
          testID={`filter-sort-${s}`}
          on={view.sort === s}
          onPress={() => set({ sort: s })}
          aside={s === DEFAULT_SIDEBAR_VIEW.sort ? w("shell.sidebar.view.default") : undefined}
        >
          {text(sortLabel(lang, s))}
        </Option>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 12, paddingBottom: 40 },
  titleRow: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 8, paddingTop: 10, paddingBottom: 4 },
  title: { fontSize: TEXT.ui, fontWeight: "600" },
  option: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 8, paddingVertical: 10 },
  label: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8 },
  radio: { width: 20, height: 20, borderRadius: RADIUS_FULL, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  dot: { width: 10, height: 10, borderRadius: RADIUS_FULL },
  rule: { height: StyleSheet.hairlineWidth, marginVertical: 8 },
});
