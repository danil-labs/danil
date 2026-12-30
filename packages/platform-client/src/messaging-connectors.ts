/**
 * Lecturas ligeras de canales de mensajería y conectores HTTP personalizados
 * a través del puente proxy acotado (`messaging-proxy.ts`).
 */
import { currentEdgeOrigin, type edgeFetch } from "./client.ts";
import { CUSTOM_CONNECTORS_PROXY_PATH, executePluginProxyHttp, MESSAGING_CHANNELS_PROXY_PATH } from "./messaging-proxy.ts";

type MessagingChannelKind = "whatsapp" | "instagram" | "messenger" | "web" | "telegram" | "sms";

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

/**
 * La lectura falló (HTTP fuera de 2xx que no es «capacidad ausente», o sin red): no es una lista vacía.
 * `status` es `null` cuando no hubo respuesta.
 */
export class MessagingConnectorsReadError extends Error {
  readonly status: number | null;
  readonly path: string;
  constructor(path: string, status: number | null, cause?: unknown) {
    super(status === null ? `${path}: network error` : `${path}: HTTP ${status}`, cause === undefined ? undefined : { cause });
    this.name = "MessagingConnectorsReadError";
    this.path = path;
    this.status = status;
  }
}

/** 404 y 501: la capacidad no existe en este borde o motor; eso sí es «no hay nada» (Regla 10). */
const ABSENT_STATUS = new Set([404, 501]);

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
  let reply;
  try {
    reply = await executePluginProxyHttp(
      {
        method: "GET",
        path,
        context: options.context,
        workspaceId: options.workspaceId,
        signal: options.signal,
      },
      deps,
    );
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new MessagingConnectorsReadError(path, null, error);
  }
  if (!reply.ok) {
    if (ABSENT_STATUS.has(reply.status)) return [];
    throw new MessagingConnectorsReadError(path, reply.status);
  }
  if (!reply.body) return [];
  if (Array.isArray(reply.body)) return reply.body;
  if (typeof reply.body === "object") {
    const obj = reply.body as { data?: unknown; items?: unknown };
    if (Array.isArray(obj.data)) return obj.data;
    if (Array.isArray(obj.items)) return obj.items;
  }
  return [];
}

/**
 * Lista los canales de mensajería activos en el workspace/organización actual.
 * Ante 404/501 (capacidad ausente) devuelve `[]`; cualquier otro fallo lanza `MessagingConnectorsReadError`.
 */
export async function listMessagingChannels(
  options: MessagingConnectorsReadOptions = {},
  deps: MessagingConnectorsReadDeps = {},
): Promise<ConnectedMessagingChannel[]> {
  const rawItems = await fetchProxyList(MESSAGING_CHANNELS_PROXY_PATH, options, deps);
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
 * Ante 404/501 (capacidad ausente) devuelve `[]`; cualquier otro fallo lanza `MessagingConnectorsReadError`.
 */
export async function listCustomHttpConnectors(
  options: MessagingConnectorsReadOptions = {},
  deps: MessagingConnectorsReadDeps = {},
): Promise<ConnectedHttpConnector[]> {
  const rawItems = await fetchProxyList(CUSTOM_CONNECTORS_PROXY_PATH, options, deps);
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
