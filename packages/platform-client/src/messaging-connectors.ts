/**
 * Lecturas ligeras de canales de mensajería y conectores HTTP personalizados
 * a través del puente proxy `/v1/messaging/*` y `/v1/connectors/*`.
 */
import { currentEdgeOrigin, type edgeFetch } from "./client.ts";
import { executePluginProxyHttp } from "./messaging-proxy.ts";

export type MessagingChannelKind = "whatsapp" | "instagram" | "messenger" | "web" | "telegram" | "sms";

export type ConnectedMessagingChannel = {
  id: string;
  channelType: MessagingChannelKind;
  name: string;
  identity: string | null;
  status: string;
};

export type ConnectedHttpConnector = {
  id: string;
  slug: string;
  name: string;
  state: string;
  operationsCount: number;
};

export type MessagingConnectorsReadOptions = {
  context?: string | null;
  workspaceId?: string | null;
  signal?: AbortSignal;
};

export type MessagingConnectorsReadDeps = {
  origin?: string | null;
  fetcher?: typeof fetch;
  deskFetch?: typeof edgeFetch;
};

const CHANNEL_KINDS = new Set<MessagingChannelKind>([
  "whatsapp",
  "instagram",
  "messenger",
  "web",
  "telegram",
  "sms",
]);

function hasTauriHost(): boolean {
  return typeof window !== "undefined" && Boolean((window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

function asTrimmed(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function normalizeChannelKind(raw: unknown): MessagingChannelKind | null {
  const lowered = asTrimmed(raw)?.toLowerCase();
  if (!lowered || !CHANNEL_KINDS.has(lowered as MessagingChannelKind)) return null;
  return lowered as MessagingChannelKind;
}

async function fetchProxyList(
  path: string,
  options: MessagingConnectorsReadOptions,
  deps: MessagingConnectorsReadDeps,
): Promise<unknown[]> {
  const origin = deps.origin !== undefined ? deps.origin : currentEdgeOrigin();
  if (!origin) {
    if (!options.context) return [];
    if (!deps.deskFetch && !hasTauriHost()) return [];
  }
  try {
    const reply = await executePluginProxyHttp(
      {
        method: "GET",
        path,
        context: options.context,
        workspaceId: options.workspaceId,
        signal: options.signal,
      },
      deps,
    );
    if (!reply.ok || !reply.body) return [];
    if (Array.isArray(reply.body)) return reply.body;
    if (typeof reply.body === "object") {
      const obj = reply.body as { data?: unknown; items?: unknown };
      if (Array.isArray(obj.data)) return obj.data;
      if (Array.isArray(obj.items)) return obj.items;
    }
    return [];
  } catch {
    return [];
  }
}

/**
 * Lista los canales de mensajería activos en el workspace/organización actual.
 * Ante 404/501/sin red degrada silenciosamente a `[]` (Regla 10).
 */
export async function listMessagingChannels(
  options: MessagingConnectorsReadOptions = {},
  deps: MessagingConnectorsReadDeps = {},
): Promise<ConnectedMessagingChannel[]> {
  const rawItems = await fetchProxyList("/v1/messaging/channels", options, deps);
  const out: ConnectedMessagingChannel[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const id = asTrimmed(item.id);
    const channelType = normalizeChannelKind(item.channel_type ?? item.channelType);
    if (!id || !channelType) continue;
    const status = (asTrimmed(item.status) ?? "active").toLowerCase();
    if (item.archived === true || status === "archived" || status === "deleted") continue;
    const identity = asTrimmed(item.identity);
    const name = asTrimmed(item.name) ?? identity ?? channelType;
    out.push({ id, channelType, name, identity, status });
  }
  return out;
}

/**
 * Lista los conectores HTTP personalizados (`custom-http`) disponibles en la organización.
 * Ante 404/501/sin red degrada silenciosamente a `[]` (Regla 10).
 */
export async function listCustomHttpConnectors(
  options: MessagingConnectorsReadOptions = {},
  deps: MessagingConnectorsReadDeps = {},
): Promise<ConnectedHttpConnector[]> {
  const rawItems = await fetchProxyList("/v1/connectors/custom", options, deps);
  const out: ConnectedHttpConnector[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const slug = asTrimmed(item.slug);
    const id = asTrimmed(item.id) ?? asTrimmed(item.connector_id) ?? slug;
    if (!id) continue;
    const state = (asTrimmed(item.state) ?? "active").toLowerCase();
    if (state === "disabled" || state === "deleted") continue;
    const name = asTrimmed(item.display_name) ?? asTrimmed(item.name) ?? slug ?? id;
    const operationsCount = Array.isArray(item.operations)
      ? item.operations.length
      : typeof item.operations_count === "number" && Number.isFinite(item.operations_count)
        ? Math.max(0, Math.floor(item.operations_count))
        : 0;
    out.push({ id, slug: slug ?? id, name, state, operationsCount });
  }
  return out;
}
