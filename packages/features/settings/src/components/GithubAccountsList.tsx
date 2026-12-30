import Ellipsis from "lucide-solid/icons/ellipsis";
import ExternalIcon from "lucide-solid/icons/external-link";
import Star from "lucide-solid/icons/star";
import Unplug from "lucide-solid/icons/unplug";
import { createSignal, For, Show } from "solid-js";
import { githubAuthorizedOrganizations } from "../../../../platform-client/src/github-accounts.ts";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../../ui/src/DropdownMenu";
import { MarcaGitHost } from "../../../../ui/src/icons";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Select } from "../../../../ui/src/Select";
import { SettingsRow } from "../../../../ui/src/SettingsLayout";
import { GitAvatar } from "./GithubAccountParts";
import { GithubAuthorizedOrganizations } from "./GithubAuthorizedOrganizations";
import { choiceOf, type CuentasDeGithub } from "./GithubAccountsPool";
import type { GithubAccount } from "../queries/github-accounts";

/** Las cuentas GitHub de la organización, «Conectar otra cuenta» y la cuenta del workspace activo. */
export function GithubAccountsList(props: { pool: CuentasDeGithub; busy: boolean; onConnect: () => void }) {
  const pool = props.pool;
  const disabled = () => props.busy || pool.busy() !== null;
  /** Por cuenta y fuera de la fila: sigue abierta aunque la fila se vuelva a montar con organizaciones nuevas. */
  const [opened, setOpened] = createSignal<Record<string, boolean>>({});
  const toggle = (id: string) => setOpened((now) => ({ ...now, [id]: !now[id] }));

  const Menu = (p: { account: GithubAccount }) => (
    <DropdownMenu>
      <DropdownMenuTrigger as={Button} variant="ghost" size="iconCompact" aria-label={t("providers.github.more_actions")} disabled={disabled()}>
        <Ellipsis size={16} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent class="z-[90]" data-owns-escape>
        <Show when={!p.account.is_default}>
          <DropdownMenuItem disabled={disabled()} onSelect={() => void pool.makeDefault(p.account)}>
            <Star size={14} aria-hidden />
            {t("providers.github.account.make_default")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </Show>
        <DropdownMenuItem class="text-error-strong" disabled={disabled()} onSelect={() => void pool.disconnect(p.account)}>
          <Unplug size={14} aria-hidden />
          {t("providers.github.disconnect")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div class="contents" data-github-accounts="">
      <div class="flex min-h-11 flex-wrap items-center gap-2 pt-2">
        <span class="text-sm font-semibold">{t("providers.github.account.accounts_title")}</span>
        <span class="flex-1" />
        <Show when={pool.permissionsUrl()}>
          <Button variant="ghost" size="sm" data-github-approve-organizations="" disabled={disabled()} onClick={pool.approveOrganizations}>
            {t("providers.github.account.approve_organizations")}
            <ExternalIcon size={13} aria-hidden />
          </Button>
        </Show>
        <Button variant="secondary" size="sm" data-github-connect-another="" disabled={disabled()} onClick={props.onConnect}>
          <MarcaGitHost id="github" size={14} />
          {t("providers.github.account.connect_another")}
        </Button>
      </div>
      <For each={pool.accounts()}>
        {(a) => (
          <SettingsRow
            class={cn(a.status === "reauthorize" && "opacity-60", opened()[a.credential_id] && "sm:items-start [&>div:first-child]:items-start")}
            data-github-account-row={a.credential_id}
            lead={<GitAvatar name={a.login} src={a.avatar_data_url ?? a.avatar} round size={32} />}
            label={
              <span class="inline-flex min-w-0 items-center gap-2">
                <span class="truncate font-semibold">@{a.login}</span>
                <Show when={a.is_default}>
                  <Badge data-github-default="">{t("providers.github.account.default_badge")}</Badge>
                </Show>
                <Show when={a.status === "reauthorize"}>
                  <Badge tone="warning">{t("providers.github.account.reauthorize_badge")}</Badge>
                </Show>
              </span>
            }
            description={
              <Show when={githubAuthorizedOrganizations(a)}>
                {(organizations) => (
                  <GithubAuthorizedOrganizations organizations={organizations()} open={!!opened()[a.credential_id]} onToggle={() => toggle(a.credential_id)} />
                )}
              </Show>
            }
          >
            <Show when={a.status === "reauthorize"}>
              <Button size="sm" disabled={disabled()} onClick={props.onConnect}>
                {t("providers.github.account.reconnect")}
              </Button>
            </Show>
            <Menu account={a} />
          </SettingsRow>
        )}
      </For>
      <Show when={pool.workspace() ? pool.binding() : null}>
        {(b) => (
          <SettingsRow data-github-workspace-binding={b().mode} label={<span class="font-semibold">{t("providers.github.account.workspace_label")}</span>}>
            <Select
              class="w-auto min-w-44"
              aria-label={t("providers.github.account.workspace_label")}
              value={choiceOf(b())}
              disabled={disabled()}
              onChange={(e) => {
                const select = e.currentTarget;
                const before = choiceOf(b());
                void pool.choose(select.value).then(() => {
                  const now = pool.binding();
                  select.value = now ? choiceOf(now) : before;
                });
              }}
            >
              <option value="default">
                {pool.defaultAccount()
                  ? t("providers.github.account.workspace_default", { login: pool.defaultAccount()!.login })
                  : t("providers.github.account.workspace_default_empty")}
              </option>
              <For each={pool.accounts()}>{(a) => <option value={a.credential_id}>@{a.login}</option>}</For>
              <option value="none">{t("providers.github.account.workspace_none")}</option>
            </Select>
          </SettingsRow>
        )}
      </Show>
    </div>
  );
}
