/**
 * Diálogo reutilizable de conexión OAuth personal (WorkOS Pipes) para los
 * conectores del catálogo (GitHub, Linear, Jira, Confluence, Notion).
 */
import Check from "lucide-solid/icons/check";
import { createSignal, For, onCleanup, Show } from "solid-js";
import { openExternalTarget } from "../../../../host/src/file-preview.ts";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { ENLACE } from "../../../../ui/src/ExternalLink";
import { type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { t } from "../../../../ui/src/lib/i18n";
import { MarcaConector } from "../../../../ui/src/toolMarks";
import { OAUTH_POLL_MS, OAUTH_WAIT_MS, type OAuthConnectorId, type OAuthProviderStatus } from "../model/connectors";
import { disconnectProviderConnection, startProviderConnection } from "../queries/provider-connections";

const CAPABILITIES: Record<OAuthConnectorId, readonly string[]> = {
  github: ["repos", "issues", "prs"],
  linear: ["teams", "issues"],
  jira: ["search", "issues"],
  confluence: ["search", "pages"],
  notion: ["search", "pages"],
};

const openBrowser = (url: string) => void openExternalTarget(url).catch(() => {});

export function ProviderConnectorDialog(props: {
  provider: OAuthConnectorId;
  name: string;
  open: boolean;
  status: OAuthProviderStatus;
  onOpenChange: (open: boolean) => void;
  refresh: () => Promise<unknown>;
}) {
  const [waitingUrl, setWaitingUrl] = createSignal<string | null>(null);
  const [timedOut, setTimedOut] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure | null>(null);
  const [confirming, setConfirming] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let attemptSeq = 0;
  let alive = true;

  const stopWaiting = () => {
    attemptSeq++;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = undefined;
    setWaitingUrl(null);
  };
  onCleanup(() => {
    alive = false;
    stopWaiting();
  });

  const isConnected = () => props.status.kind === "connected" || props.status.kind === "needs_reconnect";
  const canStart = () => !busy() && props.status.kind !== "unavailable" && props.status.kind !== "not_offered";
  const failOf = (code: string | null): Failure => ({
    what: t("settings.connectors.provider.failed", { name: props.name }),
    detail: code ?? "",
  });

  async function beginOAuth() {
    if (!canStart()) return;
    setFailure(null);
    setTimedOut(false);
    setBusy(true);
    const answer = await startProviderConnection(props.provider);
    setBusy(false);
    if (!alive) return;
    if (answer.kind !== "ok") {
      setFailure(failOf(answer.code));
      return;
    }
    const mine = ++attemptSeq;
    const deadline = Date.now() + OAUTH_WAIT_MS;
    const prev = props.status;
    setWaitingUrl(answer.value);
    openBrowser(answer.value);
    const poll = async () => {
      if (!alive || mine !== attemptSeq) return;
      await props.refresh();
      if (!alive || mine !== attemptSeq) return;
      const current = props.status;
      if (current.kind === "connected" && (prev.kind !== "connected" || current.since !== prev.since)) {
        stopWaiting();
        return;
      }
      if (Date.now() >= deadline) {
        stopWaiting();
        setTimedOut(true);
        return;
      }
      pollTimer = setTimeout(() => void poll(), OAUTH_POLL_MS);
    };
    pollTimer = setTimeout(() => void poll(), OAUTH_POLL_MS);
  }

  async function disconnect() {
    setBusy(true);
    setFailure(null);
    const answer = await disconnectProviderConnection(props.provider);
    if (!alive) return;
    setBusy(false);
    if (answer.kind !== "ok") {
      setFailure(failOf(answer.code));
      return;
    }
    setConfirming(false);
    await props.refresh();
  }

  const close = () => {
    stopWaiting();
    setConfirming(false);
    setTimedOut(false);
    setFailure(null);
    props.onOpenChange(false);
  };

  const accountSummary = () => {
    const s = props.status;
    if (s.kind !== "connected" && s.kind !== "needs_reconnect") return null;
    return [s.account, s.email, t("settings.connectors.cloudflare.only_you")].filter(Boolean).join(" · ");
  };

  return (
    <Dialog open={props.open} onOpenChange={(o) => (o ? props.onOpenChange(true) : close())}>
      <DialogContent class="grid max-h-[calc(100dvh-48px)] max-w-[560px] grid-rows-[auto_minmax(0,1fr)_auto] gap-0" data-connector-dialog={props.provider}>
        <div class="flex min-w-0 items-center gap-3 border-b border-border pb-4">
          <span class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface-muted text-neutral-950" aria-hidden="true">
            <MarcaConector name={props.name} mark={props.provider} size={22} />
          </span>
          <div class="grid min-w-0 flex-1 gap-0.5">
            <DialogTitle class="m-0 flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">
              {isConnected() ? props.name : t("settings.connectors.provider.connect_title", { name: props.name })}
              <Show when={props.status.kind === "connected"}>
                <Badge tone="success">{t("settings.connectors.state.connected")}</Badge>
              </Show>
              <Show when={props.status.kind === "needs_reconnect"}>
                <Badge tone="warning">{t("settings.connectors.state.needs_reconnect")}</Badge>
              </Show>
            </DialogTitle>
            <Dialog.Description class="m-0 truncate text-xs text-neutral-500">
              {accountSummary() ?? t(`settings.connectors.${props.provider}.summary_long`)}
            </Dialog.Description>
          </div>
        </div>
        <div class="min-h-0 overflow-auto py-3">
          <Show
            when={isConnected()}
            fallback={
              <div class="grid gap-3">
                <Show
                  when={waitingUrl()}
                  fallback={
                    <>
                      <Button class="w-full" disabled={!canStart()} onClick={() => void beginOAuth()}>
                        {t("settings.connectors.provider.sign_in", { name: props.name })}
                      </Button>
                      <p class="m-0 text-caption text-neutral-500">
                        {props.status.kind === "unavailable"
                          ? t("settings.connectors.provider.unavailable")
                          : props.status.kind === "not_offered"
                            ? t("settings.connectors.provider.not_offered", { name: props.name })
                            : t("settings.connectors.provider.sign_in_help", { name: props.name })}
                      </p>
                    </>
                  }
                >
                  {(url) => (
                    <div class="flex min-w-0 items-center gap-3" data-connector-waiting={props.provider}>
                      <div class="grid min-w-0 flex-1 gap-0.5">
                        <span class="text-sm">{t("settings.connectors.provider.waiting", { name: props.name })}</span>
                        <span class="text-ui text-neutral-500">
                          <a class={ENLACE} href={url()} onClick={(ev) => { ev.preventDefault(); openBrowser(url()); }}>
                            {t("settings.connectors.provider.open", { name: props.name })}
                          </a>{" "}
                          {t("settings.connectors.cloudflare.waiting_hint")}
                        </span>
                      </div>
                      <Button variant="outline" size="compact" onClick={stopWaiting}>{t("settings.connectors.cancel")}</Button>
                    </div>
                  )}
                </Show>
                <Show when={timedOut()}>
                  <p class="m-0 text-ui text-warning-strong" role="status">{t("settings.connectors.cloudflare.timed_out")}</p>
                </Show>
              </div>
            }
          >
            <div class="grid gap-3">
              <Show when={props.status.kind === "needs_reconnect"}>
                <p class="m-0 border-b border-border pb-2.5 text-ui text-warning-strong">
                  {t("settings.connectors.provider.needs_reconnect_body", { name: props.name })}
                </p>
              </Show>
              <p class="m-0 text-caption font-medium uppercase tracking-wide text-neutral-500">{t("settings.connectors.cloudflare.can_use")}</p>
              <ul class="m-0 grid list-none p-0">
                <For each={CAPABILITIES[props.provider]}>
                  {(cap) => (
                    <li class="flex min-w-0 items-start gap-2.5 border-b border-border py-2.5 last:border-b-0">
                      <Check size={14} aria-hidden class="mt-0.5 shrink-0 text-success-strong" />
                      <span class="text-sm text-neutral-900">{t(`settings.connectors.${props.provider}.cap.${cap}`)}</span>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={confirming()}>
                <div class="grid gap-2 rounded-md border border-border bg-surface-muted px-3 py-2" data-connector-disconnect={props.provider}>
                  <p class="m-0 text-xs text-neutral-950">{t("settings.connectors.provider.disconnect_body", { name: props.name })}</p>
                  <div class="flex justify-end gap-2">
                    <Button variant="outline" size="compact" onClick={() => setConfirming(false)}>{t("settings.connectors.cancel")}</Button>
                    <Button variant="danger" size="compact" disabled={busy()} onClick={() => void disconnect()}>
                      {t("settings.connectors.provider.disconnect_yes", { name: props.name })}
                    </Button>
                  </div>
                </div>
              </Show>
            </div>
          </Show>
          <Show when={failure()}>{(f) => <div class="pt-3"><StatusNote status={statusFromFailure(f())} /></div>}</Show>
        </div>
        <div class="flex items-center gap-2 border-t border-border pt-3">
          <Show when={isConnected()}>
            <Button variant="ghost" size="sm" disabled={busy() || confirming()} onClick={() => setConfirming(true)}>
              {t("settings.connectors.disconnect")}
            </Button>
          </Show>
          <span class="flex-1" />
          <Show when={isConnected()}>
            <Button variant={props.status.kind === "needs_reconnect" ? "primary" : "secondary"} size="sm" disabled={!canStart() || !!waitingUrl()} onClick={() => void beginOAuth()}>
              {waitingUrl() ? t("settings.connectors.provider.waiting", { name: props.name }) : t("settings.connectors.reconnect")}
            </Button>
          </Show>
          <Button variant={isConnected() && props.status.kind !== "needs_reconnect" ? "primary" : "outline"} size="sm" onClick={close}>
            {isConnected() ? t("settings.connectors.done") : t("settings.connectors.cancel")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
