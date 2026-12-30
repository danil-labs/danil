/**
 * Diálogo de la cuenta OAuth de un plugin. Todo sale del manifiesto (nombre, resumen, permisos que pide)
 * y de `GET /v1/extensions/{id}/connections` (estado, cuenta, `can_connect`, `can_disconnect`); conectar
 * y desconectar van por `/v1/extensions/{id}/connections/{connection_id}`. Nada fijo por proveedor.
 */
import { createMemo, createSignal, Match, onCleanup, Show, Switch } from "solid-js";
import { openExternalHttpsUrl } from "../../../../host/src/file-preview.ts";
import { ActionDialog } from "../../../../ui/src/ActionDialog";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Callout } from "../../../../ui/src/Callout";
import { ExternalLink } from "../../../../ui/src/ExternalLink";
import { type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { PermissionList } from "../../../../ui/src/PermissionList";
import { PluginMark } from "../../../../ui/src/PluginMark.tsx";
import type { PluginMarkSource } from "../../../../ui/src/pluginMark.ts";
import { Skeleton } from "../../../../ui/src/Skeleton";
import { Spinner } from "../../../../ui/src/Spinner";
import { StatusNote } from "../../../../ui/src/StatusNote";
import type {
  ExtensionConnection,
  ExtensionReconnectRequest,
} from "../../../../platform-client/src/extension-connections.ts";
import { OAUTH_POLL_MS, OAUTH_WAIT_MS } from "../model/connectors";
import type { ExtensionOAuthConnection } from "../model/extensions";
import { connectionPermissions } from "../model/extension-permissions";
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

export function ProviderConnectorDialog(props: {
  extensionId: string;
  name: string;
  /** Qué hace el plugin, ya localizado desde su manifiesto. */
  summary: string;
  mark: PluginMarkSource;
  /** La conexión que declara el manifiesto: qué permisos pide y con qué palabras. */
  declared: ExtensionOAuthConnection | null;
  state: ExtensionConnectionsState;
  connection: ExtensionConnection | null;
  /** El `409 integration_needs_reconnect` que trajo aquí a la persona (con su `reason`). */
  reconnect: ExtensionReconnectRequest | null;
  onClose: () => void;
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
  const permissions = createMemo(() => connectionPermissions(props.declared, missing(), lengua()));
  const failOf = (what: string, code: string | null): Failure => ({ what, detail: code ?? "" });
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
      setFailure(failOf(t("settings.connectors.provider.failed", { name: props.name }), answer.code));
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
      setFailure(failOf(t("settings.connectors.provider.disconnect_failed", { name: props.name }), answer.code));
      return;
    }
    setConfirming(false);
  }

  const close = () => {
    stopWaiting();
    setConfirming(false);
    setTimedOut(false);
    setFailure(null);
    props.onClose();
  };

  const closed = () => view() === "not_offered" || view() === "unavailable" || view() === "failed";

  const description = () => {
    if (!isConnected()) return props.summary;
    const account = props.connection?.account_label;
    return account
      ? t("settings.connectors.provider.account", { account })
      : t("settings.connectors.provider.account_private");
  };

  const permissionItems = () => [
    ...permissions().items,
    ...(permissions().identity ? [{ label: t("settings.extensions.scope.identity"), missing: permissions().identityMissing }] : []),
  ];
  const permissionNote = () => {
    if (!permissions().unexplained) return undefined;
    return permissionItems().length > 0
      ? t("settings.extensions.connection.more_permissions", { name: props.name })
      : t("settings.extensions.connection.permissions_there", { name: props.name });
  };

  const actions = () => (
    <Switch
      fallback={
        <>
          <Button variant="outline" size="sm" onClick={close}>{t("settings.connectors.cancel")}</Button>
          <Button size="sm" disabled={!canStart()} onClick={() => void beginOAuth()}>
            {isConnected() ? t("settings.connectors.reconnect") : t("settings.connectors.connect")}
          </Button>
        </>
      }
    >
      <Match when={confirming()}>
        <Button variant="outline" size="sm" disabled={busy()} onClick={() => { setFailure(null); setConfirming(false); }}>{t("settings.connectors.cancel")}</Button>
        <Button variant="danger" size="sm" disabled={busy()} onClick={() => void disconnect()}>{t("settings.connectors.disconnect")}</Button>
      </Match>
      <Match when={waitingUrl()}>
        <Button variant="outline" size="sm" onClick={stopWaiting}>{t("settings.connectors.cancel")}</Button>
        <Button size="sm" disabled>
          <Spinner size={14} />
          {t("settings.connectors.provider.waiting_short")}
        </Button>
      </Match>
      <Match when={closed()}>
        <Button variant="outline" size="sm" onClick={close}>{t("settings.connectors.close")}</Button>
        <Show when={view() === "failed"}>
          <Button size="sm" onClick={() => void props.refresh()}>{t("settings.extensions.action.retry")}</Button>
        </Show>
      </Match>
      <Match when={view() === "connected"}>
        <Button variant="secondary" size="sm" disabled={!canStart()} onClick={() => void beginOAuth()}>{t("settings.connectors.reconnect")}</Button>
        <Button size="sm" onClick={close}>{t("settings.connectors.done")}</Button>
      </Match>
    </Switch>
  );

  return (
    <ActionDialog
      open
      onClose={close}
      size="md"
      lead={<PluginMark source={props.mark} />}
      title={isConnected() ? props.name : t("settings.connectors.provider.connect_title", { name: props.name })}
      badge={
        <Switch>
          <Match when={view() === "connected"}><Badge tone="success">{t("settings.connectors.state.connected")}</Badge></Match>
          <Match when={view() === "needs_reconnect"}><Badge tone="warning">{t("settings.connectors.state.needs_reconnect")}</Badge></Match>
          <Match when={view() === "missing_scopes"}><Badge tone="warning">{t("settings.extensions.connection.missing_scopes_badge")}</Badge></Match>
        </Switch>
      }
      description={description()}
      data-connector-dialog={props.extensionId}
      actions={actions()}
      aside={
        <Show when={isConnected() && props.connection?.can_disconnect && !confirming() && !waitingUrl()}>
          <Button variant="ghost" size="sm" disabled={busy()} onClick={() => { setFailure(null); setConfirming(true); }}>{t("settings.connectors.disconnect")}</Button>
        </Show>
      }
    >
      <Show when={failure()}>{(f) => <StatusNote class="py-0 pr-0" status={statusFromFailure(f())} />}</Show>
      {/* Fuera de los estados: si una consulta falla mientras se espera, el enlace para volver sigue aquí. */}
      <Show when={waitingUrl()}>
        {(url) => (
          <Callout title={t("settings.connectors.provider.waiting", { name: props.name })} role="status" data-connector-waiting="">
            {t("settings.connectors.provider.waiting_hint")}{" "}
            <ExternalLink url={url()}>{t("settings.connectors.provider.open")}</ExternalLink>
          </Callout>
        )}
      </Show>
      <Show
        when={!confirming()}
        fallback={
          <Callout
            tone="warning"
            title={t("settings.connectors.provider.disconnect_title", { name: props.name })}
            data-connector-disconnect={props.extensionId}
          >
            {t("settings.connectors.provider.disconnect_body")}
          </Callout>
        }
      >
        <Switch>
          <Match when={view() === "loading"}>
            <div role="status" aria-label={t("settings.extensions.connection.loading")}><Skeleton filas={3} /></div>
          </Match>
          {/* Mientras se espera, la consulta se repite sola: un fallo suelto no pide nada a la persona. */}
          <Match when={view() === "failed" && !waitingUrl()}>
            <StatusNote class="py-0 pr-0" status={statusFromFailure(failOf(t("settings.extensions.connection.load_failed"), props.state.kind === "failed" ? props.state.code : null))} />
          </Match>
          <Match when={view() === "unavailable"}>
            <Callout>{t("settings.connectors.provider.unavailable")}</Callout>
          </Match>
          <Match when={view() === "not_offered"}>
            <Callout>{t("settings.connectors.provider.not_offered", { name: props.name })}</Callout>
          </Match>
          <Match when={true}>
            <Show when={timedOut()}>
              <Callout tone="warning" role="status">{t("settings.connectors.provider.timed_out")}</Callout>
            </Show>
            <Show when={view() === "needs_reconnect" && !waitingUrl()}>
              <Callout tone="warning">{t("settings.connectors.provider.needs_reconnect_body", { name: props.name })}</Callout>
            </Show>
            <Show when={view() === "missing_scopes" && !waitingUrl()}>
              <Callout tone="warning">{t("settings.extensions.connection.missing_scopes_body", { name: props.name })}</Callout>
            </Show>
            {/* También mientras se espera: quien vuelve porque el proveedor lo rechazó ve qué falta. */}
            <Show when={(view() === "not_connected" || view() === "needs_reconnect") && props.connection?.prerequisite}>
              {(p) => <ConnectionPrerequisite prerequisite={p()} />}
            </Show>
            <Show when={permissionItems().length > 0 || permissionNote()}>
              <PermissionList
                title={t(view() === "connected" || view() === "missing_scopes" ? "settings.extensions.connection.scopes_title_connected" : "settings.extensions.connection.scopes_title")}
                items={permissionItems()}
                missingLabel={t("settings.extensions.scope.missing")}
                note={permissionNote()}
              />
            </Show>
            <Show when={view() === "not_connected"}>
              <p class="m-0 text-xs text-neutral-500">{t("settings.connectors.provider.sign_in_help", { name: props.name })}</p>
            </Show>
          </Match>
        </Switch>
      </Show>
    </ActionDialog>
  );
}
