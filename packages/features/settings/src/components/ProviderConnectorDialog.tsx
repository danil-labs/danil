/**
 * Diálogo de la cuenta OAuth de un plugin. Todo sale del manifiesto (nombre, resumen, scopes que pide)
 * y de `GET /v1/extensions/{id}/connections` (estado, cuenta, `can_connect`, `can_disconnect`); conectar
 * y desconectar van por `/v1/extensions/{id}/connections/{connection_id}`. Nada fijo por proveedor.
 */
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { openExternalHttpsUrl } from "../../../../host/src/file-preview.ts";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { ENLACE } from "../../../../ui/src/ExternalLink";
import { type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { t } from "../../../../ui/src/lib/i18n";
import { MarcaConector } from "../../../../ui/src/toolMarks";
import type {
  ExtensionConnection,
  ExtensionReconnectRequest,
} from "../../../../platform-client/src/extension-connections.ts";
import { OAUTH_POLL_MS, OAUTH_WAIT_MS } from "../model/connectors";
import { scopeWords } from "../model/extensions";
import type { ExtensionConnectionsState } from "../queries/extension-connections";
import { ConnectionPrerequisite } from "./ConnectionPrerequisite";

const openBrowser = (url: string) => void openExternalHttpsUrl(url).catch(() => {});

type View =
  | "loading"
  | "unavailable"
  | "failed"
  | "not_offered"
  | "not_connected"
  | "needs_reconnect"
  | "missing_scopes"
  | "connected";

/** Qué pinta el diálogo: el estado del servidor, más «faltan permisos» si faltan scopes o lo pidió un `409`. */
export function connectionView(
  state: ExtensionConnectionsState,
  connection: ExtensionConnection | null,
  reconnect: ExtensionReconnectRequest | null,
): View {
  if (state.kind !== "ok") return state.kind;
  if (!connection || connection.status === "not_offered") return "not_offered";
  if (connection.status === "not_connected") return "not_connected";
  // El servidor marca `needs_reconnect` también cuando faltan scopes: eso se dice como «faltan permisos».
  if (connection.missing_scopes.length > 0 || reconnect?.reason === "scopes_missing") return "missing_scopes";
  if (connection.status === "needs_reconnect" || reconnect) return "needs_reconnect";
  return "connected";
}

function ScopeList(props: { scopes: string[]; missing: ReadonlySet<string> }) {
  return (
    <ul class="m-0 grid list-none gap-1.5 p-0" data-connector-scopes="">
      <For each={props.scopes}>
        {(scope) => {
          const words = scopeWords(scope);
          return (
            <li class="flex min-w-0 items-center justify-between gap-2 text-ui text-neutral-700" title={scope}>
              <span class="min-w-0 truncate">{"key" in words ? t(words.key) : words.text}</span>
              <Show when={props.missing.has(scope)}>
                <Badge tone="warning">{t("settings.extensions.scope.missing")}</Badge>
              </Show>
            </li>
          );
        }}
      </For>
    </ul>
  );
}

export function ProviderConnectorDialog(props: {
  extensionId: string;
  name: string;
  /** Qué hace el plugin, ya localizado desde su manifiesto. */
  summary: string;
  /** La marca para el icono (proveedor del manifiesto); solo es dibujo. */
  mark: string | null;
  /** Los scopes que pide el manifiesto (`auth[].scopes`). */
  scopes: string[];
  state: ExtensionConnectionsState;
  connection: ExtensionConnection | null;
  /** El `409 integration_needs_reconnect` que trajo aquí a la persona (con su `reason`). */
  reconnect: ExtensionReconnectRequest | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  refresh: () => Promise<unknown>;
  start: (connection: ExtensionConnection) => Promise<{ ok: true; url: string } | { ok: false; code: string | null }>;
  disconnect: (connection: ExtensionConnection) => Promise<{ ok: boolean; code: string | null }>;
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

  const view = createMemo(() => connectionView(props.state, props.connection, props.reconnect));
  const isConnected = () => view() === "connected" || view() === "needs_reconnect" || view() === "missing_scopes";
  const canStart = () => !busy() && Boolean(props.connection?.can_connect);
  // «Falta» solo tiene sentido sobre una cuenta ya conectada; sin conectar, todo lo pedido está por conceder.
  const missing = createMemo(() =>
    isConnected() ? new Set([...(props.connection?.missing_scopes ?? []), ...(props.reconnect?.missing_scopes ?? [])]) : new Set<string>(),
  );
  const shownScopes = createMemo(() => [...new Set([...props.scopes, ...missing()])]);
  const failOf = (code: string | null): Failure => ({
    what: t("settings.connectors.provider.failed", { name: props.name }),
    detail: code ?? "",
  });
  const settled = (c: ExtensionConnection | null) => c?.status === "connected" && c.missing_scopes.length === 0;

  async function beginOAuth() {
    const connection = props.connection;
    if (!connection || !canStart()) return;
    setFailure(null);
    setTimedOut(false);
    setBusy(true);
    const answer = await props.start(connection);
    setBusy(false);
    if (!alive) return;
    if (!answer.ok) {
      setFailure(failOf(answer.code));
      return;
    }
    const mine = ++attemptSeq;
    const deadline = Date.now() + OAUTH_WAIT_MS;
    const before = JSON.stringify([connection.status, connection.granted_scopes, connection.account_label]);
    setWaitingUrl(answer.url);
    openBrowser(answer.url);
    const poll = async () => {
      if (!alive || mine !== attemptSeq) return;
      await props.refresh();
      if (!alive || mine !== attemptSeq) return;
      const current = props.connection;
      const changed = JSON.stringify([current?.status, current?.granted_scopes, current?.account_label]) !== before;
      if (settled(current) && changed) {
        stopWaiting();
        return;
      }
      if (Date.now() >= deadline) {
        stopWaiting();
        // Ya conectada con todos los permisos: nada que avisar aunque no se haya visto el cambio.
        if (!settled(current)) setTimedOut(true);
        return;
      }
      pollTimer = setTimeout(() => void poll(), OAUTH_POLL_MS);
    };
    pollTimer = setTimeout(() => void poll(), OAUTH_POLL_MS);
  }

  async function disconnect() {
    const connection = props.connection;
    if (!connection) return;
    setBusy(true);
    setFailure(null);
    const answer = await props.disconnect(connection);
    if (!alive) return;
    setBusy(false);
    if (!answer.ok) {
      setFailure(failOf(answer.code));
      return;
    }
    setConfirming(false);
  }

  const close = () => {
    stopWaiting();
    setConfirming(false);
    setTimedOut(false);
    setFailure(null);
    props.onOpenChange(false);
  };

  const accountSummary = () =>
    isConnected() ? [props.connection?.account_label, t("settings.connectors.provider.only_you")].filter(Boolean).join(" · ") : null;

  const notConnectedHelp = () => {
    switch (view()) {
      case "loading":
        return t("settings.extensions.connection.loading");
      case "unavailable":
        return t("settings.connectors.provider.unavailable");
      case "failed":
        return t("settings.extensions.connection.load_failed");
      case "not_offered":
        return t("settings.connectors.provider.not_offered", { name: props.name });
      default:
        return t("settings.connectors.provider.sign_in_help", { name: props.name });
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={(o) => (o ? props.onOpenChange(true) : close())}>
      <DialogContent class="grid max-h-[calc(100dvh-48px)] max-w-[560px] grid-rows-[auto_minmax(0,1fr)_auto] gap-0" data-connector-dialog={props.extensionId}>
        <div class="flex min-w-0 items-center gap-3 border-b border-border pb-4">
          <span class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface-muted text-neutral-950" aria-hidden="true">
            <MarcaConector name={props.name} mark={props.mark ?? undefined} size={22} />
          </span>
          <div class="grid min-w-0 flex-1 gap-0.5">
            <DialogTitle class="m-0 flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold">
              {isConnected() ? props.name : t("settings.connectors.provider.connect_title", { name: props.name })}
              <Show when={view() === "connected"}>
                <Badge tone="success">{t("settings.connectors.state.connected")}</Badge>
              </Show>
              <Show when={view() === "needs_reconnect"}>
                <Badge tone="warning">{t("settings.connectors.state.needs_reconnect")}</Badge>
              </Show>
              <Show when={view() === "missing_scopes"}>
                <Badge tone="warning">{t("settings.extensions.connection.missing_scopes_badge")}</Badge>
              </Show>
            </DialogTitle>
            <Show when={accountSummary() ?? props.summary}>
              {(text) => <Dialog.Description class="m-0 truncate text-xs text-neutral-500">{text()}</Dialog.Description>}
            </Show>
          </div>
        </div>
        <div class="grid min-h-0 gap-3 overflow-auto py-3">
          <Show when={view() === "needs_reconnect"}>
            <p class="m-0 text-ui text-warning-strong">{t("settings.connectors.provider.needs_reconnect_body", { name: props.name })}</p>
          </Show>
          <Show when={view() === "missing_scopes"}>
            <p class="m-0 text-ui text-warning-strong">{t("settings.extensions.connection.missing_scopes_body", { name: props.name })}</p>
          </Show>
          {/* También mientras se espera: quien vuelve porque el proveedor lo rechazó ve qué falta. */}
          <Show when={(view() === "not_connected" || view() === "needs_reconnect") && props.connection?.prerequisite}>
            {(p) => <ConnectionPrerequisite prerequisite={p()} />}
          </Show>
          <Show when={shownScopes().length > 0}>
            <div class="grid gap-2">
              <p class="m-0 text-xs font-medium text-neutral-950">{t("settings.extensions.connection.scopes_title", { name: props.name })}</p>
              <ScopeList scopes={shownScopes()} missing={missing()} />
            </div>
          </Show>
          <Show
            when={isConnected()}
            fallback={
              <Show
                when={waitingUrl()}
                fallback={
                  <div class="grid gap-2">
                    <Button class="w-full" disabled={!canStart()} onClick={() => void beginOAuth()}>
                      {t("settings.connectors.provider.sign_in", { name: props.name })}
                    </Button>
                    <p class="m-0 text-caption text-neutral-500">{notConnectedHelp()}</p>
                  </div>
                }
              >
                {(url) => <Waiting name={props.name} url={url()} onCancel={stopWaiting} />}
              </Show>
            }
          >
            <Show when={waitingUrl()}>{(url) => <Waiting name={props.name} url={url()} onCancel={stopWaiting} />}</Show>
            <Show when={confirming()}>
              <div class="grid gap-2 rounded-md border border-border bg-surface-muted px-3 py-2" data-connector-disconnect={props.extensionId}>
                <p class="m-0 text-xs text-neutral-950">{t("settings.connectors.provider.disconnect_body", { name: props.name })}</p>
                <div class="flex justify-end gap-2">
                  <Button variant="outline" size="compact" onClick={() => setConfirming(false)}>{t("settings.connectors.cancel")}</Button>
                  <Button variant="danger" size="compact" disabled={busy()} onClick={() => void disconnect()}>
                    {t("settings.connectors.provider.disconnect_yes", { name: props.name })}
                  </Button>
                </div>
              </div>
            </Show>
          </Show>
          <Show when={timedOut()}>
            <p class="m-0 text-ui text-warning-strong" role="status">{t("settings.connectors.provider.timed_out")}</p>
          </Show>
          <Show when={failure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>
        </div>
        <div class="flex items-center gap-2 border-t border-border pt-3">
          <Show when={isConnected() && props.connection?.can_disconnect}>
            <Button variant="ghost" size="sm" disabled={busy() || confirming()} onClick={() => setConfirming(true)}>
              {t("settings.connectors.disconnect")}
            </Button>
          </Show>
          <span class="flex-1" />
          <Show when={isConnected()}>
            <Button variant={view() === "connected" ? "secondary" : "primary"} size="sm" disabled={!canStart() || !!waitingUrl()} onClick={() => void beginOAuth()}>
              {waitingUrl() ? t("settings.connectors.provider.waiting", { name: props.name }) : t("settings.connectors.reconnect")}
            </Button>
          </Show>
          <Button variant={view() === "connected" ? "primary" : "outline"} size="sm" onClick={close}>
            {isConnected() ? t("settings.connectors.done") : t("settings.connectors.cancel")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Waiting(props: { name: string; url: string; onCancel: () => void }) {
  return (
    <div class="flex min-w-0 items-center gap-3" data-connector-waiting="">
      <div class="grid min-w-0 flex-1 gap-0.5">
        <span class="text-sm">{t("settings.connectors.provider.waiting", { name: props.name })}</span>
        <span class="text-ui text-neutral-500">
          <a class={ENLACE} href={props.url} onClick={(ev) => { ev.preventDefault(); openBrowser(props.url); }}>
            {t("settings.connectors.provider.open", { name: props.name })}
          </a>{" "}
          {t("settings.connectors.provider.waiting_hint")}
        </span>
      </div>
      <Button variant="outline" size="compact" onClick={props.onCancel}>{t("settings.connectors.cancel")}</Button>
    </div>
  );
}
