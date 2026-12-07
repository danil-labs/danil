import CloudOff from "lucide-solid/icons/cloud-off";
import ExternalIcon from "lucide-solid/icons/external-link";
import Lock from "lucide-solid/icons/lock";
import Plus from "lucide-solid/icons/plus";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { For, Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { FailureNote } from "../../../../ui/src/Failure";
import { MarcaGitHost } from "../../../../ui/src/icons";
import { Skeleton } from "../../../../ui/src/Skeleton";
import { SettingsBlock, SettingsRow } from "../../../../ui/src/SettingsLayout";
import { createConexionDeGithub } from "./GithubAccountConnection";
import { GitAvatar, GitCallout, createPartesDeGithub } from "./GithubAccountParts";
import { PLANS_URL, type GithubAccountState } from "./GithubAccountTypes";

export default function GithubAccount(props: {
  scope: string;
  /** Hay una conexión local de GitHub en este workspace: con la cuenta vacía, se ofrece conectar con la cuenta. */
  local: boolean;
  onState: (state: GithubAccountState) => void;
}) {
  const conexion = createConexionDeGithub(props);
  const { mode, waiting, openUrl, finishWaiting, available, connected, busy, connect, check, license, unavailable, account, adoptNotice, reauthorize, installs, scopeOf, changeUrl, installUrl, failure } = conexion;
  const { AccountMenu } = createPartesDeGithub(conexion);
  const blocked = () => license() || unavailable();
  const orgs = () => installs()?.installations ?? [];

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
    <div data-github-account={mode()} class="contents">
      <Show when={waiting()}>
        {(url) => (
          <SettingsRow
            lead={<span class="grid size-9 shrink-0 place-items-center rounded-full bg-surface-muted"><span class="size-4 animate-spin rounded-full border-2 border-neutral-300 border-t-neutral-700" /></span>}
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

      {/* Sin conectar: un solo botón principal, y una línea que dice qué pasa al pulsarlo. */}
      <Show when={mode() === "account" && !connected() && !waiting() && !blocked() && !props.local}>
        <SettingsRow label={<span class="font-semibold">{t("providers.github.account.connect_title")}</span>} description={t("providers.github.account.connect_desc")}>
          <Button size="sm" disabled={busy() !== null} onClick={() => void connect()}>
            <MarcaGitHost id="github" size={14} />
            {t("providers.github.account.connect_action")}
          </Button>
        </SettingsRow>
      </Show>

      {/* Hay conexión local y la cuenta aún no tiene: conectar con la cuenta es autorizar una vez. */}
      <Show when={available() && !connected() && props.local && !waiting()}>
        <SettingsRow label={t("providers.github.account.migrate")}>
          <Button size="sm" disabled={busy() !== null} onClick={() => void connect()}>
            {t("providers.github.account.migrate_action")}
          </Button>
        </SettingsRow>
      </Show>

      <Show when={license() && (mode() === "account" || !props.local)}>
        <GitCallout
          icon={<Lock size={18} aria-hidden />}
          title={t("providers.github.account.license")}
          description={t("providers.github.account.license_desc")}
          action={<Button size="sm" onClick={() => void openUrl(PLANS_URL)}>{t("providers.github.account.plans")}</Button>}
        />
      </Show>

      <Show when={!license() && unavailable() && mode() === "account"}>
        <GitCallout
          tone="warning"
          role="alert"
          icon={<CloudOff size={18} aria-hidden />}
          title={t("providers.github.account.unavailable")}
          description={t("providers.github.account.unavailable_desc")}
          action={<Button variant="secondary" size="sm" disabled={busy() !== null} onClick={() => void check()}>{t("providers.github.account.retry")}</Button>}
        />
      </Show>

      <Show when={mode() === "account" && connected() ? account() : null}>
        {(c) => (
          <>
            <Show when={reauthorize() && !waiting()}>
              <GitCallout
                tone="warning"
                icon={<TriangleAlert size={18} aria-hidden />}
                title={t("providers.github.account.reauthorize")}
                description={t("providers.github.account.reauthorize_desc")}
                action={
                  <Button size="sm" disabled={busy() !== null} onClick={() => void connect()}>
                    <MarcaGitHost id="github" size={14} />
                    {t("providers.github.account.reconnect")}
                  </Button>
                }
              />
            </Show>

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

            <Show when={!unavailable() && !license()}>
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
                <Show when={installs() || reauthorize()} fallback={<SettingsBlock><Skeleton filas={2} class="h-6" /></SettingsBlock>}>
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

      <Show when={failure()}>
        {(f) => (
          <SettingsBlock>
            <FailureNote f={f()} />
          </SettingsBlock>
        )}
      </Show>
    </div>
  );
}
