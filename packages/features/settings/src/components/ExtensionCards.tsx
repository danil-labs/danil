/**
 * Tarjetas de extensión (instalada y catálogo) y filas de propuestas para Configuración › Plugins.
 */
import AlertTriangle from "lucide-solid/icons/alert-triangle";
import Blocks from "lucide-solid/icons/blocks";
import Calendar from "lucide-solid/icons/calendar";
import Cloud from "lucide-solid/icons/cloud";
import FileText from "lucide-solid/icons/file-text";
import MessageSquare from "lucide-solid/icons/message-square";
import Package from "lucide-solid/icons/package";
import Shield from "lucide-solid/icons/shield";
import { For, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { toolMarkId } from "../../../../ui/src/toolMarkNames";
import { MarcaConector } from "../../../../ui/src/toolMarks";
import type { ExtensionConnection } from "../../../../platform-client/src/extension-connections.ts";
import {
  type AgentConnectionView,
  extensionFaces,
  extensionInstallable,
  extensionHasMessagingChannels,
  extensionIsLocalStdio,
  extensionRequiresSecretConnection,
  extensionHasWorkspaceScope,
  extensionWorkspaceScopeSummary,
  type ExtensionFace,
} from "../model/extensions";
import type { ExtensionCatalogItem, ExtensionProposal } from "../queries/extensions";

function ExtensionIcon(props: { item: ExtensionCatalogItem; name: string }) {
  if (!props.item.removable) return <Shield size={20} aria-hidden="true" />;
  const icon = props.item.display.icon ?? props.item.slug;
  // Una marca del catálogo de marcas (por `display.icon` o por el `slug` del plugin) la pinta `MarcaConector`;
  // el resto, un icono de Lucide.
  // Por `slug` solo en plugins revisados: uno privado de la organización no toma la marca de otro.
  const mark = toolMarkId(icon) ?? (props.item.publisher.tier === "organization" ? null : toolMarkId(props.item.slug));
  if (mark) return <MarcaConector name={props.name} mark={mark} size={20} />;
  switch (icon) {
    case "package":
      return <Package size={20} aria-hidden="true" />;
    case "message-square":
      return <MessageSquare size={20} aria-hidden="true" />;
    case "calendar":
      return <Calendar size={20} aria-hidden="true" />;
    case "cloud":
      return <Cloud size={20} aria-hidden="true" />;
    case "file-text":
      return <FileText size={20} aria-hidden="true" />;
    default:
      return <Blocks size={20} aria-hidden="true" />;
  }
}

function faceLabel(face: ExtensionFace): string {
  switch (face) {
    case "mcp":
      return t("settings.extensions.face.mcp");
    case "channel":
      return t("settings.extensions.face.channel");
    case "ui":
      return t("settings.extensions.face.ui");
    case "connections":
      return t("settings.extensions.face.connections");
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

/** «Disponible en …» de un plugin instalado; quien administra lo cambia desde aquí. */
function WorkspaceScopeRow(props: {
  item: ExtensionCatalogItem;
  activeWorkspaceId: string | null;
  isAdmin: boolean;
  busy: boolean;
  onEdit?: () => void;
}) {
  return (
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500" data-extension-workspace-scope="">
      <span class="min-w-0 truncate">
        {t("settings.extensions.workspaces.label")}{" "}
        <span class="font-medium text-neutral-700">{workspaceScopeLabel(props.item, props.activeWorkspaceId)}</span>
      </span>
      <Show when={props.isAdmin && props.item.removable && props.item.status === "active" && props.onEdit}>
        <Button type="button" variant="ghost" size="sm" disabled={props.busy} onClick={() => props.onEdit?.()}>
          {t("settings.extensions.workspaces.change")}
        </Button>
      </Show>
    </div>
  );
}

function actorLabel(actor: ExtensionProposal["requested_by_actor"]): string {
  if (actor === "task") return t("settings.extensions.proposal.actor_task");
  if (actor === "agent_run") return t("settings.extensions.proposal.actor_agent");
  return t("settings.extensions.proposal.actor_person");
}

export function ExtensionProposalRow(props: {
  proposal: ExtensionProposal;
  title: string;
  isAdmin: boolean;
  busy: boolean;
  working: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  return (
    <li class="flex flex-wrap items-center justify-between gap-3 px-4 py-3" data-extension-proposal={props.proposal.proposal_id}>
      <div class="grid min-w-0 flex-1 gap-1">
        <div class="flex flex-wrap items-center gap-2">
          <span class="truncate text-ui font-semibold text-neutral-950">{props.title}</span>
          <Badge forma="dato" tone="neutral">{props.proposal.extension_id}</Badge>
          <Badge tone="info">{actorLabel(props.proposal.requested_by_actor)}</Badge>
        </div>
        <Show when={props.proposal.reason}>
          {(reason) => <p class="m-0 text-xs text-neutral-500">{reason()}</p>}
        </Show>
      </div>
      <Show
        when={props.isAdmin}
        fallback={<Badge tone="neutral">{t("settings.extensions.proposal.pending_badge")}</Badge>}
      >
        <div class="flex shrink-0 items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={props.busy} onClick={() => props.onReject()}>
            {t("settings.extensions.action.reject")}
          </Button>
          <Button type="button" variant="primary" size="sm" disabled={props.busy} onClick={() => props.onApprove()}>
            {props.working ? t("settings.extensions.action.working") : t("settings.extensions.action.approve_install")}
          </Button>
        </div>
      </Show>
    </li>
  );
}

/** «Usar mi cuenta para los canales»: quién está designado y, si se puede, designarse o dejar de estarlo. */
function AgentConnectionRow(props: {
  view: AgentConnectionView;
  /** Designarse: persona admin con su cuenta ya conectada. */
  canDesignate: boolean;
  /** Dejar de usar la cuenta: quien está designado o cualquier admin. */
  canClear: boolean;
  busy: boolean;
  onDesignate: () => void;
  onClear: () => void;
}) {
  const label = () =>
    props.view.kind === "me"
      ? t("settings.extensions.agent_connection.me")
      : props.view.kind === "other"
        ? t("settings.extensions.agent_connection.other")
        : t("settings.extensions.agent_connection.none");
  return (
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500" data-extension-agent-connection={props.view.kind}>
      <span class="grid min-w-0 gap-0.5">
        <span class="font-medium text-neutral-700">{t("settings.extensions.agent_connection.title")}</span>
        <span class="min-w-0">{label()}</span>
      </span>
      <Show
        when={props.view.kind !== "me" && props.canDesignate}
        fallback={
          <Show when={props.view.kind !== "none" && props.canClear}>
            <Button type="button" variant="ghost" size="sm" disabled={props.busy} onClick={() => props.onClear()}>
              {t("settings.extensions.agent_connection.clear")}
            </Button>
          </Show>
        }
      >
        <Button type="button" variant="secondary" size="sm" disabled={props.busy} onClick={() => props.onDesignate()}>
          {t("settings.extensions.agent_connection.use_mine")}
        </Button>
      </Show>
    </div>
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
  agentConnection?: {
    view: AgentConnectionView;
    canDesignate: boolean;
    canClear: boolean;
    onDesignate: () => void;
    onClear: () => void;
  } | null;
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
  const needsReview = () => props.item.status === "needs_review";
  const needsReconnect = () => props.item.status === "needs_reconnect";
  const pendingConsent = () => props.item.status === "pending_consent";
  const paused = () => props.item.status === "paused";
  const active = () => props.item.status === "active";
  const isLocal = () => props.item.install_scope === "personal" || extensionIsLocalStdio(props.item);
  const hasSecretAuth = () => Boolean(props.onConnectSecret) && extensionRequiresSecretConnection(props.item);
  const secretNeedsConnect = () => hasSecretAuth() && (pendingConsent() || needsReconnect());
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
  const showFooter = () =>
    props.item.removable || Boolean(props.onConnectOAuth) || hasChannels() || (props.isAdmin && hasSecretAuth());

  return (
    <li
      class="flex min-w-0 flex-col gap-3.5 rounded-lg border border-border bg-surface-raised p-5 shadow-sm"
      data-extension-card={props.item.id}
      data-extension-installed="true"
    >
      <div class="flex items-start justify-between gap-3">
        <span class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface-muted text-neutral-950">
          <ExtensionIcon item={props.item} name={props.name} />
        </span>
        <div class="flex flex-wrap items-center justify-end gap-1.5">
          <Show when={!props.item.removable}>
            <Badge tone="neutral">{t("settings.extensions.badge.core")}</Badge>
          </Show>
          <Show when={isLocal()}>
            <Badge tone="neutral">{t("settings.extensions.badge.local")}</Badge>
          </Show>
          <Show when={pendingConsent()}>
            <Badge tone="warning">
              <AlertTriangle size={12} aria-hidden="true" />
              {t("settings.extensions.badge.pending_consent")}
            </Badge>
          </Show>
          <Show when={needsReview()}>
            <Badge tone="warning">
              <AlertTriangle size={12} aria-hidden="true" />
              {t("settings.extensions.badge.needs_review")}
            </Badge>
          </Show>
          <Show when={needsReconnect() || oauthNeedsReconnect()}>
            <Badge tone="warning">
              <AlertTriangle size={12} aria-hidden="true" />
              {t("settings.extensions.badge.needs_reconnect")}
            </Badge>
          </Show>
          <Show when={paused()}>
            <Badge tone="warning">
              {t("settings.extensions.badge.paused")}
            </Badge>
          </Show>
          <Show when={props.item.available_in_workspace === false}>
            <Badge tone="neutral">{t("settings.extensions.workspaces.badge_unavailable")}</Badge>
          </Show>
          <Show when={oauthConnected()}>
            <Badge tone="success">{t("settings.connectors.state.connected")}</Badge>
          </Show>
          <Show when={props.item.removable && active() && !oauthConnected() && !oauthNeedsReconnect()}>
            <Badge tone="success">{t("settings.extensions.badge.installed")}</Badge>
          </Show>
        </div>
      </div>

      <div class="grid min-w-0 gap-1">
        <div class="flex items-baseline gap-2">
          <h4 class="m-0 truncate text-lead font-semibold text-neutral-950">{props.name}</h4>
          <span class="shrink-0 font-mono text-caption text-neutral-500">v{props.item.version}</span>
        </div>
        <p class="m-0 text-ui leading-relaxed text-neutral-500">{props.summary}</p>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <For each={extensionFaces(props.item)}>
          {(face) => <Badge forma="dato" tone="neutral">{faceLabel(face)}</Badge>}
        </For>
      </div>

      <Show when={extensionHasWorkspaceScope(props.item)}>
        <WorkspaceScopeRow
          item={props.item}
          activeWorkspaceId={props.activeWorkspaceId ?? null}
          isAdmin={props.isAdmin}
          busy={props.busy}
          onEdit={props.onEditWorkspaces}
        />
      </Show>

      <Show when={props.agentConnection}>
        {(agent) => (
          <AgentConnectionRow
            view={agent().view}
            canDesignate={agent().canDesignate}
            canClear={agent().canClear}
            busy={props.busy}
            onDesignate={agent().onDesignate}
            onClear={agent().onClear}
          />
        )}
      </Show>

      <Show when={showFooter()}>
        <div class="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <span class="min-w-0 flex-1 truncate font-mono text-caption text-neutral-500">
            {oauthAccount() || props.item.publisher.name || props.item.publisher.id}
          </span>
          <div class="flex flex-wrap items-center gap-2">
            <Show when={props.onConnectOAuth}>
              <Button
                type="button"
                variant={oauthConnected() ? "secondary" : "primary"}
                size="sm"
                disabled={props.busy}
                onClick={() => props.onConnectOAuth?.()}
              >
                {oauthActionLabel()}
              </Button>
            </Show>
            <Show when={hasChannels()}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={props.busy}
                onClick={() => props.onOpenChannels?.()}
              >
                {t("settings.extensions.action.connect")}
              </Button>
            </Show>
            <Show when={props.isAdmin && hasSecretAuth()}>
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
            <Show when={props.isAdmin && props.item.removable}>
              <Show when={needsReview()}>
                <Button type="button" variant="primary" size="sm" disabled={props.busy} onClick={() => props.onReviewReactivate()}>
                  {props.working ? t("settings.extensions.action.working") : t("settings.extensions.action.review_reactivate")}
                </Button>
              </Show>
              <Show
                when={props.confirming}
                fallback={
                  <Button type="button" variant="ghost" size="sm" disabled={props.busy} onClick={() => props.onStartRemove()}>
                    {t("settings.extensions.action.remove")}
                  </Button>
                }
              >
                <Button type="button" variant="outline" size="sm" disabled={props.busy} onClick={() => props.onCancelRemove()}>
                  {t("settings.extensions.action.cancel")}
                </Button>
                <Button type="button" variant="danger" size="sm" disabled={props.busy} onClick={() => props.onConfirmRemove()}>
                  {props.working ? t("settings.extensions.action.working") : t("settings.extensions.action.confirm_remove")}
                </Button>
              </Show>
            </Show>
          </div>
        </div>
      </Show>
    </li>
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
  return (
    <li
      class="flex min-w-0 flex-col gap-3.5 rounded-lg border border-border bg-surface-raised p-5 shadow-sm transition-[border-color,box-shadow] duration-150 ease-out hover:border-border-strong hover:shadow-md"
      data-extension-card={props.item.id}
      data-extension-installed="false"
    >
      <div class="flex items-start justify-between gap-3">
        <span class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface-muted text-neutral-950">
          <ExtensionIcon item={props.item} name={props.name} />
        </span>
        <Badge forma="dato" tone="neutral">v{props.item.version}</Badge>
      </div>

      <div class="grid min-w-0 gap-1">
        <h4 class="m-0 truncate text-lead font-semibold text-neutral-950">{props.name}</h4>
        <p class="m-0 text-ui leading-relaxed text-neutral-500">{props.summary}</p>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <For each={extensionFaces(props.item)}>
          {(face) => <Badge forma="dato" tone="neutral">{faceLabel(face)}</Badge>}
        </For>
      </div>

      <Show when={props.planLocked}>
        <p class="m-0 rounded-md border border-border bg-surface-muted px-3 py-2 text-xs text-neutral-700" data-extension-plan-notice="">
          {t("settings.extensions.plan_required_pro")}
        </p>
      </Show>

      <div class="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3">
        <span class="truncate font-mono text-caption text-neutral-500">
          {props.item.publisher.name ?? props.item.publisher.id}
        </span>
        <Show when={extensionInstallable(props.item)} fallback={<Badge tone="neutral">{t("settings.extensions.badge.coming_soon")}</Badge>}>
        <Show
          when={props.isAdmin}
          fallback={<Badge tone="neutral">{t("settings.extensions.badge.admin_only")}</Badge>}
        >
          <Button type="button" variant="secondary" size="sm" disabled={props.busy || props.planLocked} onClick={() => props.onInstall()}>
            {props.working ? t("settings.extensions.action.working") : t("settings.extensions.action.install")}
          </Button>
        </Show>
        </Show>
      </div>
    </li>
  );
}
