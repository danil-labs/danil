/**
 * Configuración › Plugins: superficie única de plugins (Instaladas y Catálogo),
 * propuestas pendientes, cara Auth («Conectar» la cuenta OAuth del manifiesto, secreto sellado o canales;
 * «Volver a conectar» ante un `409` y «Usar mi cuenta para los canales»),
 * instalación/baja (solo admin), plugins privados de la org y servidores MCP locales.
 */
import "../../../../ui/src/locales/danilPhrases";
import "../../../../ui/src/locales/settingsPhrases";
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { ExtensionsApiError, reconnectRequestOf } from "../../../../platform-client/src/extensions.ts";
import {
  extensionActionErrorKind,
  extensionInstallable,
  extensionOAuthConnections,
  extensionIsLocalStdio,
  localizedExtensionText,
  partitionExtensions,
  pendingExtensionProposals,
  extensionRequiresSecretConnection,
  requiresPlanUpgrade,
  type PlatformScopeResolver,
} from "../model/extensions";
import { type ConnectionsScope, NO_SCOPE, sameScope } from "../queries/connections-store";
import { createExtensionConnections } from "../queries/extension-connections";
import {
  approveOrgExtensionProposal,
  installOrgExtensionFor,
  loadExtensionsSnapshot,
  rejectOrgExtensionProposal,
  removeOrgExtension,
  syncLocalEngineExtensions,
  uninstallLocalEngineExtension,
  type ExtensionCatalogItem,
  type ExtensionProposal,
  type ExtensionsCallOptions,
} from "../queries/extensions";
import { createExtensionAgentConnection } from "./extension-agent-connection";
import { createExtensionConnect } from "./extension-connect";
import { actionFailure, isExtensionNotice } from "./extension-failures";
import { AvailableExtensionCard, ExtensionProposalRow, InstalledExtensionCard } from "./ExtensionCards";
import { ExtensionSecretDialog } from "./ExtensionSecretDialog";
import { ExtensionWorkspaceScope } from "./ExtensionWorkspaceScope";
import { ExtensionSection, PrivateExtensionsSection } from "./ExtensionSection";
import { McpServersSection } from "./McpServersSection";
import { PrivateExtensionDialog } from "./PrivateExtensionDialog";
import { ProviderConnectorDialog } from "./ProviderConnectorDialog";

