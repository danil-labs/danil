import Ellipsis from "lucide-solid/icons/ellipsis";
import Star from "lucide-solid/icons/star";
import Unplug from "lucide-solid/icons/unplug";
import { For, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../../ui/src/DropdownMenu";
import { MarcaGitHost } from "../../../../ui/src/icons";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Select } from "../../../../ui/src/Select";
import { SettingsRow } from "../../../../ui/src/SettingsLayout";
import { GitAvatar } from "./GithubAccountParts";
import { choiceOf, type CuentasDeGithub } from "./GithubAccountsPool";
import type { GithubAccount } from "../queries/github-accounts";

/** Las cuentas GitHub de la organización, «Conectar otra cuenta» y la cuenta del workspace activo. */
export function GithubAccountsList(props: { pool: CuentasDeGithub; busy: boolean; onConnect: () => void }) {
  const pool = props.pool;
  const disabled = () => props.busy || pool.busy() !== null;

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
      <div class="flex min-h-11 items-center gap-2 pt-2">
        <span class="text-sm font-semibold">{t("providers.github.account.accounts_title")}</span>
        <span class="flex-1" />
        <Button variant="secondary" size="sm" data-github-connect-another="" disabled={disabled()} onClick={props.onConnect}>
          <MarcaGitHost id="github" size={14} />
          {t("providers.github.account.connect_another")}
        </Button>
      </div>
      <For each={pool.accounts()}>
        {(a) => (
          <SettingsRow
            class={cn(a.status === "reauthorize" && "opacity-60")}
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
