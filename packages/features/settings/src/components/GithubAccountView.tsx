import CloudOff from "lucide-solid/icons/cloud-off";
import ExternalIcon from "lucide-solid/icons/external-link";
import Lock from "lucide-solid/icons/lock";
import Plus from "lucide-solid/icons/plus";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { For, Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { Callout } from "../../../../ui/src/Callout";
import { Spinner } from "../../../../ui/src/Spinner";
import { statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { MarcaGitHost } from "../../../../ui/src/icons";
import { Skeleton } from "../../../../ui/src/Skeleton";
import { SettingsBlock, SettingsRow } from "../../../../ui/src/SettingsLayout";
import { githubHasInstallations } from "../../../../platform-client/src/github.ts";
import { createConexionDeGithub } from "./GithubAccountConnection";
import { GithubAccountsList } from "./GithubAccountsList";
import { createCuentasDeGithub } from "./GithubAccountsPool";
import { GitAvatar, createPartesDeGithub } from "./GithubAccountParts";
import { PLANS_URL, type GithubAccountState } from "./GithubAccountTypes";

export default function GithubAccount(props: {
  scope: string;
  personId?: string | null;
  organizationId?: string | null;
  organizationName?: string | null;
  /** El workspace de la cuenta (`/v1/workspaces`) y el contexto de su organización, para la cuenta del workspace. */
  workspaceId?: string | null;
  contextId?: string | null;
  onState: (state: GithubAccountState) => void;
}) {
  // Al cambiar la predeterminada o quitar una cuenta, el estado y las instalaciones se vuelven a leer.
  const pool = createCuentasDeGithub(props, () => void conexion.check());
  const conexion = createConexionDeGithub(props, { wantsInstallations: pool.wantsInstallations });
  const {
    mode, waiting, openUrl, finishWaiting, session, connected, disconnected, busy, connect, check,
    license, quotaReached, quotaWarning, organizationId,
    unavailable, unavailableDesc, account, adoptNotice, reauthorize, installs, scopeOf, changeUrl, installUrl, failure,
  } = conexion;
  const { AccountMenu } = createPartesDeGithub(conexion);
  const blocked = () => license() || unavailable();
  const orgs = () => installs()?.installations ?? [];
  /** Las instalaciones y «Agregar organización» solo existen en la GitHub App legada; una cuenta OAuth App no las tiene. */
  const legacyApp = () => !pool.ready() || githubHasInstallations(pool.list(), account()?.login ?? null);
  const quota = () => {
    const q = pool.list()?.github_user_connections;
    return quotaWarning() ?? (q?.warning ? q : null);
  };

  /** Agregar es instalar la App en otra organización: no depende del token, también vale mientras pide reconectar. */
  const AddOrganization = (p: { primary?: boolean }) => (
    <Show when={installUrl()}>
      {(url) => (
        <Button
          variant={p.primary ? "primary" : "secondary"}
          size="sm"
          data-github-add-organization=""
          disabled={busy() !== null}
          onClick={() => void openUrl(url())}
        >
          <Plus size={14} aria-hidden />
          {t("providers.github.account.add")}
        </Button>
      )}
    </Show>
  );

  return (
    <div data-github-account={mode()} data-github-org={organizationId() ?? ""} class="contents">
      <Show when={waiting()}>
        {(url) => (
          <SettingsRow
            lead={<span class="grid size-9 shrink-0 place-items-center rounded-full bg-surface-muted"><Spinner size={16} class="text-neutral-700" /></span>}
            label={<span class="font-semibold">{t("providers.github.account.waiting")}</span>}
            description={t("providers.github.account.waiting_desc")}
          >
            <Button variant="ghost" size="sm" onClick={finishWaiting}>
              {t("providers.github.account.cancel")}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void openUrl(url())}>
              {t("providers.github.account.open_github")}
              <ExternalIcon size={13} aria-hidden />
            </Button>
          </SettingsRow>
        )}
      </Show>

      {/* Sin sesión en Danil: iniciar sesión para conectar GitHub en la cuenta. */}
      <Show when={mode() === "account" && session() === false && !waiting()}>
        <SettingsRow
          data-github-sign-in=""
          label={<span class="font-semibold">{t("providers.github.account.sign_in_title")}</span>}
          description={t("providers.github.account.sign_in_desc")}
        >
          <Button
            size="sm"
            type="button"
            onClick={() => window.dispatchEvent(new window.CustomEvent("harness:open-settings", { detail: "cuenta-danil" }))}
          >
            {t("providers.github.account.sign_in_action")}
          </Button>
        </SettingsRow>
      </Show>

      {/* Sin conectar: un solo botón principal, y una línea que dice qué pasa al pulsarlo. */}
      <Show when={mode() === "account" && session() !== false && disconnected() && !pool.ready() && !waiting() && !blocked()}>
        <SettingsRow
          label={<span class="font-semibold">{t("providers.github.account.connect_title")}</span>}
          description={t("providers.github.account.connect_desc")}
        >
          <Button size="sm" disabled={busy() !== null} onClick={() => void connect()}>
            <MarcaGitHost id="github" size={14} />
            {t("providers.github.account.connect_action")}
          </Button>
        </SettingsRow>
      </Show>

      <Show when={license() && mode() === "account"}>
        <Callout
          class="my-2"
          icon={<Lock size={16} />}
          title={t("providers.github.account.license")}
          actions={<Button size="sm" onClick={() => void openUrl(PLANS_URL)}>{t("providers.github.account.plans")}</Button>}
        >
          {t("providers.github.account.license_desc")}
        </Callout>
      </Show>

      <Show when={quotaReached() && mode() === "account"}>
        <div class="contents" data-github-quota-reached="">
          <Callout
            class="my-2"
            tone="warning"
            role="alert"
            icon={<TriangleAlert size={16} />}
            title={t("providers.github.account.quota_reached_title")}
          >
            {t("providers.github.account.error.github_token_quota_reached")}
          </Callout>
        </div>
      </Show>

      <Show when={!license() && unavailable() && mode() === "account"}>
        <Callout
          class="my-2"
          tone="warning"
          role="alert"
          icon={<CloudOff size={16} />}
          title={t("providers.github.account.unavailable")}
          actions={<Button variant="secondary" size="sm" disabled={busy() !== null} onClick={() => void check()}>{t("providers.github.account.retry")}</Button>}
        >
          {unavailableDesc() ?? t("providers.github.account.unavailable_desc")}
        </Callout>
      </Show>

      <Show when={mode() === "account" && pool.ready() && !blocked()}>
        <GithubAccountsList pool={pool} busy={busy() !== null || !!waiting()} onConnect={() => void connect(pool.arrival())} />
      </Show>

      <Show when={mode() === "account" && connected() ? account() : null}>
        {(c) => (
          <>
            <Show when={reauthorize() && !waiting() && !pool.ready()}>
              <Callout
                class="my-2"
                tone="warning"
                icon={<TriangleAlert size={16} />}
                title={t("providers.github.account.reauthorize")}
                actions={
                  <Button size="sm" disabled={busy() !== null} onClick={() => void connect()}>
                    <MarcaGitHost id="github" size={14} />
                    {t("providers.github.account.reconnect")}
                  </Button>
                }
              >
                {t("providers.github.account.reauthorize_desc")}
              </Callout>
            </Show>

            <Show when={!reauthorize() && !quotaReached() ? quota() : null}>
              {(q) => (
                <div class="contents" data-github-quota-warning="">
                  <Callout
                    class="my-2"
                    tone="warning"
                    role="status"
                    icon={<TriangleAlert size={16} />}
                    title={t("providers.github.account.quota_warning_title")}
                  >
                    {t("providers.github.account.quota_warning_desc", { active: q().active, limit: q().limit })}
                  </Callout>
                </div>
              )}
            </Show>

            <Show when={!pool.ready()}>
              <SettingsRow
                class={cn(reauthorize() && "opacity-60")}
                data-github-login={c().login ?? ""}
                lead={<GitAvatar name={c().login ?? "?"} src={c().avatar_data ?? c().avatar} round size={36} />}
                label={<span class="truncate font-semibold">@{c().login ?? ""}</span>}
                description={
                  <Show when={adoptNotice()} fallback={t("providers.github.account.account_desc")}>
                    {(n) => t("providers.github.account.adopt_kept", { account: n().account_login, machine: n().login })}
                  </Show>
                }
              >
                <Show when={!waiting()}>
                  <AccountMenu />
                </Show>
              </SettingsRow>
            </Show>

            <Show when={!unavailable() && !license() && legacyApp()}>
              <div class="contents" data-github-installations="">
                <div class="flex min-h-11 items-center gap-2 pt-2">
                  <span class="text-sm font-semibold">{t("providers.github.account.organizations")}</span>
                  <Show when={installs()}>
                    <span class="rounded-full bg-surface-muted px-2 text-caption text-neutral-500">{orgs().length}</span>
                  </Show>
                  <span class="flex-1" />
                  <Show when={!installs() || orgs().length > 0 || reauthorize()}>
                    <AddOrganization />
                  </Show>
                </div>
                <Show when={installs() || reauthorize()} fallback={<SettingsBlock><Skeleton filas={2} live class="h-6" /></SettingsBlock>}>
                  <Show
                    when={orgs().length > 0 || reauthorize()}
                    fallback={
                      <div class="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border px-3.5 py-3" data-github-installations-empty="">
                        <div class="grid min-w-0 flex-1 gap-0.5">
                          <div class="text-sm font-semibold">{t("providers.github.account.empty_title")}</div>
                          <div class="text-ui leading-[19px] text-neutral-500">{t("providers.github.account.empty_desc")}</div>
                        </div>
                        <AddOrganization primary />
                      </div>
                    }
                  >
                    <For each={orgs()}>
                      {(i) => (
                        <SettingsRow
                          class={cn("pl-6", reauthorize() && "opacity-60")}
                          data-github-installation={i.key}
                          lead={<GitAvatar name={i.account.login} src={i.account.avatar_data ?? i.account.avatar} round={i.account.type === "User"} size={28} />}
                          label={i.account.login}
                          description={scopeOf(i)}
                        >
                          <Show when={changeUrl(i)}>
                            {(url) => (
                              <Button
                                variant="outline"
                                size="sm"
                                aria-label={t("providers.github.account.change_on", { name: i.account.login })}
                                disabled={busy() !== null}
                                onClick={() => void openUrl(url())}
                              >
                                {t("providers.github.account.change")}
                                <ExternalIcon size={13} aria-hidden />
                              </Button>
                            )}
                          </Show>
                        </SettingsRow>
                      )}
                    </For>
                  </Show>
                </Show>
              </div>
            </Show>
          </>
        )}
      </Show>

      <Show when={failure() ?? pool.failure()}>
        {(f) => (
          <SettingsBlock>
            <StatusNote status={statusFromFailure(f())} />
          </SettingsBlock>
        )}
      </Show>
    </div>
  );
}
