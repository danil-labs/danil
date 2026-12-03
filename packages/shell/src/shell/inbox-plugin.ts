import { t } from "../../../ui/src/lib/i18n.ts";
import type { PluginNavigation } from "../../../ui/src/lib/activeView.ts";

/** The Inbox is the messaging plugin: the rail's Inbox, Inventory, and Inbox Agents open it inside the shared `<iframe>`. */
export const INBOX_PLUGIN_ID = "messaging";
export type MessagingModule = "inbox" | "inventory" | "campaigns" | "agents" | "channels" | "connectors";

const DEFAULT_INBOX_URL = "https://messaging.danil.ai";
const ALLOWED_INBOX_ORIGINS = new Set([
  "https://messaging.danil.ai",
  "https://messaging-staging.danil.ai",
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

/** Adds initial route hints (`module`, `agent_id`, `tab`, `hide_agent_list`) cleanly to the plugin URL. */
export function buildPluginUrl(baseUrl: string, navigation?: PluginNavigation): string {
  if (!navigation?.module && !navigation?.agentId && !navigation?.tab && !navigation?.hideAgentList) return baseUrl;
  try {
    const parsed = new URL(baseUrl);
    if (navigation.module) parsed.searchParams.set("module", navigation.module);
    if (navigation.agentId) parsed.searchParams.set("agent_id", navigation.agentId);
    if (navigation.tab) parsed.searchParams.set("tab", navigation.tab);
    if (navigation.hideAgentList) parsed.searchParams.set("hide_agent_list", "1");
    return parsed.toString();
  } catch {
    return baseUrl;
  }
}

/** What `activeView.openPlugin` needs to show the Inbox. */
export const inboxPlugin = () => ({
  pluginId: INBOX_PLUGIN_ID,
  title: t("shell.sidebar.inbox"),
  url: INBOX_URL,
  navigation: { module: "inbox", hideAgentList: true } satisfies PluginNavigation,
});

/** Opens the messaging plugin directly on the Inventory module. */
export const inventoryPlugin = () => ({
  pluginId: INBOX_PLUGIN_ID,
  title: t("shell.sidebar.inventory"),
  url: INBOX_URL,
  navigation: { module: "inventory", hideAgentList: true } satisfies PluginNavigation,
});

/** Opens the messaging plugin directly on Campaigns (and Templates). */
export const campaignsPlugin = () => ({
  pluginId: INBOX_PLUGIN_ID,
  title: t("shell.sidebar.campaigns"),
  url: INBOX_URL,
  navigation: { module: "campaigns", hideAgentList: true } satisfies PluginNavigation,
});

/** Opens Danil Agents directly on a specific agent detail (defaulting to the live Test Chat tab, without internal sidebar list). */
export const inboxAgentPlugin = (agentId: string, title?: string, tab: string | null = "test") => ({
  pluginId: INBOX_PLUGIN_ID,
  title: title || t("shell.agent_dock.title"),
  url: INBOX_URL,
  navigation: { module: "agents", agentId, ...(tab ? { tab } : {}), hideAgentList: true } satisfies PluginNavigation,
});

/** Opens the messaging plugin directly on Channels (`Canales`). */
export const channelsPlugin = () => ({
  pluginId: INBOX_PLUGIN_ID,
  title: t("shell.sidebar.channels"),
  url: INBOX_URL,
  navigation: { module: "channels", hideAgentList: true } satisfies PluginNavigation,
});

/** Opens the messaging plugin directly on Connectors (`Conectores`). */
export const connectorsPlugin = () => ({
  pluginId: INBOX_PLUGIN_ID,
  title: t("shell.sidebar.connectors"),
  url: INBOX_URL,
  navigation: { module: "connectors", hideAgentList: true } satisfies PluginNavigation,
});
