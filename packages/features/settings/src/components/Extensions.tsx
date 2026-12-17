/**
 * Configuración › Extensiones: superficie única de plugins (Instaladas y Catálogo),
 * propuestas pendientes, cara Auth («Conectar» OAuth personal, secreto sellado o canales),
 * instalación/baja (solo admin), plugins privados de la org y servidores MCP locales.
 */
import "../../../../ui/src/locales/danilPhrases";
import "../../../../ui/src/locales/settingsPhrases";
import Plus from "lucide-solid/icons/plus";
import Puzzle from "lucide-solid/icons/puzzle";
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { TOOL_LABELS } from "../../../../ui/src/toolMarkNames";
import {
  isOAuthConnectorId,
  providerStatus,
  type OAuthConnectorId,
  type OAuthProviderStatus,
} from "../model/connectors";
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
import {
  type ConnectionsScope,
  connectionsStore,
  NO_SCOPE,
  sameScope,
} from "../queries/connections-store";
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
import { AvailableExtensionCard, ExtensionProposalRow, InstalledExtensionCard } from "./ExtensionCards";
import { ExtensionSecretDialog } from "./ExtensionSecretDialog";
import { McpServersSection } from "./McpServersSection";
import { PrivateExtensionDialog } from "./PrivateExtensionDialog";
import { ProviderConnectorDialog } from "./ProviderConnectorDialog";

function actionFailure(error: unknown): Failure {
  const kind = extensionActionErrorKind(error);
  if (kind === "plan_upgrade_required") {
    return { what: t("settings.extensions.plan_required_pro"), detail: "plan_upgrade_required" };
  }
  if (kind === "organization_admin_required") {
    return { what: t("settings.extensions.error.admin_required"), detail: kind };
  }
  if (kind === "carrier_not_allowed") {
    return { what: t("settings.extensions.error.carrier_not_allowed"), detail: kind };
  }
  if (kind === "extension_not_removable") {
    return { what: t("settings.extensions.error.not_removable"), detail: kind };
  }
  return asFailure(error);
}

