import {
  disconnectGithub,
  disconnectGithubAccount,
  getWorkspaceGithubBinding,
  GITHUB_ACCOUNT_REQUIRED,
  GITHUB_TOKEN_QUOTA_REACHED,
  GITHUB_WORKSPACE_BLOCKED,
  githubAccountArrived,
  githubAuthorize,
  githubHasInstallations,
  githubInstallations,
  githubStatus,
  githubWorkspaceBody,
  githubWorkspaceChoice,
  listGithubAccounts,
  setDefaultGithubAccount,
  setWorkspaceGithubBinding,
  type GithubAccount,
  type GithubAccountList,
  type GithubAnswer,
  type GithubInstallations,
  type GithubStatus,
  type GithubWorkspaceBinding,
} from "../../../../../packages/platform-client/src/github.ts";
import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Linking, Platform, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccount } from "../../lib/account";
import { cooldown } from "../../lib/focusGate";
import { foreground, onReturn } from "../../lib/foreground";
import {
  deleteMobileGithubCacheForOrg,
  readMobileGithubCache,
  writeMobileGithubCache,
} from "../../lib/githubCache";
import { t } from "../../lib/i18n";
import { useMachines } from "../../lib/machines";
import { COMPUTERS } from "../../lib/computersEndpoint";
import { Group, GroupHeader, LargeTitle, ListRow, NavBar, pageColor } from "../../ui/list";
import { useTheme } from "../../ui/theme";

