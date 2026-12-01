import { t } from "../../../ui/src/lib/i18n";

/** The Inbox is the messaging plugin: the rail's Inbox opens it as the main view, in its `<iframe>`. */
export const INBOX_PLUGIN_ID = "messaging";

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

/** What `activeView.openPlugin` needs to show the Inbox. */
export const inboxPlugin = () => ({ pluginId: INBOX_PLUGIN_ID, title: t("shell.sidebar.inbox"), url: INBOX_URL });
