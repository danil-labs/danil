import Link from "lucide-solid/icons/link";
import { For, Show, type JSX } from "solid-js";
import type {
  ConnectedHttpConnector,
  ConnectedMessagingChannel,
} from "../../../../platform-client/src/messaging-connectors.ts";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { channelBadgeClass, MessagingChannelIcon } from "../../../../ui/src/MessagingChannelIcon";
import { SignalDot } from "../../../../ui/src/SignalDot";
import { summarizeChipLabels, type CatalogMessagingChannelId } from "../model/messaging-connectors";

const CARD_CLASS =
  "flex min-h-48 min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface-raised p-5 shadow-sm transition-[border-color,background-color,box-shadow] duration-150 ease-out hover:border-border-strong hover:shadow-md";

type ChipItem = {
  key: string;
  name: string;
  title?: string;
  kind: "channel" | "http";
};

function UnifiedSummaryCard(props: {
  connectorId: string;
  /** `null`: la lectura falló y no se sabe si hay algo conectado. */
  connected: boolean | null;
  iconBoxClass: string;
  icon: JSX.Element;
  badgeText: string | null;
  title: string;
  description: string;
  chips: readonly ChipItem[];
  footerMeta: string;
  actionLabel: string;
  onOpen: () => void;
}) {
  const chipSummary = () => summarizeChipLabels(props.chips, 4);

  return (
    <li
      class={CARD_CLASS}
      data-connector={props.connectorId}
      data-state={props.connected === null ? "unknown" : props.connected ? "connected" : "not_connected"}
    >
      <div class="flex items-start justify-between gap-3">
        <span
          class={cn("grid size-12 shrink-0 place-items-center rounded-lg border", props.iconBoxClass)}
          aria-hidden="true"
        >
          {props.icon}
        </span>
        <Show when={props.badgeText}>
          {(badge) => (
            <Badge tone="success" class="shrink-0">
              {badge()}
            </Badge>
          )}
        </Show>
      </div>

      <div class="grid min-w-0 gap-1.5">
        <h3 class="m-0 truncate text-lead font-semibold text-neutral-950">{props.title}</h3>
        <p class="m-0 text-ui leading-relaxed text-neutral-500">{props.description}</p>
      </div>

      <Show when={props.chips.length > 0}>
        <div class="flex flex-wrap gap-1.5">
          <For each={chipSummary().visible}>
            {(chip) => (
              <span
                class="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-caption font-medium text-neutral-700"
                data-channel-label={chip.kind === "channel" ? chip.name : undefined}
                data-http-connector-label={chip.kind === "http" ? chip.name : undefined}
                title={chip.title ?? chip.name}
              >
                <SignalDot tone="success" />
                <span class="truncate">{chip.name}</span>
              </span>
            )}
          </For>
          <Show when={chipSummary().overflow > 0}>
            <span class="inline-flex items-center rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-caption font-medium text-neutral-500">
              {t("settings.connectors.more_items", { count: chipSummary().overflow })}
            </span>
          </Show>
        </div>
      </Show>

      <div class="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3.5">
        <span class="min-w-0 flex-1 truncate text-xs text-neutral-500">{props.footerMeta}</span>
        <Button
          variant="secondary"
          size="sm"
          aria-label={`${props.actionLabel} ${props.title}`}
          onClick={props.onOpen}
        >
          {props.actionLabel}
        </Button>
      </div>
    </li>
  );
}

export function channelDisplayName(type: CatalogMessagingChannelId): string {
  if (type === "instagram") return "Instagram";
  if (type === "web") return t("settings.connectors.web.name");
  return "WhatsApp";
}

export function MessagingChannelCard(props: {
  channelType: CatalogMessagingChannelId;
  channels: readonly ConnectedMessagingChannel[];
  /** La lectura falló sin valor previo: se ofrece administrar, nunca «Conectar». */
  unknown?: boolean;
  onOpen: () => void;
}) {
  const count = () => props.channels.length;
  const title = () => channelDisplayName(props.channelType);
  const badgeText = () =>
    count() === 0
      ? null
      : count() === 1
        ? t("settings.connectors.state.connected")
        : t("settings.connectors.state.connected_many", { count: count() });
  const footerMeta = () => {
    if (count() === 1) return props.channels[0]?.identity ?? "";
    if (count() > 1) return t("settings.connectors.channels_count", { count: count() });
    return "";
  };

  return (
    <UnifiedSummaryCard
      connectorId={props.channelType}
      connected={props.unknown ? null : count() > 0}
      iconBoxClass={channelBadgeClass(props.channelType)}
      icon={<MessagingChannelIcon type={props.channelType} size={24} />}
      badgeText={badgeText()}
      title={title()}
      description={t(`settings.connectors.${props.channelType}.summary_long`)}
      chips={props.channels.map((ch) => ({
        key: ch.id,
        name: ch.name,
        title: ch.identity ? `${ch.name} · ${ch.identity}` : ch.name,
        kind: "channel",
      }))}
      footerMeta={footerMeta()}
      actionLabel={props.unknown || count() > 0 ? t("settings.connectors.manage") : t("settings.connectors.connect")}
      onOpen={props.onOpen}
    />
  );
}

export function HttpApisCard(props: {
  connectors: readonly ConnectedHttpConnector[];
  unknown?: boolean;
  onOpen: () => void;
}) {
  const count = () => props.connectors.length;
  const totalTools = () => props.connectors.reduce((sum, item) => sum + item.operationsCount, 0);
  const badgeText = () =>
    count() === 0
      ? null
      : count() === 1
        ? t("settings.connectors.state.active_one")
        : t("settings.connectors.state.active_many", { count: count() });
  const footerMeta = () =>
    totalTools() > 0 ? t("settings.connectors.http_apis.tools_count", { count: totalTools() }) : "";

  return (
    <UnifiedSummaryCard
      connectorId="http_apis"
      connected={props.unknown ? null : count() > 0}
      iconBoxClass="border-border bg-surface-muted text-neutral-950"
      icon={<Link size={22} aria-hidden="true" />}
      badgeText={badgeText()}
      title={t("settings.connectors.http_apis.name")}
      description={t("settings.connectors.http_apis.summary_long")}
      chips={props.connectors.map((c) => ({
        key: c.id,
        name: c.name,
        title:
          c.operationsCount > 0
            ? `${c.name} · ${t("settings.connectors.http_apis.tools_count", { count: c.operationsCount })}`
            : c.name,
        kind: "http",
      }))}
      footerMeta={footerMeta()}
      actionLabel={props.unknown || count() > 0 ? t("settings.connectors.manage") : t("settings.connectors.configure")}
      onOpen={props.onOpen}
    />
  );
}
