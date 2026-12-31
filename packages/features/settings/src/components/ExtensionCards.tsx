/**
 * Tarjetas de plugin (instalado y catálogo) y filas de propuestas para Configuración › Plugins.
 */
import AlertTriangle from "lucide-solid/icons/alert-triangle";
import { children, For, type JSX, Match, Show, Switch } from "solid-js";
import { ActionRow } from "../../../../ui/src/ActionRow";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Callout } from "../../../../ui/src/Callout";
import { t } from "../../../../ui/src/lib/i18n";
import { PluginMark } from "../../../../ui/src/PluginMark.tsx";
import type { ExtensionConnection } from "../../../../platform-client/src/extension-connections.ts";
import { ConnectionPrerequisite } from "./ConnectionPrerequisite";
import { ExtensionFact } from "./ExtensionFact";
import { ExtensionLimitations } from "./ExtensionLimitations";
import { ExtensionAgentConnection, type ExtensionAgentConnectionProps } from "./ExtensionAgentConnection";
import {
  extensionDirectWrites,
  extensionFaces,
  extensionInstallable,
  extensionHasMessagingChannels,
  extensionIsLocalStdio,
  extensionLimitations,
  extensionMarkSource,
  extensionOAuthConnections,
  extensionRequiresSecretConnection,
  extensionHasWorkspaceScope,
  extensionWorkspaceScopeSummary,
  type ExtensionFace,
} from "../model/extensions";
import type { ExtensionCatalogItem, ExtensionProposal } from "../queries/extensions";

/** Dónde trabaja el plugin; que tenga cuenta ya lo dicen su estado y su botón. */
function faceLabel(face: ExtensionFace): string | null {
  switch (face) {
    case "mcp":
      return t("settings.extensions.face.mcp");
    case "channel":
      return t("settings.extensions.face.channel");
    case "ui":
      return t("settings.extensions.face.ui");
    case "connections":
      return null;
  }
}

function workspaceScopeLabel(item: ExtensionCatalogItem, activeWorkspaceId: string | null): string {
  const summary = extensionWorkspaceScopeSummary(item.workspace_ids, activeWorkspaceId);
  if (summary.kind === "all") return t("settings.extensions.workspaces.summary_all");
  if (summary.kind === "this") return t("settings.extensions.workspaces.summary_this");
  return summary.count === 1
    ? t("settings.extensions.workspaces.summary_one")
    : t("settings.extensions.workspaces.summary_many", { count: summary.count });
}

function actorLabel(actor: ExtensionProposal["requested_by_actor"]): string {
  if (actor === "task") return t("settings.extensions.proposal.actor_task");
  if (actor === "agent_run") return t("settings.extensions.proposal.actor_agent");
  return t("settings.extensions.proposal.actor_person");
}