export default function GithubScreen() {
  const { workspace } = useLocalSearchParams<{ workspace: string }>();
  const { getToken, plane, organizations, session } = useAccount();
  const { registry } = useMachines();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const personId = session?.user.id ?? null;
  const workspaceRow = useMemo(() => registry?.find((w) => w.id === workspace) ?? null, [registry, workspace]);
  /** El workspace en la cuenta (`/v1/workspaces`), que es el que asigna su cuenta de GitHub; sin él no hay selector. */
  const accountWorkspace = workspaceRow?.account_id ?? null;
  const activeOrgId = organizations?.state.kind === "ready" ? organizations.state.active : null;
  const orgId = workspaceRow?.organization_id ?? activeOrgId ?? null;
  const orgName = useMemo(() => {
    if (!orgId || organizations?.state.kind !== "ready") return null;
    return organizations.state.items.find((o) => o.id === orgId)?.name?.trim() || null;
  }, [orgId, organizations]);
  const source = useMemo(
    () => (plane.githubSource ? plane.githubSource(orgId) : { endpoint: COMPUTERS, getToken }),
    [plane, orgId, getToken],
  );
  const initial = personId && workspace && orgId ? readMobileGithubCache(personId, orgId, workspace) : null;
  const [status, setStatus] = useState<GithubStatus | null>(() => initial?.status ?? null);
  const [installs, setInstalls] = useState<GithubInstallations | null>(() => initial?.installs ?? null);
  const [accounts, setAccounts] = useState<GithubAccountList | null>(() => initial?.accounts ?? null);
  const [binding, setBinding] = useState<GithubWorkspaceBinding | null>(() => initial?.binding ?? null);
  const [selected, setSelected] = useState<string | null>(null);
  /** Las cuentas antes de «Conectar otra cuenta»: la espera termina cuando aparece una nueva. */
  const arrivingFrom = useRef<GithubAccount[] | null>(null);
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
  const describeError = useCallback((e: unknown) => {
    const code = e instanceof Error ? e.message : null;
    if (code === "unauthorized") return t("github.signed_out");
    if (code === GITHUB_TOKEN_QUOTA_REACHED) return t("github.quota_reached");
    if (code === GITHUB_WORKSPACE_BLOCKED) return t("github.workspace_blocked");
    if (code === GITHUB_ACCOUNT_REQUIRED) return t("github.account_required");
    return t("github.error");
  }, []);
  const load = useCallback(async () => {
    if (!workspace) return;
    const turn = ++request.current;
    try {
      // El pool y la cuenta del workspace: un borde que aún no los sirve deja la conexión única (`null`).
      const [statusAnswer, poolAnswer, bindingAnswer] = await Promise.all([
        githubStatus(source),
        listGithubAccounts(source),
        accountWorkspace ? getWorkspaceGithubBinding(source, accountWorkspace) : Promise.resolve(null),
      ]);
      const next = value(statusAnswer);
      if (poolAnswer.kind === "unauthorized") throw new Error("unauthorized");
      const pool = poolAnswer.kind === "ok" ? poolAnswer.value : null;
      const bound = pool && bindingAnswer?.kind === "ok" ? bindingAnswer.value : null;
      // Una cuenta OAuth App no tiene instalaciones: ni se piden ni se ofrece instalar.
      const listed = next.connected && githubHasInstallations(pool, next.login) ? value(await githubInstallations(source)) : null;
      if (turn !== request.current) return;
      const resolvedOrg = orgId ?? next.organization_id ?? null;
      if (orgId && next.organization_id && next.organization_id !== orgId) return;
      setStatus(next); setInstalls(listed); setAccounts(pool); setBinding(bound); setError(null);
      if (personId && resolvedOrg) writeMobileGithubCache(personId, resolvedOrg, workspace, { status: next, installs: listed, accounts: pool, binding: bound });
      const before = arrivingFrom.current;
      if (before ? githubAccountArrived(before, pool?.accounts ?? []) : next.connected && next.status !== "reauthorize") {
        arrivingFrom.current = null;
        setWaiting(false);
      }
    } catch (e) {
      if (turn === request.current) {
        const unauthorized = e instanceof Error && e.message === "unauthorized";
        if (unauthorized && personId && orgId) deleteMobileGithubCacheForOrg(personId, orgId);
        setError(describeError(e));
      }
    }
  }, [source, value, workspace, accountWorkspace, personId, orgId, describeError]);
  useEffect(() => {
    const cached = personId && workspace && orgId ? readMobileGithubCache(personId, orgId, workspace) : null;
    setStatus(cached?.status ?? null);
    setInstalls(cached?.installs ?? null);
    setAccounts(cached?.accounts ?? null);
    setBinding(cached?.binding ?? null);
    setSelected(null);
    setError(null);
    connectedRef.current = !!cached?.status.connected;
    void load();
    // AppState + focus + visibilitychange llegan juntos al volver del OAuth: una sola carga por ventana corta.
    const gate = cooldown(1_500);
    const off = onReturn(() => { if (gate.hit()) void load(); });
    return () => { ++request.current; off(); };
  }, [load, personId, workspace, orgId]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (foreground()) void load(); }, 3000);
    const deadline = setTimeout(() => setWaiting(false), 5 * 60 * 1000);
    return () => { clearInterval(timer); clearTimeout(deadline); };
  }, [waiting, load]);
  const run = async (action: () => Promise<void>) => {
    ++request.current;
    setBusy(true); setError(null);
    try { await action(); } catch (e) {
      if (e instanceof Error && e.message === "unauthorized" && personId && orgId) {
        deleteMobileGithubCacheForOrg(personId, orgId);
      }
      setError(describeError(e));
    }
    finally { setBusy(false); }
  };
  const open = async (url: string) => { await Linking.openURL(url); };
  const connect = () => void run(async () => {
    arrivingFrom.current = pool.length > 0 ? pool : null;
    const result = value(await githubAuthorize(source));
    setWaiting(true);
    await open(result.url);
  });
  const disconnect = () => {
    const confirmText = orgName ? t("github.disconnect_org_confirm", { org: orgName }) : t("github.disconnect_confirm");
    const perform = () => void run(async () => {
      value(await disconnectGithub(source));
      connectedRef.current = false;
      const targetOrg = orgId ?? status?.organization_id ?? null;
      if (personId && targetOrg) deleteMobileGithubCacheForOrg(personId, targetOrg);
      setWaiting(false);
      await load();
    });
    if (Platform.OS === "web") { if (window.confirm(confirmText)) perform(); }
    else Alert.alert(t("github.disconnect"), confirmText, [{ text: t("github.cancel"), style: "cancel" }, { text: t("github.disconnect"), style: "destructive", onPress: perform }]);
  };
  const pool = accounts?.accounts ?? [];
  const makeDefault = (a: GithubAccount) => void run(async () => {
    value(await setDefaultGithubAccount(source, a.credential_id));
    setSelected(null);
    await load();
  });
  const removeAccount = (a: GithubAccount) => {
    const confirmText = t("github.disconnect_account_confirm", { login: a.login });
    const perform = () => void run(async () => {
      value(await disconnectGithubAccount(source, a.credential_id));
      setSelected(null);
      await load();
    });
    if (Platform.OS === "web") { if (window.confirm(confirmText)) perform(); }
    else Alert.alert(t("github.disconnect"), confirmText, [{ text: t("github.cancel"), style: "cancel" }, { text: t("github.disconnect"), style: "destructive", onPress: perform }]);
  };
  const choose = (choice: string) => void run(async () => {
    if (!accountWorkspace) return;
    setBinding(value(await setWorkspaceGithubBinding(source, accountWorkspace, githubWorkspaceBody(choice))));
  });
  const account = status?.connected ? status : null;
  const installUrl = installs?.install_url ?? status?.install_url;
  const quotaSource = status?.github_user_connections ?? accounts?.github_user_connections ?? null;
  const quotaWarning = quotaSource?.warning ? quotaSource : null;
  const defaultAccount = pool.find((a) => a.is_default) ?? null;
  const choice = binding ? githubWorkspaceChoice(binding) : null;
  const scopeLabel = [orgName, workspaceRow?.name].filter(Boolean).join(" · ");
  return <View style={{ flex: 1, backgroundColor: pageColor(theme) }}>
    <NavBar back={t("github.title")} />
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}>
      <LargeTitle>{t("github.title")}</LargeTitle>
      {scopeLabel ? <Text style={{ color: theme.textMuted, marginHorizontal: 20, marginBottom: 12 }}>{scopeLabel}</Text> : null}
      {pool.length > 0 ? <>
        <GroupHeader>{t("github.org_accounts")}</GroupHeader>
        <Group>
          {pool.map((a) => <View key={a.credential_id}>
            <ListRow
              testID={`github-account-${a.login}`}
              title={`@${a.login}`}
              subtitle={a.status === "reauthorize" ? t("github.reauthorize") : a.is_default ? t("github.default") : undefined}
              chevron
              disabled={busy}
              onPress={() => setSelected(selected === a.credential_id ? null : a.credential_id)}
            />
            {selected === a.credential_id ? <>
              {a.status === "reauthorize" ? <ListRow title={t("github.reconnect")} disabled={busy} onPress={connect} /> : null}
              {!a.is_default ? <ListRow testID="github-make-default" title={t("github.make_default")} disabled={busy} onPress={() => makeDefault(a)} /> : null}
              <ListRow testID="github-account-disconnect" title={t("github.disconnect")} destructive disabled={busy} onPress={() => removeAccount(a)} />
            </> : null}
          </View>)}
          <ListRow testID="github-connect-another" title={t("github.connect_another")} disabled={busy} onPress={connect} />
          {waiting ? <ListRow title={t("github.waiting")} /> : null}
        </Group>
        {binding && choice ? <>
          <GroupHeader>{t("github.workspace_account")}</GroupHeader>
          <Group>
            <ListRow testID="github-binding-default" title={defaultAccount ? t("github.workspace_default", { login: defaultAccount.login }) : t("github.default")} value={choice === "default" ? "✓" : undefined} disabled={busy} onPress={() => choose("default")} />
            {pool.map((a) => <ListRow key={a.credential_id} testID={`github-binding-${a.login}`} title={`@${a.login}`} value={choice === a.credential_id ? "✓" : undefined} disabled={busy} onPress={() => choose(a.credential_id)} />)}
            <ListRow testID="github-binding-none" title={t("github.workspace_none")} value={choice === "none" ? "✓" : undefined} disabled={busy} onPress={() => choose("none")} />
          </Group>
        </> : null}
      </> : <Group>
        {account ? (
          <ListRow
            title={t("github.connected", { login: account.login ?? "" })}
            subtitle={account.status === "reauthorize" ? t("github.reauthorize") : undefined}
          />
        ) : null}
        {status && (!account || account.status === "reauthorize") ? <ListRow testID="github-connect" title={account ? t("github.reconnect") : t("github.connect")} disabled={busy} onPress={connect} /> : null}
        {waiting ? <ListRow title={t("github.waiting")} /> : null}
        <ListRow testID="github-refresh" title={t("github.refresh")} disabled={busy} onPress={() => void run(load)} />
        {account ? <ListRow testID="github-disconnect" title={t("github.disconnect")} destructive disabled={busy} onPress={disconnect} /> : null}
      </Group>}
      {quotaWarning ? (
        <Text testID="github-quota-warning" style={{ color: theme.warningStrong, marginHorizontal: 20, marginTop: 12 }}>
          {t("github.quota_warning", { active: quotaWarning.active, limit: quotaWarning.limit })}
        </Text>
      ) : null}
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
