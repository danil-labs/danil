/**
 * Configuración › Extensiones: superficie única de plugins (Instaladas y Catálogo),
 * propuestas pendientes, cara Auth («Conectar» OAuth personal, secreto sellado o canales),
 * instalación/baja (solo admin), plugins privados de la org y servidores MCP locales.
 */
import "../../../../ui/src/locales/danilPhrases";
import "../../../../ui/src/locales/settingsPhrases";
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { TOOL_LABELS } from "../../../../ui/src/toolMarkNames";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { isOAuthConnectorId, providerStatus, type OAuthConnectorId } from "../model/connectors";
import {
  extensionActionErrorKind,
  extensionIsLocalStdio,
  extensionOAuthProvider,
  extensionRequiresSecretConnection,
  findExtensionByIntent,
  localizedExtensionText,
  partitionExtensions,
  pendingExtensionProposals,
  requiresPlanUpgrade,
  type PlatformScopeResolver,
} from "../model/extensions";
import { clearConnectorIntent, connectorIntent } from "../queries/connector-intent";
import { type ConnectionsScope, NO_SCOPE, sameScope } from "../queries/connections-store";
import { createExtensionOAuth } from "../queries/extension-oauth";
import {
  approveOrgExtensionProposal,
  installOrgExtension,
  loadExtensionsSnapshot,
  rejectOrgExtensionProposal,
  removeOrgExtension,
  syncLocalEngineExtensions,
  uninstallLocalEngineExtension,
  type ExtensionCatalogItem,
  type ExtensionProposal,
  type ExtensionsCallOptions,
} from "../queries/extensions";
import { actionFailure, isExtensionNotice } from "./extension-failures";
import { AvailableExtensionCard, ExtensionProposalRow, InstalledExtensionCard } from "./ExtensionCards";
import { ExtensionSecretDialog } from "./ExtensionSecretDialog";
import { ExtensionSection, PrivateExtensionsSection } from "./ExtensionSection";
import { McpServersSection } from "./McpServersSection";
import { PrivateExtensionDialog } from "./PrivateExtensionDialog";
import { ProviderConnectorDialog } from "./ProviderConnectorDialog";

/** Nombre visible de un proveedor OAuth antes de que cargue el catálogo (Jira y Confluence comparten la marca Atlassian). */
function providerName(provider: OAuthConnectorId): string {
  if (provider === "jira" || provider === "confluence") return t(`settings.connectors.${provider}.name`);
  return TOOL_LABELS[provider as keyof typeof TOOL_LABELS] ?? provider;
}

