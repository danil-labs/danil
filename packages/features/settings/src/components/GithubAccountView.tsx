import ExternalIcon from "lucide-solid/icons/external-link";
import Plus from "lucide-solid/icons/plus";
import { For, Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { Button } from "../../../../ui/src/Button";
import { FailureNote } from "../../../../ui/src/Failure";
import { Skeleton } from "../../../../ui/src/Skeleton";
import { SettingsBlock, SettingsRow } from "../../../../ui/src/SettingsLayout";
import { ENLACE } from "../../../../ui/src/ExternalLink";
import { createConexionDeGithub } from "./GithubAccountConnection";
import { createPartesDeGithub } from "./GithubAccountParts";
import type { GithubAccountState } from "./GithubAccountTypes";

export default function GithubAccount(props: {
  scope: string;
  /** Hay una conexión local de GitHub en este workspace: con la cuenta vacía, se ofrece conectar con la cuenta. */
  local: boolean;
  onState: (state: GithubAccountState) => void;
}) {
  const conexion = createConexionDeGithub(props);
  const { mode, waiting, openUrl, finishWaiting, available, connected, busy, connect, license, unavailable, account, adoptNotice, reauthorize, installs, scopeOf, changeUrl, installUrl, failure } = conexion;
  const { AccountState, Initial } = createPartesDeGithub(conexion);
  return (
    <div data-github-account={mode()} class="contents">
      <Show when={waiting()}>
        {(url) => (
          <SettingsRow
            label={t("providers.github.account.waiting")}
            description={
              <a class={ENLACE} href={url()} target="_blank" rel="noopener noreferrer" onClick={(ev) => { ev.preventDefault(); void openUrl(url()); }}>
                {t("providers.github.account.open_github")}
              </a>
            }
          >
            <Button variant="outline" size="compact" onClick={finishWaiting}>
              {t("providers.github.account.cancel")}
            </Button>
          </SettingsRow>
        )}
      </Show>

      {/* Hay conexión local y la cuenta aún no tiene: conectar con la cuenta es autorizar una vez. */}
      <Show when={available() && !connected() && props.local && !waiting()}>
        <SettingsRow label={t("providers.github.account.migrate")}>
          <Button size="compact" disabled={busy() !== null} onClick={() => void connect()}>
            {t("providers.github.account.migrate_action")}
          </Button>
        </SettingsRow>
      </Show>

      {/* Sin licencia el Worker no da GitHub; la conexión de esta máquina, si hay, sigue. */}
      <Show when={mode() === "local" && license() && !props.local}>
        <SettingsRow label={t("providers.github.account.connect_row")}>
          <AccountState />
        </SettingsRow>
      </Show>

      {/* Sin conectar, «Conectar» va en la cabecera de la sección (`onState().connect`); aquí solo lo que lo impide. */}
      <Show when={mode() === "account" && !connected() && !waiting() && (license() || unavailable())}>
        <SettingsRow label={t("providers.github.account.connect_row")}>
          <AccountState />
        </SettingsRow>
      </Show>

      <Show when={mode() === "account" && connected() ? account() : null}>
        {(c) => (
          <>
            <SettingsRow
              data-github-login={c().login ?? ""}
              lead={<Initial name={c().login ?? "?"} round />}
              label={
                <span class="inline-flex min-w-0 items-baseline gap-2">
                  <span class="truncate font-semibold">@{c().login ?? ""}</span>
                </span>
              }
              description={
                <Show when={adoptNotice()}>
                  {(n) => t("providers.github.account.adopt_kept", { account: n().account_login, machine: n().login })}
                </Show>
              }
            >
              <Show when={!waiting()}>
                <AccountState />
              </Show>
            </SettingsRow>

            <Show when={!unavailable() && !reauthorize()}>
              <Show when={installs()} fallback={<SettingsBlock><Skeleton filas={2} class="h-6" /></SettingsBlock>}>
                {(list) => (
                  <div class="contents" data-github-installations="">
                    <For each={list().installations}>
                      {(i) => (
                        <SettingsRow
                          class={license() ? "pl-6 opacity-60" : "pl-6"}
                          data-github-installation={i.key}
                          lead={<Initial name={i.account.login} round={i.account.type === "User"} />}
                          label={i.account.login}
                        >
                          <span class="text-ui text-neutral-500">{scopeOf(i)}</span>
                          <Show when={!license() ? changeUrl(i) : null}>
                            {(url) => (
                              <Button
                                variant="outline"
                                size="compact"
                                aria-label={t("providers.github.account.change_on", { name: i.account.login })}
                                disabled={busy() !== null}
                                onClick={() => void openUrl(url())}
                              >
                                {t("providers.github.account.change")}
                                <ExternalIcon size={12} aria-hidden />
                              </Button>
                            )}
                          </Show>
                        </SettingsRow>
                      )}
                    </For>
                    <Show when={!license() ? installUrl() : null}>
                      {(url) => (
                        <SettingsRow
                          class="pl-6"
                          label={
                            <Button variant="ghost" size="compact" class="-ml-2" disabled={busy() !== null} onClick={() => void openUrl(url())}>
                              <Plus size={12} aria-hidden />
                              {t("providers.github.account.add")}
                            </Button>
                          }
                        />
                      )}
                    </Show>
                  </div>
                )}
              </Show>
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