export function ExtensionProposalRow(props: {
  proposal: ExtensionProposal;
  /** El plugin del catálogo; `null` si ya no está. */
  item: ExtensionCatalogItem | null;
  title: string;
  isAdmin: boolean;
  busy: boolean;
  working: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  return (
    <li class="flex min-w-0 flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center" data-extension-proposal={props.proposal.proposal_id}>
      <div class="flex min-w-0 flex-1 items-start gap-3">
        <PluginMark source={props.item ? extensionMarkSource(props.item) : { slug: "" }} />
        <div class="grid min-w-0 flex-1 gap-0.5">
          <span class="text-ui font-semibold wrap-anywhere text-neutral-950">{props.title}</span>
          <span class="text-xs text-neutral-500">{actorLabel(props.proposal.requested_by_actor)}</span>
          <Show when={props.proposal.reason}>
            {(reason) => <p class="m-0 text-xs text-neutral-700 wrap-anywhere">{reason()}</p>}
          </Show>
          <Show when={props.item}>
            {(item) => <DirectWritesDisclosure writes={extensionDirectWrites(item())} />}
          </Show>
        </div>
      </div>
      <Show
        when={props.isAdmin}
        fallback={<Badge tone="neutral" class="self-start sm:self-center">{t("settings.extensions.proposal.pending_badge")}</Badge>}
      >
        <ActionRow>
          <Button type="button" variant="outline" size="sm" disabled={props.busy} onClick={() => props.onReject()}>
            {t("settings.extensions.action.reject")}
          </Button>
          {/* Sin su ficha no se sabe qué se instalaría: solo se puede rechazar. */}
          <Show when={props.item}>
            <Button type="button" size="sm" disabled={props.busy} onClick={() => props.onApprove()}>
              {props.working ? t("settings.extensions.action.installing") : t("settings.extensions.action.approve_install")}
            </Button>
          </Show>
        </ActionRow>
      </Show>
    </li>
  );
}

/** El marco de las dos tarjetas: marca y estado arriba, qué es, y las acciones al pie. */
function ExtensionFrame(props: {
  item: ExtensionCatalogItem;
  name: string;
  summary: string;
  installed: boolean;
  badges?: JSX.Element;
  children?: JSX.Element;
  /** El pie; sin acciones no hay raya. */
  footer?: JSX.Element;
  /** A la izquierda del pie (quitar). */
  footerAside?: JSX.Element;
  /** Sobre los botones: lo que se está confirmando. */
  footerNote?: JSX.Element;
}) {
  const faces = () => extensionFaces(props.item).flatMap((face) => faceLabel(face) ?? []);
  const limitations = () => extensionLimitations(props.item);
  const footer = children(() => props.footer);
  const aside = children(() => props.footerAside);
  return (
    <li
      class="flex min-w-0 flex-col gap-3.5 rounded-lg border border-border bg-surface-raised p-5 shadow-sm"
      data-extension-card={props.item.id}
      data-extension-installed={props.installed ? "true" : "false"}
    >
      <div class="flex items-start justify-between gap-3">
        <PluginMark source={extensionMarkSource(props.item)} />
        <div class="flex min-w-0 flex-wrap items-center justify-end gap-1.5">{props.badges}</div>
      </div>
      <div class="grid min-w-0 gap-1">
        <h4 class="m-0 min-w-0 text-lead font-semibold wrap-anywhere text-neutral-950">{props.name}</h4>
        <p class="m-0 text-ui leading-relaxed text-neutral-500 wrap-anywhere">{props.summary}</p>
      </div>
      <Show when={faces().length > 0}>
        <p class="m-0 text-xs text-neutral-500">
          <span class="font-medium text-neutral-950">{t("settings.extensions.face.title")}</span> {faces().join(" · ")}
        </p>
      </Show>
      <ExtensionLimitations limitations={limitations()} serviceName={props.name} />
      {props.children}
      <Show when={footer.toArray().some(Boolean) || aside.toArray().some(Boolean)}>
        <div class="mt-auto grid gap-2 border-t border-border pt-3" data-extension-actions="">
          {props.footerNote}
          <ActionRow aside={aside()}>{footer()}</ActionRow>
        </div>
      </Show>
    </li>
  );
}

export function InstalledExtensionCard(props: {
  item: ExtensionCatalogItem;
  name: string;
  summary: string;
  isAdmin: boolean;
  busy: boolean;
  working: boolean;
  confirming: boolean;
  /** La conexión de cuenta del plugin resuelta por el servidor (`null` sin cargar o sin cuenta OAuth). */
  oauthConnection?: ExtensionConnection | null;
  /** Las cuentas opcionales (`ExtensionOptionalAccounts`). */
  optionalAccounts?: JSX.Element;
  /** «Cuenta para los canales»; `null` si el plugin no tiene cara Canal con `oauth2`. */
  agentConnection?: Omit<ExtensionAgentConnectionProps, "busy"> | null;
  activeWorkspaceId?: string | null;
  onEditWorkspaces?: () => void;
  onReviewReactivate: () => void;
  onConnectSecret?: () => void;
  onConnectOAuth?: () => void;
  onOpenChannels?: () => void;
  onStartRemove: () => void;
  onCancelRemove: () => void;
  onConfirmRemove: () => void;
}) {
  const status = () => props.item.status;
  const needsReview = () => status() === "needs_review";
  const isLocal = () => props.item.install_scope === "personal" || extensionIsLocalStdio(props.item);
  const hasSecretAuth = () => props.isAdmin && Boolean(props.onConnectSecret) && extensionRequiresSecretConnection(props.item);
  const secretNeedsConnect = () => hasSecretAuth() && (status() === "pending_consent" || status() === "needs_reconnect");
  const hasChannels = () => Boolean(props.onOpenChannels) && extensionHasMessagingChannels(props.item);
  const oauthConnected = () => props.oauthConnection?.status === "connected";
  const oauthNeedsReconnect = () => props.oauthConnection?.status === "needs_reconnect";
  const oauthAccount = () =>
    oauthConnected() || oauthNeedsReconnect() ? props.oauthConnection?.account_label ?? null : null;
  const oauthActionLabel = () =>
    oauthNeedsReconnect()
      ? t("settings.connectors.reconnect")
      : oauthConnected()
        ? t("settings.connectors.manage")
        : t("settings.extensions.action.connect");
  // El servidor manda; mientras no responde, el manifiesto. Con la cuenta conectada ya no hace falta.
  const prerequisite = () =>
    props.onConnectOAuth && !oauthConnected()
      ? props.oauthConnection?.prerequisite ?? extensionOAuthConnections(props.item)[0]?.prerequisite
      : null;
  const canRemove = () => props.isAdmin && props.item.removable;
  const hasActions = () => props.confirming || Boolean(props.onConnectOAuth) || hasChannels() || hasSecretAuth() || (canRemove() && needsReview());

  /** Un solo estado por tarjeta: el que pide algo antes que el que informa. */
  const warning = () => {
    if (needsReview()) return t("settings.extensions.badge.needs_review");
    if (status() === "needs_reconnect" || oauthNeedsReconnect()) return t("settings.extensions.badge.needs_reconnect");
    if (status() === "pending_consent") return t("settings.extensions.badge.pending_consent");
    if (status() === "paused") return t("settings.extensions.badge.paused");
    return null;
  };

  return (
    <ExtensionFrame
      item={props.item}
      name={props.name}
      summary={props.summary}
      installed
      badges={
        <>
          <Show when={isLocal()}>
            <Badge tone="neutral">{t("settings.extensions.badge.local")}</Badge>
          </Show>
          <Show when={props.item.available_in_workspace === false}>
            <Badge tone="neutral">{t("settings.extensions.workspaces.badge_unavailable")}</Badge>
          </Show>
          <Switch>
            <Match when={!props.item.removable}>
              <Badge tone="neutral">{t("settings.extensions.badge.core")}</Badge>
            </Match>
            <Match when={warning()}>
              {(label) => (
                <Badge tone="warning">
                  <AlertTriangle size={12} aria-hidden="true" />
                  {label()}
                </Badge>
              )}
            </Match>
            <Match when={oauthConnected()}>
              <Badge tone="success">{t("settings.connectors.state.connected")}</Badge>
            </Match>
            <Match when={status() === "active"}>
              <Badge tone="success">{t("settings.extensions.badge.installed")}</Badge>
            </Match>
          </Switch>
        </>
      }
      footerAside={
        <Show when={canRemove() && !props.confirming}>
          <Button type="button" variant="ghost" size="sm" disabled={props.busy} onClick={() => props.onStartRemove()}>
            {t("settings.extensions.action.remove")}
          </Button>
        </Show>
      }
      footerNote={
        <Show when={props.confirming}>
          <p class="m-0 text-xs text-neutral-700" role="status">{t("settings.extensions.remove_body", { name: props.name })}</p>
        </Show>
      }
      footer={
        <Show when={hasActions()}>
          <Show
            when={!props.confirming}
            fallback={
              <>
                <Button type="button" variant="outline" size="sm" disabled={props.busy} onClick={() => props.onCancelRemove()}>
                  {t("settings.extensions.action.cancel")}
                </Button>
                <Button type="button" variant="danger" size="sm" disabled={props.busy} onClick={() => props.onConfirmRemove()}>
                  {props.working ? t("settings.extensions.action.removing") : t("settings.extensions.action.confirm_remove")}
                </Button>
              </>
            }
          >
            <Show when={hasChannels()}>
              <Button type="button" variant="secondary" size="sm" disabled={props.busy} onClick={() => props.onOpenChannels?.()}>
                {t("settings.extensions.action.channels")}
              </Button>
            </Show>
            <Show when={hasSecretAuth()}>
              <Button
                type="button"
                variant={secretNeedsConnect() && !props.onConnectOAuth ? "primary" : "secondary"}
                size="sm"
                disabled={props.busy}
                onClick={() => props.onConnectSecret?.()}
              >
                {props.onConnectOAuth
                  ? t("settings.extensions.action.api_token")
                  : secretNeedsConnect()
                    ? t("settings.extensions.action.connect")
                    : t("settings.connectors.manage")}
              </Button>
            </Show>
            <Show when={props.onConnectOAuth}>
              <Button
                type="button"
                variant={oauthConnected() || needsReview() ? "secondary" : "primary"}
                size="sm"
                disabled={props.busy}
                onClick={() => props.onConnectOAuth?.()}
              >
                {oauthActionLabel()}
              </Button>
            </Show>
            <Show when={canRemove() && needsReview()}>
              <Button type="button" size="sm" disabled={props.busy} onClick={() => props.onReviewReactivate()}>
                {props.working ? t("settings.extensions.action.working") : t("settings.extensions.action.review_reactivate")}
              </Button>
            </Show>
          </Show>
        </Show>
      }
    >
      <Show when={oauthAccount()}>
        {(account) => <ExtensionFact label={t("settings.extensions.account")} value={account()} />}
      </Show>
      {props.optionalAccounts}
      <Show when={extensionHasWorkspaceScope(props.item)}>
        <div data-extension-workspace-scope="">
          <ExtensionFact
            label={t("settings.extensions.workspaces.label")}
            value={workspaceScopeLabel(props.item, props.activeWorkspaceId ?? null)}
          >
            <Show when={canRemove() && status() === "active" && props.onEditWorkspaces}>
              <Button type="button" variant="ghost" size="sm" disabled={props.busy} onClick={() => props.onEditWorkspaces?.()}>
                {t("settings.extensions.workspaces.change")}
              </Button>
            </Show>
          </ExtensionFact>
        </div>
      </Show>
      <Show when={props.agentConnection}>{(agent) => <ExtensionAgentConnection {...agent()} busy={props.busy} />}</Show>
      <Show when={prerequisite()}>{(p) => <ConnectionPrerequisite prerequisite={p()} />}</Show>
    </ExtensionFrame>
  );
}

function DirectWritesDisclosure(props: { writes: readonly string[] }) {
  return (
    <Show when={props.writes.length > 0}>
      <details class="rounded-md border border-border bg-surface px-3 py-2 text-xs text-neutral-500" data-extension-direct-writes="">
        <summary class="cursor-pointer font-medium text-neutral-950">
          {t("settings.extensions.direct_writes.title", { count: props.writes.length })}
        </summary>
        <ul class="mt-1.5 mb-0 grid list-disc gap-1 pl-4 font-mono text-xs text-neutral-700">
          <For each={props.writes}>{(entry) => <li class="wrap-anywhere">{entry}</li>}</For>
        </ul>
      </details>
    </Show>
  );
}

export function AvailableExtensionCard(props: {
  item: ExtensionCatalogItem;
  name: string;
  summary: string;
  isAdmin: boolean;
  planLocked: boolean;
  busy: boolean;
  working: boolean;
  onInstall: () => void;
}) {
  const directWrites = () => extensionDirectWrites(props.item);
  return (
    <ExtensionFrame
      item={props.item}
      name={props.name}
      summary={props.summary}
      installed={false}
      badges={
        <Show when={!extensionInstallable(props.item)}>
          <Badge tone="neutral">{t("settings.extensions.badge.coming_soon")}</Badge>
        </Show>
      }
      footer={
        <Show when={props.isAdmin && extensionInstallable(props.item)}>
          <Button type="button" variant="secondary" size="sm" disabled={props.busy || props.planLocked} onClick={() => props.onInstall()}>
            {props.working ? t("settings.extensions.action.installing") : t("settings.extensions.action.install")}
          </Button>
        </Show>
      }
    >
      <Show when={props.planLocked}>
        <Callout data-extension-plan-notice="">{t("settings.extensions.plan_required_pro")}</Callout>
      </Show>
      <Show when={!props.planLocked && extensionOAuthConnections(props.item)[0]?.prerequisite}>
        {(p) => <ConnectionPrerequisite prerequisite={p()} />}
      </Show>
      <DirectWritesDisclosure writes={directWrites()} />
    </ExtensionFrame>
  );
}