export default function Extensions(props: {
  workspace?: string | null;
  context?: string | null;
  resolvePlatformContext?: PlatformScopeResolver;
  onOpenChannels?: () => void;
  onOpenConnectors?: () => void;
}) {
  const scope = createMemo(() => {
    const resolved = props.resolvePlatformContext?.(props.workspace ?? null, props.context ?? null);
    return {
      context: resolved?.contextId ?? props.context ?? null,
      orgId: resolved?.orgId ?? null,
      workspaceId: resolved?.workspaceId ?? null,
    };
  });
  const connectionsScope = createMemo<ConnectionsScope>(
    () => ({ contextId: scope().context, workspaceId: scope().workspaceId }),
    NO_SCOPE,
    { equals: sameScope },
  );
  const scopeKey = createMemo(() => `${scope().context ?? ""}|${scope().orgId ?? ""}|${scope().workspaceId ?? ""}`);

  const [items, setItems] = createSignal<ExtensionCatalogItem[]>([]);
  const [proposals, setProposals] = createSignal<ExtensionProposal[]>([]);
  const [isAdmin, setIsAdmin] = createSignal(false);
  const [plan, setPlan] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [loadFailure, setLoadFailure] = createSignal<Failure | null>(null);
  const [mutationFailure, setMutationFailure] = createSignal<Failure | null>(null);
  const [planLockedIds, setPlanLockedIds] = createSignal<Record<string, boolean>>({});
  const [busyId, setBusyId] = createSignal<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = createSignal<string | null>(null);
  const [privateDialogOpen, setPrivateDialogOpen] = createSignal(false);
  const [secretTarget, setSecretTarget] = createSignal<ExtensionCatalogItem | null>(null);
  const [oauthTarget, setOauthTarget] = createSignal<{ provider: OAuthConnectorId; name: string } | null>(null);

  const oauth = createExtensionOAuth(connectionsScope);

  let loadGen = 0;
  let loadController: AbortController | null = null;
  let alive = true;
  onCleanup(() => {
    alive = false;
    loadController?.abort();
  });

  const callOptions = (): ExtensionsCallOptions => ({
    context: scope().context,
    workspaceId: scope().workspaceId,
    orgId: scope().orgId,
  });

  async function reload(showSpinner = false) {
    const gen = ++loadGen;
    loadController?.abort();
    const controller = new AbortController();
    loadController = controller;
    if (showSpinner) setLoading(true);
    setLoadFailure(null);
    try {
      const snap = await loadExtensionsSnapshot({ ...callOptions(), signal: controller.signal });
      if (!alive || gen !== loadGen) return;
      setItems(snap.catalog.items);
      setProposals(snap.proposals);
      setIsAdmin(snap.catalog.is_admin);
      setPlan(snap.catalog.plan ?? null);
    } catch (error) {
      if (!alive || gen !== loadGen || controller.signal.aborted) return;
      const kind = extensionActionErrorKind(error);
      setLoadFailure(
        kind === "unavailable"
          ? { what: t("settings.extensions.error.unavailable"), detail: "unavailable" }
          : asFailure(error),
      );
    } finally {
      if (alive && gen === loadGen) setLoading(false);
    }
  }

  createEffect(
    on(scopeKey, () => {
      setConfirmRemoveId(null);
      setMutationFailure(null);
      setPlanLockedIds({});
      void reload(true);
    }),
  );

  const partitioned = createMemo(() => partitionExtensions(items()));
  const pendingProposals = createMemo(() => pendingExtensionProposals(proposals()));
  const byId = createMemo(() => new Map(items().map((item) => [item.id, item])));
  const currentLang = () => lengua();

  const itemName = (item: ExtensionCatalogItem) => localizedExtensionText(item.display.name, currentLang()) || item.id;
  const itemSummary = (item: ExtensionCatalogItem) => localizedExtensionText(item.display.summary, currentLang());

  const isPlanLocked = (item: ExtensionCatalogItem) =>
    Boolean(planLockedIds()[item.id]) || requiresPlanUpgrade(item, plan());

  const openOAuthDialog = (provider: OAuthConnectorId, name: string) => {
    setOauthTarget({ provider, name });
    void oauth.refresh();
  };

  createEffect(() => {
    const requested = connectorIntent();
    if (!requested) return;
    if (isOAuthConnectorId(requested)) {
      const matched = findExtensionByIntent(items(), requested);
      openOAuthDialog(requested, matched ? itemName(matched) : providerName(requested));
      clearConnectorIntent(requested);
      return;
    }
    if (loading()) return;
    const matched = findExtensionByIntent(items(), requested);
    if (matched && extensionRequiresSecretConnection(matched) && isAdmin() && (matched.installed || !isPlanLocked(matched))) {
      setSecretTarget(matched);
    }
    clearConnectorIntent(requested);
  });

  async function handleInstall(item: ExtensionCatalogItem) {
    if (busyId()) return;
    if (extensionRequiresSecretConnection(item) && !item.installed) {
      setSecretTarget(item);
      return;
    }
    setBusyId(item.id);
    setMutationFailure(null);
    try {
      await installOrgExtension(item.id, {}, callOptions());
      if (extensionIsLocalStdio(item)) await syncLocalEngineExtensions();
      await reload(false);
    } catch (error) {
      if (!alive) return;
      if (extensionActionErrorKind(error) === "plan_upgrade_required") {
        setPlanLockedIds((prev) => ({ ...prev, [item.id]: true }));
      }
      setMutationFailure(actionFailure(error));
    } finally {
      if (alive) setBusyId(null);
    }
  }

  async function handleRemove(item: ExtensionCatalogItem) {
    if (busyId()) return;
    setBusyId(item.id);
    setMutationFailure(null);
    try {
      await removeOrgExtension(item.id, callOptions());
      if (extensionIsLocalStdio(item)) await uninstallLocalEngineExtension(item.id);
      setConfirmRemoveId(null);
      await reload(false);
    } catch (error) {
      if (!alive) return;
      setMutationFailure(actionFailure(error));
    } finally {
      if (alive) setBusyId(null);
    }
  }

  async function handleProposal(proposal: ExtensionProposal, decision: "approve" | "reject") {
    if (busyId()) return;
    setBusyId(proposal.proposal_id);
    setMutationFailure(null);
    try {
      if (decision === "approve") await approveOrgExtensionProposal(proposal.proposal_id, callOptions());
      else await rejectOrgExtensionProposal(proposal.proposal_id, callOptions());
      await reload(false);
    } catch (error) {
      if (!alive) return;
      if (extensionActionErrorKind(error) === "plan_upgrade_required") {
        setPlanLockedIds((prev) => ({ ...prev, [proposal.extension_id]: true }));
      }
      setMutationFailure(actionFailure(error));
    } finally {
      if (alive) setBusyId(null);
    }
  }

  return (
    <div class="grid min-w-0 gap-8" data-extensions-panel="">
      <Show when={mutationFailure()}>
        {(f) => <StatusNote status={statusFromFailure(f(), isExtensionNotice(f()) ? "notice" : undefined)} />}
      </Show>

      <Show
        when={!loading()}
        fallback={
          <div class="rounded-lg border border-border bg-surface-raised px-4 py-5 text-ui text-neutral-500">
            {t("settings.extensions.loading")}
          </div>
        }
      >
        <Show
          when={!loadFailure()}
          fallback={
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-raised px-4 py-3">
              <div class="min-w-0 flex-1">
                <StatusNote status={statusFromFailure(loadFailure()!)} />
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={() => void reload(true)}>
                {t("settings.extensions.action.retry")}
              </Button>
            </div>
          }
        >
          <Show when={!isAdmin()}>
            <p class="m-0 rounded-md border border-border bg-surface-muted px-3.5 py-2.5 text-xs text-neutral-700" data-extensions-readonly="">
              {t("settings.extensions.admin_only_banner")}
            </p>
          </Show>

          <Show when={pendingProposals().length > 0}>
            <ExtensionSection marker="proposals" layout="rows" title={t("settings.extensions.section.proposals")} count={pendingProposals().length}>
              <For each={pendingProposals()}>
                {(proposal) => {
                  const catalogItem = () => byId().get(proposal.extension_id);
                  return (
                    <ExtensionProposalRow
                      proposal={proposal}
                      title={catalogItem() ? itemName(catalogItem()!) : proposal.extension_id}
                      isAdmin={isAdmin()}
                      busy={Boolean(busyId())}
                      working={busyId() === proposal.proposal_id}
                      onApprove={() => void handleProposal(proposal, "approve")}
                      onReject={() => void handleProposal(proposal, "reject")}
                    />
                  );
                }}
              </For>
            </ExtensionSection>
          </Show>

          <ExtensionSection
            marker="installed"
            layout="grid"
            title={t("settings.extensions.section.installed")}
            empty={t("settings.extensions.empty.installed")}
            count={partitioned().installed.length}
          >
            <For each={partitioned().installed}>
              {(item) => {
                const oauthProvider = () => extensionOAuthProvider(item);
                return (
                  <InstalledExtensionCard
                    item={item}
                    name={itemName(item)}
                    summary={itemSummary(item)}
                    isAdmin={isAdmin()}
                    busy={Boolean(busyId())}
                    working={busyId() === item.id}
                    confirming={confirmRemoveId() === item.id}
                    oauthStatus={oauth.statusOf(item)}
                    oauthAccount={oauth.accountOf(item)}
                    onReviewReactivate={() => void handleInstall(item)}
                    onConnectSecret={() => setSecretTarget(item)}
                    onConnectOAuth={oauthProvider() ? () => openOAuthDialog(oauthProvider()!, itemName(item)) : undefined}
                    onOpenChannels={props.onOpenChannels}
                    onStartRemove={() => setConfirmRemoveId(item.id)}
                    onCancelRemove={() => setConfirmRemoveId(null)}
                    onConfirmRemove={() => void handleRemove(item)}
                  />
                );
              }}
            </For>
          </ExtensionSection>

          <ExtensionSection
            marker="catalog"
            layout="grid"
            divided
            title={t("settings.extensions.section.available")}
            empty={t("settings.extensions.empty.available")}
            count={partitioned().available.length}
          >
            <For each={partitioned().available}>
              {(item) => (
                <AvailableExtensionCard
                  item={item}
                  name={itemName(item)}
                  summary={itemSummary(item)}
                  isAdmin={isAdmin()}
                  planLocked={isPlanLocked(item)}
                  busy={Boolean(busyId())}
                  working={busyId() === item.id}
                  onInstall={() => void handleInstall(item)}
                />
              )}
            </For>
          </ExtensionSection>

          <PrivateExtensionsSection
            isAdmin={isAdmin()}
            onOpenConnectors={props.onOpenConnectors}
            onRegister={() => setPrivateDialogOpen(true)}
          />
        </Show>
      </Show>

      {/* Fuera de la carga del catálogo: los servidores MCP locales del workspace no dependen de `/v1/extensions`. */}
      <McpServersSection scope={connectionsScope} />

      <PrivateExtensionDialog
        open={privateDialogOpen()}
        onOpenChange={setPrivateDialogOpen}
        callOptions={callOptions}
        onRegistered={() => reload(false)}
      />

      <ExtensionSecretDialog
        item={secretTarget()}
        name={secretTarget() ? itemName(secretTarget()!) : ""}
        onClose={() => setSecretTarget(null)}
        callOptions={callOptions}
        onConnected={() => reload(false)}
      />

      <Show when={oauthTarget()}>
        {(target) => (
          <ProviderConnectorDialog
            provider={target().provider}
            name={target().name}
            open={true}
            status={providerStatus(oauth.providers(), target().provider)}
            refresh={oauth.refresh}
            onOpenChange={(o) => {
              if (!o) setOauthTarget(null);
            }}
          />
        )}
      </Show>
    </div>
  );
}
