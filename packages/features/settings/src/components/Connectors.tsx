/**
 * Configuración › Conectores: catálogo unificado (canales de mensajería,
 * APIs HTTP personalizadas y servicios OAuth/personales) en una sola cuadrícula.
 */
import "../../../../ui/src/locales/danilPhrases";
import "../../../../ui/src/locales/onboardingPhrases";
import "../../../../ui/src/locales/settingsPhrases";
import { createEffect, createMemo, createSignal, For, on, onMount, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { MarcaConector } from "../../../../ui/src/toolMarks";
import { TOOL_LABELS } from "../../../../ui/src/toolMarkNames";
import {
  type CloudflareStatus,
  cloudflareStatus,
  CONNECTORS,
  type ConnectorId,
  isActiveConnectorId,
  isComingSoonConnector,
  OAUTH_CONNECTORS,
  providerStatus,
} from "../model/connectors";
import { CATALOG_MESSAGING_CHANNELS, groupChannelsByType } from "../model/messaging-connectors";
import { cloudflareToken } from "../queries/cloudflare";
import { clearConnectorIntent, connectorIntent } from "../queries/connector-intent";
import { reloadCredentials } from "../queries/credentials-store";
import {
  type ConnectionsPart,
  type ConnectionsScope,
  connectionsStore,
  emptyMessagingSnapshot,
  NO_SCOPE,
  sameScope,
  unknownAfterError,
} from "../queries/connections-store";
import { CloudflareDialog } from "./CloudflareDialog";
import { McpServersSection } from "./McpServersSection";
import { HttpApisCard, MessagingChannelCard } from "./MessagingConnectorCards";
import { ProviderConnectorDialog } from "./ProviderConnectorDialog";
import type { MaquinasDeAjustes } from "../model/machines-port";

/** El estado de una tarjeta OAuth en el catálogo. */
type CardState = "connected" | "needs_reconnect" | "not_connected" | "coming_soon" | null;

export type PlatformScopeResolver = (
  workspace: string | null,
  context: string | null,
) => { contextId: string | null; orgId: string | null; workspaceId: string | null };

const NAMES: Record<ConnectorId, () => string> = {
  cloudflare: () => TOOL_LABELS.cloudflare,
  github: () => TOOL_LABELS.github,
  linear: () => TOOL_LABELS.linear,
  jira: () => t("settings.connectors.jira.name"),
  confluence: () => t("settings.connectors.confluence.name"),
  notion: () => TOOL_LABELS.notion,
  drive: () => t("onboarding.tools.drive"),
};

function Card(props: { id: ConnectorId; state: CardState; account: string | null; onOpen: () => void }) {
  const comingSoon = () => props.state === "coming_soon";
  const action = () =>
    props.state === "connected"
      ? t("settings.connectors.manage")
      : props.state === "needs_reconnect"
        ? t("settings.connectors.reconnect")
        : props.state === "not_connected"
          ? t("settings.connectors.connect")
          : t("settings.connectors.open");

  return (
    <li
      class={cn(
        "flex min-w-0 flex-col gap-4 rounded-lg border border-border p-5",
        comingSoon()
          ? "min-h-40 bg-surface-muted"
          : "min-h-48 bg-surface-raised shadow-sm transition-[border-color,background-color,box-shadow] duration-150 ease-out hover:border-border-strong hover:shadow-md",
      )}
      data-connector={props.id}
      data-state={props.state ?? "unknown"}
    >
      <div class="flex items-start justify-between gap-3">
        <span
          class={cn(
            "grid size-12 shrink-0 place-items-center rounded-lg border border-border",
            comingSoon() ? "bg-surface text-neutral-700 opacity-80" : "bg-surface-muted text-neutral-950",
          )}
          aria-hidden="true"
        >
          <MarcaConector name={NAMES[props.id]()} mark={props.id} size={26} />
        </span>
        <Show when={props.state === "connected"}>
          <Badge tone="success" class="shrink-0">{t("settings.connectors.state.connected")}</Badge>
        </Show>
        <Show when={props.state === "needs_reconnect"}>
          <Badge tone="warning" class="shrink-0">{t("settings.connectors.state.needs_reconnect")}</Badge>
        </Show>
        <Show when={comingSoon()}>
          <Badge tone="neutral" class="shrink-0">{t("settings.connectors.coming_soon")}</Badge>
        </Show>
      </div>

      <div class="grid min-w-0 gap-1.5">
        <h3 class={cn("m-0 truncate text-lead font-semibold", comingSoon() ? "text-neutral-700" : "text-neutral-950")}>
          {NAMES[props.id]()}
        </h3>
        <p class="m-0 text-ui leading-relaxed text-neutral-500">
          {t(`settings.connectors.${props.id}.summary_long`)}
        </p>
      </div>

      <Show when={!comingSoon()}>
        <div class="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3.5">
          <span class="min-w-0 flex-1 truncate text-xs text-neutral-500">{props.account ?? ""}</span>
          <Button
            variant={props.state === "needs_reconnect" ? "primary" : "secondary"}
            size="sm"
            aria-label={`${action()} ${NAMES[props.id]()}`}
            onClick={props.onOpen}
          >
            {action()}
          </Button>
        </div>
      </Show>
    </li>
  );
}

export default function Connectors(props: {
  workspace?: string | null;
  context?: string | null;
  resolvePlatformContext?: PlatformScopeResolver;
  onOpenChannels?: () => void;
  onOpenConnectors?: () => void;
  channelsUpgradeRequired?: boolean;
  onChannelsUpgradeRequired?: () => void;
  maquinas?: MaquinasDeAjustes;
}) {
  const store = connectionsStore();
  const scope = createMemo<ConnectionsScope>(
    () => {
      const resolved = props.resolvePlatformContext?.(props.workspace ?? null, props.context ?? null);
      return resolved
        ? { contextId: resolved.contextId, workspaceId: resolved.workspaceId }
        : { contextId: props.context ?? null, workspaceId: null };
    },
    NO_SCOPE,
    { equals: sameScope },
  );
  const needsMessaging = createMemo(() => Boolean(props.onOpenChannels || props.onOpenConnectors));
  /** Lo que este catálogo pinta; `messaging` solo si hay canales o APIs HTTP que mostrar. */
  const parts = createMemo<readonly ConnectionsPart[]>(() => (needsMessaging() ? ["providers", "messaging"] : ["providers"]));
  const scopeKey = createMemo(() => store.keyOf(scope()));

  const [opened, setOpened] = createSignal<ConnectorId | null>(null);
  const providers = () => store.peek(scope(), "providers").value ?? null;
  const messagingSnapshot = () =>
    (needsMessaging() ? store.peek(scope(), "messaging").value : null) ?? emptyMessagingSnapshot();

  const messagingUnknown = () => needsMessaging() && unknownAfterError(store.peek(scope(), "messaging"));
  const channelsByType = createMemo(() => groupChannelsByType(messagingSnapshot().channels));

  const token = () => {
    const c = cloudflareToken();
    return c ? { label: c.label, created_at: c.created_at } : null;
  };
  const cloudflare = (): CloudflareStatus => cloudflareStatus(providers(), token());

  /**
   * Después de conectar, desconectar o volver de OAuth: lo de la caché ya no
   * vale (tampoco para el menú del riel), se vuelve a leer y se espera.
   */
  async function refresh(): Promise<CloudflareStatus> {
    store.invalidate(parts());
    await Promise.all([store.ensure(scope(), parts()), reloadCredentials()]);
    return cloudflare();
  }

  onMount(() => void reloadCredentials(false));

  // Una lectura por alcance (lo fresco del menú se reutiliza) y otra tras cada
  // invalidación. Cambiar de alcance suelta la lectura anterior.
  let controller: AbortController | null = null;
  let leida: string | null | undefined;
  createEffect(
    on([scopeKey, parts, store.invalidations], ([key]) => {
      if (key !== leida) {
        controller?.abort();
        controller = new AbortController();
        leida = key;
      }
      void store.ensure(scope(), parts(), controller?.signal);
    }),
  );

  const open = (id: ConnectorId) => {
    if (!isActiveConnectorId(id)) return;
    setOpened(id);
    void refresh();
  };

  createEffect(() => {
    const requested = connectorIntent();
    if (!requested) return;
    open(requested);
    clearConnectorIntent(requested);
  });

  const stateOf = (id: ConnectorId): CardState => {
    if (isComingSoonConnector(id)) return "coming_soon";
    const s = id === "cloudflare" ? cloudflare() : providerStatus(providers(), id);
    if (s.kind === "connected" || s.kind === "needs_reconnect") return s.kind;
    return s.kind === "loading" ? null : "not_connected";
  };

  const accountLabel = (id: ConnectorId): string | null => {
    if (isComingSoonConnector(id)) return null;
    const s = id === "cloudflare" ? cloudflare() : providerStatus(providers(), id);
    if (s.kind !== "connected" && s.kind !== "needs_reconnect") return null;
    return [s.account, s.email].filter(Boolean).join(" · ") || null;
  };

  return (
    <div class="grid min-w-0 gap-8" data-connectors-catalog="">
      <ul class="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-4 p-0 sm:grid-cols-2">
        <Show when={props.onOpenChannels}>
          <For each={CATALOG_MESSAGING_CHANNELS}>
            {(channelType) => (
              <MessagingChannelCard
                channelType={channelType}
                channels={channelsByType()[channelType]}
                unknown={messagingUnknown()}
                onOpen={() => {
                  // La tarjeta solo muestra «Conectar» cuando no hay canales de ese tipo; con canales existentes muestra «Administrar» y G5 bloquea cualquier alta nueva por plan.
                  const isConnectAction = channelsByType()[channelType].length === 0 && !messagingUnknown();
                  if (isConnectAction && props.channelsUpgradeRequired && props.onChannelsUpgradeRequired) {
                    props.onChannelsUpgradeRequired();
                  } else {
                    props.onOpenChannels?.();
                  }
                }}
              />
            )}
          </For>
        </Show>
        <Show when={props.onOpenConnectors}>
          <HttpApisCard
            connectors={messagingSnapshot().httpConnectors}
            unknown={messagingUnknown()}
            onOpen={() => {
              const isConfigureAction = messagingSnapshot().httpConnectors.length === 0 && !messagingUnknown();
              if (isConfigureAction && props.channelsUpgradeRequired && props.onChannelsUpgradeRequired) {
                props.onChannelsUpgradeRequired();
              } else {
                props.onOpenConnectors?.();
              }
            }}
          />
        </Show>
        <For each={CONNECTORS}>
          {(id) => <Card id={id} state={stateOf(id)} account={accountLabel(id)} onOpen={() => open(id)} />}
        </For>
      </ul>

      <McpServersSection scope={scope} />

      <CloudflareDialog
        open={opened() === "cloudflare"}
        status={cloudflare()}
        refresh={refresh}
        onOpenChange={(o) => setOpened(o ? "cloudflare" : null)}
        maquinas={props.maquinas}
      />

      <For each={OAUTH_CONNECTORS.filter(isActiveConnectorId)}>
        {(id) => (
          <ProviderConnectorDialog
            provider={id}
            name={NAMES[id]()}
            open={opened() === id}
            status={providerStatus(providers(), id)}
            refresh={refresh}
            onOpenChange={(o) => setOpened(o ? id : null)}
          />
        )}
      </For>
    </div>
  );
}
