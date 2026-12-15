import "../../../../ui/src/locales/settingsPhrases";
import { createMemo, createSignal, For, Show } from "solid-js";
import { capabilities } from "../../../../host/src/platform";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { SettingsBlock, SettingsPanel, SettingsRow, SettingsSection } from "../../../../ui/src/SettingsLayout";
import { resolveAccountGroup } from "../model/account-plan";
import type { AccountProfile, AccountProfileSource } from "../../../../ui/src/lib/account-profile";
import type { SesionesDeAjustes } from "../model/sessions-port";
import { AccountAvatar, createAccountIdentity } from "./AccountIdentity";
import AccountPlan from "./AccountPlan";

/**
 * Pantalla unificada de Configuración → Cuenta (Desk y Web).
 * Muestra la sesión iniciada con «Cerrar sesión» (o acceso para iniciar sesión
 * cuando no hay sesión en Desk) y el bloque de Plan solo para `admin` / `owner`.
 */
export default function SessionAccounts(props: {
  workspace: string | null;
  context?: string | null;
  sesiones: SesionesDeAjustes;
}) {
  const rail = props.sesiones.sessionRailState;

  const groups = () => rail()?.groups() ?? [];
  const activeGroup = createMemo(
    () => resolveAccountGroup(groups(), { workspace: props.workspace, context: props.context ?? null }) ?? groups()[0] ?? null,
  );
  const deskAccounts = createMemo(() => {
    const seen = new Set<string>();
    const list: { email: string | null; family: string; orgs: string[] }[] = [];
    for (const g of groups()) {
      const key = `${g.family}::${g.email ?? ""}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push({ email: g.email, family: g.family, orgs: [g.org_name ?? g.org] });
      } else {
        const existing = list.find((item) => `${item.family}::${item.email ?? ""}` === key);
        const orgLabel = g.org_name ?? g.org;
        if (existing && !existing.orgs.includes(orgLabel)) existing.orgs.push(orgLabel);
      }
    }
    return list;
  });

  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const run = async (action: () => Promise<unknown> | unknown) => {
    if (busy()) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(
        (cause as { detail?: string } | null)?.detail === "too_many_contexts"
          ? "danil.error.too_many_contexts"
          : "shell.workspaces.sessions_failed",
      );
    } finally {
      setBusy(false);
    }
  };

  const signOutAccount = (email: string | null, family: string) =>
    run(async () => {
      await rail()?.sessions.closeEmail(email, family);
    });

  const signInDesk = () =>
    run(async () => {
      await rail()?.sessions.addAccount();
    });

  const webProfileSource = () => capabilities().accountProfile;
  const signedIn = createMemo(() =>
    capabilities().nativeWindow
      ? Boolean(activeGroup())
      : Boolean(webProfileSource() || capabilities().webAccounts?.current || activeGroup()),
  );

  return (
    <SettingsPanel data-session-accounts="">
      <SettingsSection title={t("settings.account.session_title")} data-account-session="">
        <Show
          when={capabilities().nativeWindow}
          fallback={
            <WebSessionRow
              source={webProfileSource()}
              busy={busy()}
              onSignOut={() => void run(() => capabilities().webAccounts?.signOut())}
            />
          }
        >
          <Show
            when={deskAccounts().length > 0}
            fallback={
              <SettingsRow label={t("danil.accounts.empty")}>
                <Show when={rail()?.sessions.addAccount}>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy()}
                    onClick={() => void signInDesk()}
                    data-account-sign-in=""
                  >
                    {t("danil.account.sign_in")}
                  </Button>
                </Show>
              </SettingsRow>
            }
          >
            <For each={deskAccounts()}>
              {(account) => (
                <SettingsRow
                  label={
                    <span class="truncate" data-account-email="">
                      {account.email ?? t("danil.account.your_account")}
                    </span>
                  }
                >
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy()}
                    onClick={() => void signOutAccount(account.email, account.family)}
                    data-account-sign-out=""
                  >
                    {t("danil.account.sign_out")}
                  </Button>
                </SettingsRow>
              )}
            </For>
            <Show when={rail()?.sessions.addAccount}>
              <SettingsRow label={t("settings.account.add_other_user")}>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy()}
                  onClick={() => void signInDesk()}
                  data-account-add-other-user=""
                >
                  {t("danil.account.sign_in")}
                </Button>
              </SettingsRow>
            </Show>
            <SettingsBlock>
              <p class="m-0 text-caption text-neutral-500" data-account-multi-user-boundary="">
                {t("settings.account.multi_user_boundary")}
              </p>
              <p class="m-0 mt-1 text-caption text-neutral-500" data-account-remove-master-warning="">
                {t("settings.account.remove_master_warning")}
              </p>
            </SettingsBlock>
          </Show>
        </Show>
        <Show when={error()}>
          {(key) => (
            <SettingsBlock>
              <p role="alert" class="m-0 text-caption text-error-strong">
                {t(key())}
              </p>
            </SettingsBlock>
          )}
        </Show>
      </SettingsSection>
      <AccountPlan
        workspace={props.workspace}
        context={props.context}
        sesiones={props.sesiones}
        signedIn={signedIn()}
      />
    </SettingsPanel>
  );
}

function WebSessionRow(props: {
  source?: AccountProfileSource;
  busy: boolean;
  onSignOut: () => void;
}) {
  const identity = props.source ? createAccountIdentity(props.source) : null;
  const current = () => capabilities().webAccounts?.current;
  const profile = (): AccountProfile | null => {
    const loaded = identity?.profile();
    if (loaded) return loaded;
    const web = current();
    if (!web) return null;
    return { name: web.name, email: web.email, photo: null, source: null };
  };
  const displayName = () => profile()?.name || profile()?.email || t("danil.account.your_account");
  const secondaryEmail = () => (profile()?.name && profile()?.email ? profile()!.email : null);
  const canSignOut = () => Boolean(capabilities().webAccounts?.signOut);

  return (
    <div class="flex min-w-0 items-center justify-between gap-3 py-3.5" data-account-identity={profile()?.photo ? "photo" : "initials"}>
      <div class="flex min-w-0 flex-1 items-center gap-3">
        <AccountAvatar profile={profile()} class="size-10 text-sm" />
        <div class="grid min-w-0 flex-1 gap-[2px]">
          <div class="min-w-0 truncate text-sm font-semibold text-neutral-950" data-account-name="">
            {displayName()}
          </div>
          <Show when={secondaryEmail()}>
            {(email) => (
              <div class="min-w-0 truncate text-ui text-neutral-500" data-account-email="">
                {email()}
              </div>
            )}
          </Show>
        </div>
      </div>
      <Show when={canSignOut()}>
        <Button
          size="sm"
          variant="secondary"
          disabled={props.busy}
          onClick={() => props.onSignOut()}
          data-account-sign-out=""
        >
          {t("danil.account.sign_out")}
        </Button>
      </Show>
    </div>
  );
}
