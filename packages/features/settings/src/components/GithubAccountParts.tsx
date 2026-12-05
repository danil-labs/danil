import Ellipsis from "lucide-solid/icons/ellipsis";
import ExternalIcon from "lucide-solid/icons/external-link";
import { Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../../ui/src/DropdownMenu";
import { PLANS_URL } from "./GithubAccountTypes";
import type { createConexionDeGithub } from "./GithubAccountConnection";

export function createPartesDeGithub(conexion: ReturnType<typeof createConexionDeGithub>) {
  const { reauthorize, license, unavailable, busy, check, disconnect, connect, openUrl } = conexion;
  const Initial = (p: { name: string; round?: boolean }) => (
    <span
      aria-hidden="true"
      class={`grid size-6 shrink-0 place-items-center bg-neutral-200 text-caption font-semibold text-neutral-700 ${p.round ? "rounded-full" : "rounded-sm"}`}
    >
      {p.name.slice(0, 1).toUpperCase()}
    </span>
  );

  /** Lo que la fila de la cuenta dice en vez del menú: un estado con su acción. */
  const AccountState = () => (
    <Show
      when={reauthorize() || license() || unavailable()}
      fallback={
        <DropdownMenu>
          <DropdownMenuTrigger as={Button} variant="ghost" size="iconCompact" aria-label={t("providers.github.more_actions")} disabled={busy() !== null}>
            <Ellipsis size={16} aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent class="z-[90]" data-owns-escape>
            <DropdownMenuItem disabled={busy() !== null} onSelect={() => void check()}>
              {t("providers.github.check_connection")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem class="text-error-strong" disabled={busy() !== null} onSelect={() => void disconnect()}>
              {t("providers.github.disconnect")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <Show when={reauthorize()}>
        <span class="inline-flex items-center gap-2 text-ui text-warning-strong">
          <Badge tone="warning">{t("providers.github.account.reauthorize_badge")}</Badge>
          {t("providers.github.account.reauthorize")}
        </span>
        <Button size="sm" disabled={busy() !== null} onClick={() => void connect()}>
          {t("providers.github.account.reconnect")}
        </Button>
      </Show>
      <Show when={!reauthorize() && license()}>
        <span class="inline-flex items-center gap-2 text-ui text-warning-strong">
          <Badge tone="warning">{t("providers.github.account.license_badge")}</Badge>
          {t("providers.github.account.license")}
        </span>
        <Button variant="outline" size="compact" onClick={() => void openUrl(PLANS_URL)}>
          {t("providers.github.account.plans")}
          <ExternalIcon size={12} aria-hidden />
        </Button>
      </Show>
      <Show when={!reauthorize() && !license() && unavailable()}>
        <span class="text-ui text-error-strong" role="alert">{t("providers.github.account.unavailable")}</span>
        <Button variant="outline" size="compact" disabled={busy() !== null} onClick={() => void check()}>
          {t("providers.github.account.retry")}
        </Button>
      </Show>
    </Show>
  );

  return { AccountState, Initial };
}
