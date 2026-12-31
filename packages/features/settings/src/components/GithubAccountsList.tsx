import Ellipsis from "lucide-solid/icons/ellipsis";
import ExternalIcon from "lucide-solid/icons/external-link";
import Star from "lucide-solid/icons/star";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import Unplug from "lucide-solid/icons/unplug";
import { createMemo, createSignal, For, Show } from "solid-js";
import type { GithubStatus } from "../../../../platform-client/src/github.ts";
import { githubAuthorizedOrganizations } from "../../../../platform-client/src/github-accounts.ts";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Callout } from "../../../../ui/src/Callout";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../../ui/src/DropdownMenu";
import { MarcaGitHost } from "../../../../ui/src/icons";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Select } from "../../../../ui/src/Select";
import { SettingsRow } from "../../../../ui/src/SettingsLayout";
import { Spinner } from "../../../../ui/src/Spinner";
import { GitAvatar } from "./GithubAccountParts";
import { GithubAuthorizedOrganizations } from "./GithubAuthorizedOrganizations";
import { choiceOf, type CuentasDeGithub } from "./GithubAccountsPool";
import type { GithubAccount } from "../queries/github-accounts";

/** La cuenta que da el estado de la conexión, sin `credential_id`: la fila mientras la lista no llega. */
const accountOfStatus = (login: string, avatar: string | null, status: string): GithubAccount => ({
  credential_id: "", login, avatar, avatar_data_url: avatar, status, is_default: false,
  app_kind: "github_app", github_user_id: 0, version: 0, created_at: "", updated_at: "",
});

/** Las cuentas GitHub de la organización, «Conectar otra cuenta» y la cuenta del workspace activo. */
export function GithubAccountsList(props: {
  pool: CuentasDeGithub;
  /** La cuenta conectada según el estado: se ve aunque la lista esté cargando o haya fallado. */
  current: GithubStatus | null;
  /** Otro aviso ya cuenta el fallo. */
  quiet: boolean;
  notice?: string;
  busy: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
}) {
  const pool = props.pool;
  const currentKey = createMemo(() => [props.current?.login ?? "", props.current?.avatar_data ?? props.current?.avatar ?? "", props.current?.status ?? "active"].join("\u0000"));
  const rows = createMemo((): GithubAccount[] => {
    if (pool.ready()) return pool.accounts();
    const [login, avatar, status] = currentKey().split("\u0000");
    return login ? [accountOfStatus(login, avatar || null, status)] : [];
  });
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
        <Show when={p.account.credential_id && !p.account.is_default}>
          <DropdownMenuItem disabled={disabled()} onSelect={() => void pool.makeDefault(p.account)}>
            <Star size={14} aria-hidden />
            {t("providers.github.account.make_default")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </Show>
        <DropdownMenuItem class="text-error-strong" disabled={disabled()} onSelect={() => (p.account.credential_id ? void pool.disconnect(p.account) : props.onDisconnect())}>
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
        <Show when={pool.loading()}>
          <Spinner size={14} class="text-neutral-700" label={t("providers.github.account.accounts_loading")} />
        </Show>
        <Button variant="secondary" size="sm" data-github-connect-another="" disabled={disabled() || !pool.ready()} onClick={props.onConnect}>
          <MarcaGitHost id="github" size={14} />
          {t("providers.github.account.connect_another")}
        </Button>
      </div>
      <For each={rows()}>
        {(a) => (
          <SettingsRow
            class={cn(a.status === "reauthorize" && "opacity-60", opened()[a.credential_id] && "sm:items-start [&>div:first-child]:items-start")}
            data-github-account-row={a.credential_id}
            data-github-login={a.login}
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
              <Show when={githubAuthorizedOrganizations(a)} fallback={a.credential_id ? undefined : props.notice}>
                {(organizations) => (
                  <GithubAuthorizedOrganizations organizations={organizations()} open={!!opened()[a.credential_id]} onToggle={() => toggle(a.credential_id)} />
                )}
              </Show>
            }
          >
            <Show when={a.credential_id && a.status === "reauthorize"}>
              <Button size="sm" disabled={disabled()} onClick={props.onConnect}>
                {t("providers.github.account.reconnect")}
              </Button>
            </Show>
            <Menu account={a} />
          </SettingsRow>
        )}
      </For>
      <Show when={!props.quiet && !pool.loading() && !pool.ready()}>
        <div class="contents" data-github-accounts-failed="">
          <Callout
            class="my-2"
            tone="warning"
            role="status"
            icon={<TriangleAlert size={16} />}
            title={t("providers.github.account.accounts_failed")}
            actions={<Button variant="secondary" size="sm" onClick={pool.retry}>{t("providers.github.account.retry")}</Button>}
          >
            {pool.problem() ?? t("providers.github.account.unavailable_desc")}
          </Callout>
        </div>
      </Show>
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
