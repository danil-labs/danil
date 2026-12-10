import { disconnectGithub, githubAuthorize, githubInstallations, githubStatus, type GithubAnswer, type GithubInstallations, type GithubStatus } from "../../../../../packages/platform-client/src/github.ts";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Linking, Platform, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccount } from "../../lib/account";
import { cooldown } from "../../lib/focusGate";
import { foreground, onReturn } from "../../lib/foreground";
import { deleteMobileGithubCache, readMobileGithubCache, writeMobileGithubCache } from "../../lib/githubCache";
import { t } from "../../lib/i18n";
import { useMachines } from "../../lib/machines";
import { COMPUTERS } from "../../lib/computersEndpoint";
import { Group, GroupHeader, LargeTitle, ListRow, NavBar, pageColor } from "../../ui/list";
import { useTheme } from "../../ui/theme";

export default function GithubScreen() {
  const { workspace } = useLocalSearchParams<{ workspace: string }>();
  const { getToken } = useAccount();
  const { registry } = useMachines();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const source = useMemo(() => ({ endpoint: COMPUTERS, getToken }), [getToken]);
  const initial = workspace ? readMobileGithubCache(workspace) : null;
  const [status, setStatus] = useState<GithubStatus | null>(() => initial?.status ?? null);
  const [installs, setInstalls] = useState<GithubInstallations | null>(() => initial?.installs ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const request = useRef(0);
  const connectedRef = useRef(!!initial?.status.connected);
  connectedRef.current = !!status?.connected;
  const value = useCallback(<T,>(answer: GithubAnswer<T>): T => {
    if (answer.kind === "ok") return answer.value;
    throw new Error(answer.kind === "unauthorized" ? "unauthorized" : answer.code ?? "failed");
  }, []);
  const load = useCallback(async () => {
    if (!workspace) return;
    const turn = ++request.current;
    try {
      let next: GithubStatus;
      let listed: GithubInstallations | null;
      if (connectedRef.current) {
        const [statusAnswer, installsAnswer] = await Promise.all([
          githubStatus(source),
          githubInstallations(source),
        ]);
        next = value(statusAnswer);
        listed = next.connected ? value(installsAnswer) : null;
      } else {
        next = value(await githubStatus(source));
        listed = next.connected ? value(await githubInstallations(source)) : null;
      }
      if (turn !== request.current) return;
      setStatus(next); setInstalls(listed); setError(null);
      writeMobileGithubCache(workspace, { status: next, installs: listed });
      if (next.connected && next.status !== "reauthorize") setWaiting(false);
    } catch (e) {
      if (turn === request.current) {
        const unauthorized = e instanceof Error && e.message === "unauthorized";
        if (unauthorized) deleteMobileGithubCache(workspace);
        setError(unauthorized ? t("github.signed_out") : t("github.error"));
      }
    }
  }, [source, value, workspace]);
  useEffect(() => {
    const cached = workspace ? readMobileGithubCache(workspace) : null;
    setStatus(cached?.status ?? null);
    setInstalls(cached?.installs ?? null);
    connectedRef.current = !!cached?.status.connected;
    void load();
    // AppState + focus + visibilitychange llegan juntos al volver del OAuth: una sola carga por ventana corta.
    const gate = cooldown(1_500);
    const off = onReturn(() => { if (gate.hit()) void load(); });
    return () => { ++request.current; off(); };
  }, [load, workspace]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (foreground()) void load(); }, 3000);
    const deadline = setTimeout(() => setWaiting(false), 5 * 60 * 1000);
    return () => { clearInterval(timer); clearTimeout(deadline); };
  }, [waiting, load]);
  const run = async (action: () => Promise<void>) => {
    ++request.current;
    setBusy(true); setError(null);
    try { await action(); } catch (e) { setError(e instanceof Error && e.message === "unauthorized" ? t("github.signed_out") : t("github.error")); }
    finally { setBusy(false); }
  };
  const open = async (url: string) => { await Linking.openURL(url); };
  const connect = () => void run(async () => {
    const result = value(await githubAuthorize(source));
    setWaiting(true);
    await open(result.url);
  });
  const disconnect = () => {
    const perform = () => void run(async () => { value(await disconnectGithub(source)); connectedRef.current = false; if (workspace) deleteMobileGithubCache(workspace); setWaiting(false); await load(); });
    if (Platform.OS === "web") { if (window.confirm(t("github.disconnect_confirm"))) perform(); }
    else Alert.alert(t("github.disconnect"), t("github.disconnect_confirm"), [{ text: t("github.cancel"), style: "cancel" }, { text: t("github.disconnect"), style: "destructive", onPress: perform }]);
  };
  const account = status?.connected ? status : null;
  const installUrl = installs?.install_url ?? status?.install_url;
  return <View style={{ flex: 1, backgroundColor: pageColor(theme) }}>
    <NavBar back={t("github.title")} />
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
      <LargeTitle>{t("github.title")}</LargeTitle>
      <Text style={{ color: theme.textMuted, marginHorizontal: 20, marginBottom: 12 }}>{registry?.find(w => w.id === workspace)?.name}</Text>
      <Group>
        {account ? <ListRow title={t("github.connected", { login: account.login ?? "" })} subtitle={account.status === "reauthorize" ? t("github.reauthorize") : undefined} /> : null}
        {status && (!account || account.status === "reauthorize") ? <ListRow testID="github-connect" title={account ? t("github.reconnect") : t("github.connect")} disabled={busy} onPress={connect} /> : null}
        {waiting ? <ListRow title={t("github.waiting")} /> : null}
        <ListRow testID="github-refresh" title={t("github.refresh")} disabled={busy} onPress={() => void run(load)} />
        {account ? <ListRow testID="github-disconnect" title={t("github.disconnect")} destructive disabled={busy} onPress={disconnect} /> : null}
      </Group>
      {error ? <Text accessibilityRole="alert" style={{ color: theme.error, marginHorizontal: 20, marginTop: 12 }}>{error}</Text> : null}
      {account && installs ? <>
        <GroupHeader>{t("github.accounts")}</GroupHeader>
        <Text style={{ color: theme.textMuted, marginHorizontal: 20, marginBottom: 8 }}>{t("github.accounts_help")}</Text>
        <Group>
          {installs.installations.map(i => {
            const change = i.html_url;
            return <ListRow key={i.key} testID={`github-installation-${i.key}`} title={i.account.login} chevron={!!change} disabled={busy || !change} onPress={change ? () => void run(() => open(change)) : undefined} />;
          })}
          {installs.installations.length === 0 ? <ListRow title={t("github.empty")} /> : null}
          {installUrl ? <ListRow title={t("github.install")} chevron disabled={busy} onPress={() => void run(() => open(installUrl))} /> : null}
        </Group>
      </> : null}
    </ScrollView>
  </View>;
}
