import { TEXT } from "@terminus/design";
import { Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  agentLabelKey,
  agentPackagesController,
  agentsOf,
  installedSkills,
  installGate,
  packageTextKey,
  sharedSkills,
  versionOf,
  type AgentPackage,
  type InstallNotice,
} from "../../../../../packages/features/settings/src/agent-packages.ts";
import { useAccount } from "../../lib/account";
import { hasKey, t } from "../../lib/i18n";
import { useMachines } from "../../lib/machines";
import { AgentAvatar } from "../../ui/AgentAvatar";
import { Group, GroupFooter, GroupHeader, LargeTitle, ListRow, NavBar, pageColor } from "../../ui/list";
import { useTheme } from "../../ui/theme";

/** El transporte del borde ya pone el contexto activo; la ruta solo pide uno no vacío. */
const ACTIVE_CONTEXT = "active";

const NOTICE = {
  not_yet: "agent_packages.notice.not_yet",
  retry_exhausted: "agent_packages.notice.retry_exhausted",
  template_empty: "agent_packages.notice.template_empty",
  manifest_broken: "agent_packages.notice.manifest_broken",
  forbidden: "agent_packages.notice.forbidden",
  error: "agent_packages.notice.error",
} as const satisfies Record<NonNullable<InstallNotice>, string>;

/** Un texto del catálogo de paquetes; uno que el teléfono no conoce va con `fallback`. */
const catalogText = (key: string | null, fallback: string) => (key && hasKey(key) ? t(key) : fallback);
const title = (pkg: AgentPackage) => catalogText(packageTextKey(pkg, "title"), pkg.name);
const agentName = (pkg: AgentPackage, name: string) => catalogText(agentLabelKey(pkg, name), name);

/**
 * Los paquetes de agentes de un workspace, por el borde (`platform/workspace-agents-v1`): qué trae
 * cada uno, si ya está instalado y, para owner o admin, instalarlo de un toque. No enciende nada.
 * El estado y los reintentos son los de la ventana (`agentPackagesController`). Esta pantalla ya
 * es el detalle del paquete, así que lee las descripciones de sus agentes al abrirse.
 */
export default function AgentPackagesScreen() {
  const { workspace } = useLocalSearchParams<{ workspace: string }>();
  const { plane } = useAccount();
  const { registry } = useMachines();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const row = registry?.find((w) => w.id === workspace);
  const send = plane.workspaceAgents;
  // Sin registro todavía, el rol se está leyendo (`undefined`): el botón espera sin motivo.
  const role = registry === null ? undefined : row?.role ?? null;
  const controller = useMemo(() => agentPackagesController(), []);
  useEffect(() => () => controller.dispose(), [controller]);
  useEffect(() => {
    controller.setScope(send && workspace ? { context: ACTIVE_CONTEXT, workspace, send, role } : null);
  }, [controller, send, workspace, role]);
  const state = useSyncExternalStore(controller.subscribe, controller.get, controller.get);
  const { view, installing, notice, descriptions } = state;
  const ready = view?.kind === "ready" ? view : null;
  useEffect(() => {
    if (ready) void controller.describe(ready.rows);
  }, [controller, ready]);
  const gate = installGate(state.role);

  return (
    <View style={{ flex: 1, backgroundColor: pageColor(theme) }}>
      <Stack.Screen options={{ title: t("agent_packages.open", { name: row?.name ?? workspace ?? "" }) }} />
      <NavBar back={t("profile.title")} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
        <LargeTitle note={row?.name}>{t("agent_packages.title")}</LargeTitle>
        {view === null ? <GroupFooter>{t("agent_packages.loading")}</GroupFooter> : null}
        {view?.kind === "forbidden" ? <GroupFooter>{t("agent_packages.load_forbidden")}</GroupFooter> : null}
        {view?.kind === "error" ? <GroupFooter>{t("agent_packages.load_error")}</GroupFooter> : null}
        {view?.kind === "not_yet" ? <GroupFooter>{t("agent_packages.checking_later")}</GroupFooter> : null}
        {(ready?.rows ?? []).map((pkgRow) => {
          const installed = pkgRow.state.kind === "installed";
          const version = versionOf(pkgRow);
          const shared = sharedSkills(pkgRow);
          return (
            <View key={pkgRow.pkg.name} testID={`agent-package-${pkgRow.pkg.name}`}>
              <GroupHeader>{title(pkgRow.pkg)}</GroupHeader>
              <Group>
                <ListRow
                  testID="agent-package-state"
                  icon={{ name: "package", color: installed ? theme.success : theme.textMuted }}
                  title={installed ? t("agent_packages.installed") : t("agent_packages.not_installed")}
                  value={version ? `v${version}` : undefined}
                  subtitle={catalogText(packageTextKey(pkgRow.pkg, "description"), "")}
                />
                {installed ? null : (
                  <ListRow
                    testID="agent-package-install"
                    title={installing ? t("agent_packages.installing") : notice === "retry_exhausted" ? t("agent_packages.retry") : t("agent_packages.install")}
                    disabled={!gate.allowed || installing}
                    onPress={gate.allowed && !installing ? () => controller.install() : undefined}
                  />
                )}
              </Group>
              {!installed && !gate.allowed && gate.reason !== "role_pending" ? <GroupFooter>{t(`agent_packages.reason.${gate.reason}`)}</GroupFooter> : null}
              {!installed && notice ? <GroupFooter>{t(NOTICE[notice])}</GroupFooter> : null}
              <Group inset={56}>
                {agentsOf(pkgRow).map((name) => {
                  const skills = installed ? installedSkills(pkgRow.paths, name) : [];
                  const description = descriptions[name];
                  return (
                    <ListRow
                      key={name}
                      testID={`agent-package-agent-${name}`}
                      left={<AgentAvatar name={name} size={28} pkg={pkgRow.pkg.name} />}
                      title={`${agentName(pkgRow.pkg, name)} · @${name}`}
                      subtitle={
                        <Text numberOfLines={3} style={[styles.caption, { color: theme.textMuted }]}>
                          {[description, skills.length ? skills.join(", ") : null].filter(Boolean).join("\n")}
                        </Text>
                      }
                    />
                  );
                })}
              </Group>
              {shared.length ? <GroupFooter>{t("agent_packages.shared_skills", { skills: shared.join(", ") })}</GroupFooter> : null}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  caption: { fontSize: TEXT.ui },
});