export default function Extensions(props: {
  workspace?: string | null;
  context?: string | null;
  resolvePlatformContext?: PlatformScopeResolver;
  onOpenChannels?: () => void;
  onOpenConnectors?: () => void;
}) {
  const store = connectionsStore();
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
  const providersKey = createMemo(() => store.keyOf(connectionsScope()));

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

  const providers = () => store.peek(connectionsScope(), "providers").value ?? null;

  async function refreshProviders(): Promise<void> {
    store.invalidate(["providers"]);
    await store.ensure(connectionsScope(), ["providers"]);
  }

  let providersController: AbortController | null = null;
  let lastProvidersKey: string | null | undefined;
  createEffect(
    on([providersKey, store.invalidations], ([key]) => {
      if (key !== lastProvidersKey) {
        providersController?.abort();
        providersController = new AbortController();
        lastProvidersKey = key;
      }
      void store.ensure(connectionsScope(), ["providers"], providersController?.signal);
    }),
  );

  let loadGen = 0;
  let loadController: AbortController | null = null;
  let alive = true;
  onCleanup(() => {
    alive = false;
    loadController?.abort();
    providersController?.abort();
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

  const oauthStatusOf = (item: ExtensionCatalogItem): OAuthProviderStatus | null => {
    const provider = extensionOAuthProvider(item);
    return provider ? providerStatus(providers(), provider) : null;
  };

  const oauthAccountOf = (item: ExtensionCatalogItem): string | null => {
    const s = oauthStatusOf(item);
    if (!s || (s.kind !== "connected" && s.kind !== "needs_reconnect")) return null;
    return [s.account, s.email].filter(Boolean).join(" · ") || null;
  };

  const openOAuthDialog = (provider: OAuthConnectorId, name: string) => {
    setOauthTarget({ provider, name });
    void refreshProviders();
  };

  createEffect(() => {
    const requested = connectorIntent();
    if (!requested) return;
    if (isOAuthConnectorId(requested)) {
      const matched = findExtensionByIntent(items(), requested);
      const fallbackName = requested in TOOL_LABELS ? TOOL_LABELS[requested as keyof typeof TOOL_LABELS] : requested;
      openOAuthDialog(requested, matched ? itemName(matched) : fallbackName);
      clearConnectorIntent(requested);
      return;
    }
    if (loading()) return;
    const matched = findExtensionByIntent(items(), requested);
    if (matched && extensionRequiresSecretConnection(matched) && isAdmin()) {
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

  const isPlanLocked = (item: ExtensionCatalogItem) =>
    Boolean(planLockedIds()[item.id]) || requiresPlanUpgrade(item, plan());

  return (
    <div class="grid min-w-0 gap-8" data-extensions-panel="">
      <Show when={mutationFailure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>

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
            <section class="grid min-w-0 gap-3" data-extensions-proposals="">
              <h3 class="m-0 text-base font-semibold text-neutral-950">
                {t("settings.extensions.section.proposals")}
              </h3>
              <ul class="m-0 grid list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised p-0">
                <For each={pendingProposals()}>
                  {(proposal) => {
                    const catalogItem = () => byId().get(proposal.extension_id);
                    const title = () => (catalogItem() ? itemName(catalogItem()!) : proposal.extension_id);
                    return (
                      <ExtensionProposalRow
                        proposal={proposal}
                        title={title()}
                        isAdmin={isAdmin()}
                        busy={Boolean(busyId())}
                        working={busyId() === proposal.proposal_id}
                        onApprove={() => void handleProposal(proposal, "approve")}
                        onReject={() => void handleProposal(proposal, "reject")}
                      />
                    );
                  }}
                </For>
              </ul>
            </section>
          </Show>

          <section class="grid min-w-0 gap-3" data-extensions-installed="">
            <h3 class="m-0 text-base font-semibold text-neutral-950">
              {t("settings.extensions.section.installed")}
            </h3>
            <Show
              when={partitioned().installed.length > 0}
              fallback={
                <div class="rounded-lg border border-border bg-surface-raised px-4 py-5 text-ui text-neutral-500">
                  {t("settings.extensions.empty.installed")}
                </div>
              }
            >
              <ul class="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-4 p-0 sm:grid-cols-2">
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
                        oauthStatus={oauthStatusOf(item)}
                        oauthAccount={oauthAccountOf(item)}
                        onReviewReactivate={() => void handleInstall(item)}
                        onConnectSecret={() => setSecretTarget(item)}
                        onConnectOAuth={
                          oauthProvider()
                            ? () => openOAuthDialog(oauthProvider()!, itemName(item))
                            : undefined
                        }
                        onOpenChannels={props.onOpenChannels}
                        onStartRemove={() => setConfirmRemoveId(item.id)}
                        onCancelRemove={() => setConfirmRemoveId(null)}
                        onConfirmRemove={() => void handleRemove(item)}
                      />
                    );
                  }}
                </For>
              </ul>
            </Show>
          </section>

          <section class="grid min-w-0 gap-3 border-t border-border pt-6" data-extensions-catalog="">
            <h3 class="m-0 text-base font-semibold text-neutral-950">
              {t("settings.extensions.section.available")}
            </h3>
            <Show
              when={partitioned().available.length > 0}
              fallback={
                <div class="rounded-lg border border-border bg-surface-raised px-4 py-5 text-ui text-neutral-500">
                  {t("settings.extensions.empty.available")}
                </div>
              }
            >
              <ul class="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-4 p-0 sm:grid-cols-2">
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
              </ul>
            </Show>
          </section>

          <section class="grid min-w-0 gap-3 border-t border-border pt-6" data-extensions-private="">
            <header class="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <div class="grid min-w-0 flex-1 gap-0.5">
                <h3 class="m-0 text-base font-semibold text-neutral-950">
                  {t("settings.extensions.section.private")}
                </h3>
                <p class="m-0 text-ui text-neutral-500">
                  {t("settings.extensions.private.summary")}
                </p>
              </div>
              <div class="flex shrink-0 flex-wrap items-center gap-2">
                <Show when={props.onOpenConnectors}>
                  <Button type="button" variant="outline" size="sm" onClick={() => props.onOpenConnectors?.()}>
                    <Puzzle size={14} aria-hidden="true" />
                    {t("settings.extensions.private.manage_connectors")}
                  </Button>
                </Show>
                <Show when={isAdmin()}>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setPrivateDialogOpen(true)}>
                    <Plus size={14} aria-hidden="true" />
                    {t("settings.extensions.private.register")}
                  </Button>
                </Show>
              </div>
            </header>
          </section>
          <McpServersSection scope={connectionsScope} />
        </Show>
      </Show>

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
            status={providerStatus(providers(), target().provider)}
            refresh={refreshProviders}
            onOpenChange={(o) => {
              if (!o) setOauthTarget(null);
            }}
          />
        )}
      </Show>
    </div>
  );
}
