import {
  parsePluginEntryTarget,
  resolveLocalizedRailLabel,
  resolvePluginRailBadge,
  type PluginRailItem,
} from "../../../platform-client/src/extensions.ts";
export { resolvePluginRailBadge };
import { t } from "../../../ui/src/lib/i18n";
import { originOf } from "../../../ui/src/lib/url";
import type { ActiveView, PluginNavigation } from "../../../ui/src/lib/activeView";

/** Identificador de marco de mensajería para entradas auxiliares (agentes de canal, canales, conectores). */
export const INBOX_PLUGIN_ID = "messaging";
export type MessagingModule = "inbox" | "inventory" | "campaigns" | "agents" | "channels" | "connectors";

const DEFAULT_INBOX_URL = "https://messaging.danil.ai";
const ALLOWED_INBOX_ORIGINS = new Set([
  "https://messaging.danil.ai",
]);

function resolveInboxUrl(): string {
  const configured = (import.meta.env?.VITE_DANIL_MESSAGING_URL as string | undefined)?.trim();
  if (!configured) return DEFAULT_INBOX_URL;
  try {
    const parsed = new URL(configured);
    if (ALLOWED_INBOX_ORIGINS.has(parsed.origin)) return parsed.toString();
  } catch {
    // URL inválida en variable de entorno: vuelve al origen oficial.
  }
  return DEFAULT_INBOX_URL;
}

const INBOX_URL = resolveInboxUrl();

/** Adds initial route hints (`module`, `agent_id`, `hide_agent_list`) cleanly to a plugin URL. */
export function buildPluginUrl(baseUrl: string, navigation?: PluginNavigation): string {
  if (!navigation?.module && !navigation?.agentId && !navigation?.hideAgentList) return baseUrl;
  try {
    const parsed = new URL(baseUrl);
    if (navigation.module) parsed.searchParams.set("module", navigation.module);
    if (navigation.agentId) parsed.searchParams.set("agent_id", navigation.agentId);
    if (navigation.hideAgentList) parsed.searchParams.set("hide_agent_list", "1");
    return parsed.toString();
  } catch {
    return baseUrl;
  }
}

/** Construye el destino de `activeView.openPlugin` a partir de cualquier entrada `ui.rail[]` del manifiesto. */
export function pluginTargetFromRailItem(item: PluginRailItem, locale: string) {
  if (item.render === "declared" && item.view) {
    return {
      pluginId: item.extensionSlug,
      extensionId: item.extensionId,
      screenId: item.screen,
      railEntryKey: item.key,
      title: resolveLocalizedRailLabel(item.label, locale),
      url: "",
      render: "declared" as const,
      view: item.view,
    };
  }
  const target = parsePluginEntryTarget(item.entry);
  const navigation: PluginNavigation | undefined =
    target.module || target.agentId || target.hideAgentList
      ? {
          ...(target.module ? { module: target.module } : {}),
          ...(target.agentId ? { agentId: target.agentId } : {}),
          ...(target.hideAgentList ? { hideAgentList: target.hideAgentList } : {}),
        }
      : undefined;
  return {
    pluginId: item.extensionSlug,
    extensionId: item.extensionId,
    screenId: item.screen,
    railEntryKey: item.key,
    title: resolveLocalizedRailLabel(item.label, locale),
    url: target.baseUrl,
    render: "iframe" as const,
    ...(navigation ? { navigation } : {}),
  };
}

/** Determina si la vista activa corresponde a una entrada `ui.rail[]` del riel. */
export function isPluginRailItemActive(current: ActiveView, item: PluginRailItem): boolean {
  if (current.kind !== "plugin") return false;
  if (item.render === "declared") return current.railEntryKey === item.key;
  const target = parsePluginEntryTarget(item.entry);
  if (target.module && current.navigation?.module) {
    return originOf(current.url) === target.origin && current.navigation.module === target.module;
  }
  return current.railEntryKey === item.key;
}

/** Opens Danil Agents directly on a specific messaging agent detail (without internal sidebar list). */
export const inboxAgentPlugin = (agentId: string, title?: string) => ({
  pluginId: INBOX_PLUGIN_ID,
  extensionId: "ai.danil.messaging",
  title: title || t("shell.agent_dock.title"),
  url: INBOX_URL,
  navigation: { module: "agents", agentId, hideAgentList: true } satisfies PluginNavigation,
});

/** Opens the messaging plugin directly on Channels (`Canales`). */
export const channelsPlugin = () => ({
  pluginId: INBOX_PLUGIN_ID,
  extensionId: "ai.danil.messaging",
  title: t("shell.sidebar.channels"),
  url: INBOX_URL,
  navigation: { module: "channels", hideAgentList: true } satisfies PluginNavigation,
});

/** Opens the messaging plugin directly on Connectors (`Conectores`). */
export const connectorsPlugin = () => ({
  pluginId: INBOX_PLUGIN_ID,
  extensionId: "ai.danil.messaging",
  title: t("shell.sidebar.connectors"),
  url: INBOX_URL,
  navigation: { module: "connectors", hideAgentList: true } satisfies PluginNavigation,
});
