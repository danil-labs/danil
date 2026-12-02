import {
  listCustomHttpConnectors,
  listMessagingChannels,
  type ConnectedHttpConnector,
  type ConnectedMessagingChannel,
} from "../../../../platform-client/src/messaging-connectors.ts";

export type MessagingConnectorsSnapshot = {
  channels: ConnectedMessagingChannel[];
  httpConnectors: ConnectedHttpConnector[];
};

const EMPTY_SNAPSHOT: MessagingConnectorsSnapshot = {
  channels: [],
  httpConnectors: [],
};

const cache = new Map<string, MessagingConnectorsSnapshot>();

function scopeKey(context?: string | null, workspaceId?: string | null): string {
  return `${context ?? ""}|${workspaceId ?? ""}`;
}

export function peekMessagingConnectorsSnapshot(
  options: { context?: string | null; workspaceId?: string | null } = {},
): MessagingConnectorsSnapshot {
  return cache.get(scopeKey(options.context, options.workspaceId)) ?? EMPTY_SNAPSHOT;
}

export async function readMessagingConnectorsSnapshot(
  options: { context?: string | null; workspaceId?: string | null; signal?: AbortSignal } = {},
): Promise<MessagingConnectorsSnapshot> {
  const [channels, httpConnectors] = await Promise.all([
    listMessagingChannels(options),
    listCustomHttpConnectors(options),
  ]);
  const sortedHttp = [...httpConnectors].sort((a, b) => a.name.localeCompare(b.name));
  const snapshot: MessagingConnectorsSnapshot = { channels, httpConnectors: sortedHttp };
  if (!options.signal?.aborted) {
    cache.set(scopeKey(options.context, options.workspaceId), snapshot);
  }
  return snapshot;
}
