import { TEXT } from "@danil/design";
import type { AttentionState } from "@danil/protocol";
import { router } from "expo-router";
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHomeLabel } from "../lib/homeLabel";
import { t, w } from "../lib/i18n";
import { useMachines } from "../lib/machines";
import { can } from "../lib/pending";
import { type WorkspaceEntry, useWorkspaces } from "../lib/workspaces";
import { Icon } from "../ui/Icon";
import { Group, GroupFooter, LargeTitle, ListRow, NavBar, pageColor, RoundButton } from "../ui/list";
import { ICON_TILE, RADIUS_FULL, useTheme } from "../ui/theme";
import { WorkspaceAvatar } from "../ui/WorkspaceAvatar";

const NEEDS_YOU = new Set<AttentionState>(["approving", "asked", "failed"]);

/** Crear y administrar workspaces desde el teléfono: no se ve mientras sus comandos no estén en la lista cerrada. */
const MANAGE = can("add_workspace") && can("rename_workspace");

/** «Crear workspace» es elegir un plan (Pro o Team) en `/billing?create=1`, igual que el «+» del riel de la web. */
function createWorkspace() {
  if (Platform.OS === "web") window.location.assign("/billing?create=1");
  else void Linking.openURL("https://app.danil.ai/billing?create=1").catch(() => undefined);
}

/** Cambiar a un workspace de las m?quinas conectadas. */
export default function Workspaces() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const back = useHomeLabel();
  const { attention, hosts } = useMachines();
  const { list, current, select } = useWorkspaces();
  const hostOf = (id: string) => hosts.find((host) => host.id === id);
  const pendingOf = (workspace: WorkspaceEntry) =>
    Object.entries(attention)
      .flatMap(([host, ws]) => ws.filter((x) => x.workspace === workspace.members.get(host)).flatMap((x) => x.tasks))
      .filter((task) => NEEDS_YOU.has(task.state)).length;
  const machineText = (ids: string[]) => {
    const found = ids.map(hostOf).filter((host) => !!host);
    const asleep = found.length > 0 && found.every((host) => host.power() !== "on" && host.power() !== "starting");
    return [...ids.map((id) => hostOf(id)?.label ?? id), asleep ? w("web.computers.state.offline") : null].filter(Boolean).join(" · ");
  };
  const open = (id: string) => {
    select(id);
    router.back();
  };
  const localRow = (workspace: WorkspaceEntry) => {
    const pending = pendingOf(workspace);
    const chosen = workspace.id === current?.id;
    return (
      <ListRow
        key={workspace.id}
        testID={`workspace-${workspace.id}`}
        left={<WorkspaceAvatar id={workspace.id} name={workspace.name} size={36} />}
        title={workspace.name}
        subtitle={machineText(workspace.hosts) || undefined}
        right={
          <View style={styles.right}>
            {pending ? <Count count={pending} /> : null}
            {chosen ? <Icon name="check" size={18} color={theme.merged} /> : <View style={{ width: 18 }} />}
          </View>
        }
        accessibilityLabel={`${workspace.name}${pending ? `, ${pending}` : ""}`}
        onPress={() => open(workspace.id)}
      />
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: pageColor(theme) }}>
      <NavBar back={back} right={MANAGE ? <RoundButton icon="plus" label={w("settings.workspaces.manage")} onPress={() => router.push("/settings")} /> : null} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
        <LargeTitle>{t("workspaces.title")}</LargeTitle>
        <Group inset={68}>{list.map(localRow)}</Group>
        {/* Sin workspaces: el primero se crea en la computadora (Free corre en Danil Desk); en el teléfono no se pide descargar nada. */}
        {list.length ? <GroupFooter>{t("workspaces.count_note")}</GroupFooter> : <GroupFooter>{t("workspaces.empty_desk")}</GroupFooter>}
        <View style={{ height: 20 }} />
        <Group>
          {/* Regla 11: sin workspaces (Free sin máquina) no hay «Crear workspace»: solo contratar un plan. */}
          <ListRow testID={list.length ? "create-workspace" : "hire-plan"} icon={{ name: "plus", color: ICON_TILE.blue }} title={t(list.length ? "workspaces.create" : "workspaces.hire_plan")} subtitle={t("workspaces.create_subtitle")} chevron onPress={createWorkspace} />
        </Group>
        {MANAGE ? (
          <>
            <View style={{ height: 20 }} />
            <Group>
              <ListRow testID="manage-workspaces" title={w("settings.workspaces.manage")} chevron onPress={() => router.push("/settings")} />
            </Group>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Count({ count }: { count: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.count, { backgroundColor: theme.muted }]}>
      <Text style={{ color: theme.text, fontSize: TEXT.label, fontWeight: "600" }}>{count}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  right: { flexDirection: "row", alignItems: "center", gap: 10 },
  count: { minWidth: 22, height: 22, borderRadius: RADIUS_FULL, paddingHorizontal: 6, alignItems: "center", justifyContent: "center" },
});