export default function Extensions(props: {
  workspace?: string | null;
  context?: string | null;
  resolvePlatformContext?: PlatformScopeResolver;
  /** `sub` de quien consulta: decide si la cuenta designada para los canales es la suya. */
  personId?: string | null;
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
  const [workspacesTarget, setWorkspacesTarget] = createSignal<ExtensionCatalogItem | null>(null);

  let loadGen = 0;
  let loadController: AbortController | null = null;
  let alive = true;
  onCleanup(() => {
    alive = false;
    loadController?.abort();
  });

  const callOptions = (): ExtensionsCallOptions => ({ context: scope().context, workspaceId: scope().workspaceId, orgId: scope().orgId });
  const connections = createExtensionConnections(callOptions);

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
      // Las conexiones de cuenta solo de los plugins instalados que declaran una (`oauth_account`).
      for (const item of snap.catalog.items) if (item.installed && extensionOAuthConnections(item).length > 0) void connections.load(item.id);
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
      connections.reset();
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

  const connect = createExtensionConnect({ items, loading, isAdmin, isPlanLocked, connections });
  const { oauthTarget, setOauthTarget, secretTarget, setSecretTarget, openConnect, openReconnect } = connect;
  const connectModeOf = connect.modeOf;

  /** La primera conexión de cuenta del plugin, ya resuelta por el servidor. */
  const oauthConnectionOf = (item: ExtensionCatalogItem) => connections.itemsOf(item.id)?.[0] ?? null;

  /**
   * Una acción sobre un plugin (`busyKey` = el plugin o la propuesta): un solo «ocupado» a la vez. Si
   * falla, un `409` que pide volver a conectar (`integration_needs_reconnect`, `google_scopes_missing`)
   * abre «Volver a conectar»; el plan bloquea el plugin; lo demás se dice arriba.
   */
  async function runAction(busyKey: string, extensionId: string, task: () => Promise<void>) {
    if (busyId()) return;
    setBusyId(busyKey);
    setMutationFailure(null);
    try {
      await task();
    } catch (error) {
      if (!alive) return;
      if (extensionActionErrorKind(error) === "plan_upgrade_required") {
        setPlanLockedIds((prev) => ({ ...prev, [extensionId]: true }));
      }
      const reconnect = error instanceof ExtensionsApiError && error.status === 409 ? reconnectRequestOf(error.body) : null;
      const target = byId().get(extensionId);
      if (!reconnect || !openReconnect(reconnect, target)) setMutationFailure(actionFailure(error));
    } finally {
      if (alive) setBusyId(null);
    }
  }

  const agentConnectionOf = createExtensionAgentConnection({
    isAdmin,
    personId: () => props.personId ?? null,
    connections,
    run: (item, task) => runAction(item.id, item.id, task),
    setSubject: (id, subject) => setItems((prev) => prev.map((i) => (i.id === id ? { ...i, agent_oauth_subject: subject } : i))),
  });

  function handleInstall(item: ExtensionCatalogItem) {
    if (busyId() || !extensionInstallable(item)) return;
    // Un plugin que solo se conecta con token se instala al sellar el token (un paso).
    if (connectModeOf(item) === "secret" && !item.installed) {
      setSecretTarget(item);
      return;
    }
    const wasInstalled = item.installed;
    return runAction(item.id, item.id, async () => {
      await installOrgExtensionFor(item, {}, callOptions());
      if (extensionIsLocalStdio(item)) await syncLocalEngineExtensions();
      await reload(false);
      if (extensionOAuthConnections(item).length > 0) await connections.load(item.id, true);
      // Recién instalado con cuenta OAuth: se ofrece conectarla de inmediato.
      if (alive && !wasInstalled && connectModeOf(item) === "oauth") openConnect(item);
    });
  }

  const handleRemove = (item: ExtensionCatalogItem) =>
    runAction(item.id, item.id, async () => {
      await removeOrgExtension(item.id, callOptions());
      if (extensionIsLocalStdio(item)) await uninstallLocalEngineExtension(item.id);
      setConfirmRemoveId(null);
      await reload(false);
    });

  const handleProposal = (proposal: ExtensionProposal, decision: "approve" | "reject") =>
    runAction(proposal.proposal_id, proposal.extension_id, async () => {
      if (decision === "approve") await approveOrgExtensionProposal(proposal.proposal_id, callOptions());
      else await rejectOrgExtensionProposal(proposal.proposal_id, callOptions());
      await reload(false);
    });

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
                const mode = () => connectModeOf(item);
                return (
                  <InstalledExtensionCard
                    item={item}
                    name={itemName(item)}
                    summary={itemSummary(item)}
                    isAdmin={isAdmin()}
                    busy={Boolean(busyId())}
                    working={busyId() === item.id}
                    confirming={confirmRemoveId() === item.id}
                    oauthConnection={oauthConnectionOf(item)}
                    agentConnection={agentConnectionOf(item)}
                    activeWorkspaceId={scope().workspaceId}
                    onEditWorkspaces={() => setWorkspacesTarget(item)}
                    onReviewReactivate={() => void handleInstall(item)}
                    onConnectSecret={
                      mode() === "secret" || extensionRequiresSecretConnection(item) ? () => setSecretTarget(item) : undefined
                    }
                    onConnectOAuth={mode() === "oauth" ? () => openConnect(item) : undefined}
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

      <ExtensionWorkspaceScope
        item={workspacesTarget()}
        name={workspacesTarget() ? itemName(workspacesTarget()!) : ""}
        activeWorkspaceId={scope().workspaceId}
        callOptions={callOptions}
        onClose={() => setWorkspacesTarget(null)}
        onSaved={() => reload(false)}
      />

      <ExtensionSecretDialog
        item={secretTarget()}
        name={secretTarget() ? itemName(secretTarget()!) : ""}
        onClose={() => setSecretTarget(null)}
        callOptions={callOptions}
        onConnected={() => reload(false)}
      />

      <Show when={oauthTarget() && byId().get(oauthTarget()!.extensionId)}>
        {(it) => {
          const declared = () => extensionOAuthConnections(it())[0];
          const connection = () => oauthConnectionOf(it());
          return (
            <ProviderConnectorDialog
              extensionId={it().id}
              name={itemName(it())}
              summary={itemSummary(it())}
              mark={connection()?.provider ?? declared()?.providers[0] ?? null}
              scopes={declared()?.scopes ?? []}
              state={connections.stateOf(it().id)}
              connection={connection()}
              reconnect={oauthTarget()?.reconnect ?? null}
              open={true}
              refresh={() => connections.load(it().id, true)}
              start={(c) => connections.start(it().id, c)}
              disconnect={(c) => connections.disconnect(it().id, c)}
              onOpenChange={(o) => !o && setOauthTarget(null)}
            />
          );
        }}
      </Show>
    </div>
  );
}
