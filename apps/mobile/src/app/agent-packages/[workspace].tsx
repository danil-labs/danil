import { TEXT } from "@terminus/design";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { agentLabel, installedSkills, installGate } from "../../../../../packages/features/settings/src/model/agent-packages.ts";
import {
  installAgentPackage,
  loadAgentPackages,
  type InstallOutcome,
  type PackageRow,
  type PackagesView,
} from "../../../../../packages/features/settings/src/queries/agent-packages.ts";
import { useAccount } from "../../lib/account";
import type { EdgeWorkspace } from "../../lib/edge";
import { t } from "../../lib/i18n";
import { useMachines } from "../../lib/machines";
import { AgentAvatar } from "../../ui/AgentAvatar";
import { Group, GroupFooter, GroupHeader, LargeTitle, ListRow, NavBar, pageColor } from "../../ui/list";
import { useTheme } from "../../ui/theme";

const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;
/** El transporte del borde ya pone el contexto activo; la ruta solo pide uno no vacío. */
const ACTIVE_CONTEXT = "active";

type Notice = Exclude<InstallOutcome["kind"], "installed"> | null;
const NOTICE = {
  not_yet: "agent_packages.notice.not_yet",
  template_empty: "agent_packages.notice.template_empty",
  repo_not_empty: "agent_packages.notice.repo_not_empty",
  forbidden: "agent_packages.notice.forbidden",
  error: "agent_packages.notice.error",
} as const;

const agentsOf = (row: PackageRow) =>
  row.state.kind === "installed" && row.state.agents.length ? row.state.agents : row.pkg.agents.map((a) => a.name);

/**
 * Los paquetes de agentes de un workspace, por el borde (`platform/workspace-agents-v1`): qué trae
 * cada uno, si ya está instalado y, para owner o admin, instalarlo de un toque. No enciende nada.
 * Un 404 o 501 de una ruta que aún no existe se reintenta solo (regla 10).
 */
export default function AgentPackagesScreen() {
  const { workspace } = useLocalSearchParams<{ workspace: string }>();
  const { plane } = useAccount();
  const { registry } = useMachines();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const row = registry?.find((w) => w.id === workspace) as EdgeWorkspace | undefined;
  const send = plane.workspaceAgents;
  const role = row?.role ?? null;
  const [view, setView] = useState<PackagesView | null>(null);
  const [installing, setInstalling] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const turn = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const delay = useRef(FIRST_RETRY_MS);
  const later = useCallback((run: () => void) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(run, delay.current);
    delay.current = Math.min(delay.current * 2, MAX_RETRY_MS);
  }, []);

  const scope = send && workspace ? { context: ACTIVE_CONTEXT, workspace, send, groupRole: role } : null;
  const load = useCallback(async (current: number) => {
    if (!send || !workspace) return;
    const next = await loadAgentPackages({ context: ACTIVE_CONTEXT, workspace, send, groupRole: role }, async () => role)
      .catch((): PackagesView => ({ kind: "not_yet" }));
    if (current !== turn.current) return;
    setView(next);
    if (next.kind === "not_yet") later(() => void load(current));
    else delay.current = FIRST_RETRY_MS;
  }, [send, workspace, role, later]);

  useEffect(() => {
    const current = ++turn.current;
    delay.current = FIRST_RETRY_MS;
    void load(current);
    return () => {
      ++turn.current;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  const attempt = async (current: number) => {
    if (!scope) return;
    setInstalling(true);
    const outcome = await installAgentPackage(scope).catch((): InstallOutcome => ({ kind: "not_yet" }));
    if (current !== turn.current) return;
    if (outcome.kind === "not_yet") {
      setNotice("not_yet");
      later(() => void attempt(current));
      return;
    }
    setInstalling(false);
    delay.current = FIRST_RETRY_MS;
    if (outcome.kind === "installed") await load(current);
    else setNotice(outcome.kind);
  };
  const gate = installGate(role);
  const ready = view?.kind === "ready" ? view : null;

  return (
    <View style={{ flex: 1, backgroundColor: pageColor(theme) }}>
      <NavBar back={t("profile.title")} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
        <LargeTitle note={row?.name}>{t("agent_packages.title")}</LargeTitle>
        {view?.kind === "error" || view?.kind === "forbidden" ? <GroupFooter>{t("agent_packages.load_error")}</GroupFooter> : null}
        {!ready && view?.kind === "not_yet" ? <GroupFooter>{t("agent_packages.checking_later")}</GroupFooter> : null}
        {(ready?.rows ?? []).map((pkgRow) => {
          const installed = pkgRow.state.kind === "installed";
          const version = pkgRow.state.kind === "installed" ? pkgRow.state.version : null;
          const shared = installed ? installedSkills(pkgRow.paths) : [...pkgRow.pkg.skills];
          return (
            <View key={pkgRow.pkg.name} testID={`agent-package-${pkgRow.pkg.name}`}>
              <GroupHeader>{pkgRow.pkg.title}</GroupHeader>
              <Group>
                <ListRow
                  testID="agent-package-state"
                  icon={{ name: "package", color: installed ? theme.success : theme.textMuted }}
                  title={installed ? t("agent_packages.installed") : t("agent_packages.not_installed")}
                  value={version ? `v${version}` : undefined}
                  subtitle={pkgRow.pkg.description}
                />
                {installed ? null : (
                  <ListRow
                    testID="agent-package-install"
                    title={installing ? t("agent_packages.installing") : t("agent_packages.install")}
                    disabled={!gate.allowed || installing}
                    onPress={gate.allowed && !installing ? () => { setNotice(null); void attempt(turn.current); } : undefined}
                  />
                )}
              </Group>
              {!installed && !gate.allowed ? <GroupFooter>{t(`agent_packages.reason.${gate.reason}`)}</GroupFooter> : null}
              {!installed && notice ? <GroupFooter>{t(NOTICE[notice])}</GroupFooter> : null}
              <Group inset={56}>
                {agentsOf(pkgRow).map((name) => {
                  const skills = installed ? installedSkills(pkgRow.paths, name) : pkgRow.pkg.agents.find((a) => a.name === name)?.skills ?? [];
                  const description = ready?.descriptions[name];
                  return (
                    <ListRow
                      key={name}
                      testID={`agent-package-agent-${name}`}
                      left={<AgentAvatar name={name} size={28} />}
                      title={`${agentLabel(pkgRow.pkg, name)} · @${name}`}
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
