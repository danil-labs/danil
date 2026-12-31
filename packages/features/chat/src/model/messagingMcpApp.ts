import { isPlanUpgradeRequired } from "../../../../platform-client/src/plan-rules.ts";
import type { McpAppCall } from "./transcript.ts";

export type MessagingChannelType = "whatsapp" | "instagram" | "messenger" | "web";

export type MessagingConnectAsset = {
  id: string;
  name: string;
  category?: string | null;
};

export type MessagingConnectSession = {
  id: string;
  channelType: MessagingChannelType;
  status: string;
  connectUrl: string | null;
  state: string | null;
  expiresAt: string | null;
  channelId: string | null;
  channelName: string | null;
  publishableKey: string | null;
  discoveredAssets: MessagingConnectAsset[];
  errorCode: string | null;
  errorMessage: string | null;
};

export type MessagingCardTarget = {
  entity: "conversation" | "campaign";
  id: string;
  url: string;
};

const DEFAULT_MESSAGING_ORIGIN = "https://messaging.danil.ai";
export const ALLOWED_MESSAGING_ORIGINS = new Set([
  "https://messaging.danil.ai",
]);

function messagingUiOrigin(): string {
  const configured = (import.meta.env?.VITE_DANIL_MESSAGING_URL as string | undefined)?.trim();
  if (!configured) return DEFAULT_MESSAGING_ORIGIN;
  try {
    const parsed = new URL(configured);
    if (ALLOWED_MESSAGING_ORIGINS.has(parsed.origin)) return parsed.origin;
  } catch {
    // Fallback al origen oficial.
  }
  return DEFAULT_MESSAGING_ORIGIN;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function normalizeToolName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes("__")) {
    const parts = trimmed.split("__");
    return (parts[parts.length - 1] ?? trimmed).trim().toLowerCase();
  }
  if (trimmed.includes("·")) {
    const parts = trimmed.split("·");
    return (parts[parts.length - 1] ?? trimmed).trim().toLowerCase();
  }
  if (trimmed.startsWith("mcp_")) {
    const split = trimmed.slice(4).indexOf("_");
    if (split > 0 && 5 + split < trimmed.length) {
      return trimmed.slice(5 + split).trim().toLowerCase();
    }
  }
  return trimmed.toLowerCase();
}

function extractPayload(result: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!result) return null;
  const structured = asRecord(result.structuredContent);
  if (structured) return structured;
  const content = result.content;
  if (Array.isArray(content)) {
    for (const item of content) {
      const rec = asRecord(item);
      if (rec?.type === "text" && typeof rec.text === "string") {
        try {
          const parsed = asRecord(JSON.parse(rec.text));
          if (parsed) return parsed;
        } catch {
          // Texto plano no JSON.
        }
      }
    }
  }
  return result;
}

function uiMetaOf(call: McpAppCall): Record<string, unknown> | null {
  const fromResult = asRecord(asRecord(call.result?._meta)?.ui);
  if (fromResult) return fromResult;
  const payload = extractPayload(call.result);
  return asRecord(asRecord(payload?._meta)?.ui);
}

/** Detecta si una llamada MCP corresponde al flujo interactivo `ui://danil-messaging/connect`. */
export function isMessagingConnectCall(call: McpAppCall | undefined): boolean {
  if (!call) return false;
  const normalized = normalizeToolName(call.tool);
  if (
    normalized === "messaging_connect_channel_start" ||
    normalized.endsWith("_messaging_connect_channel_start")
  ) {
    return true;
  }
  const ui = uiMetaOf(call);
  return ui?.resourceUri === "ui://danil-messaging/connect";
}

/** Valida que una URL de popup/iframe pertenezca a Danil Messaging o Meta OAuth. */
export function isSafeConnectUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    if (ALLOWED_MESSAGING_ORIGINS.has(parsed.origin)) return true;
    return (
      parsed.hostname === "www.facebook.com" ||
      parsed.hostname === "facebook.com" ||
      parsed.hostname === "www.instagram.com" ||
      parsed.hostname === "api.instagram.com"
    );
  } catch {
    return false;
  }
}

function normalizeChannelType(raw: unknown): MessagingChannelType {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (value === "instagram" || value === "messenger" || value === "web") return value;
  return "whatsapp";
}

function parseAssets(raw: unknown): MessagingConnectAsset[] {
  if (!Array.isArray(raw)) return [];
  const out: MessagingConnectAsset[] = [];
  for (const item of raw) {
    const rec = asRecord(item);
    const id = asString(rec?.id);
    if (!id) continue;
    out.push({
      id,
      name: asString(rec?.name) ?? id,
      category: asString(rec?.category),
    });
  }
  return out;
}

/** Construye el estado inicial de la tarjeta «Conectar canal» a partir de `tools/call`. */
export function parseConnectSessionPayload(call: McpAppCall): MessagingConnectSession | null {
  if (!isMessagingConnectCall(call)) return null;
  const payload = extractPayload(call.result);
  const sessionRec = asRecord(payload?.connect_session) ?? payload;
  const channelRec = asRecord(payload?.channel);
  const channelConfig = asRecord(channelRec?.config);
  const args = asRecord(call.arguments);
  const id =
    asString(sessionRec?.id) ??
    asString(sessionRec?.session_id) ??
    asString(payload?.id) ??
    asString(payload?.session_id);
  const channelType = normalizeChannelType(
    sessionRec?.channel_type ??
      channelRec?.channel_type ??
      payload?.channel_type ??
      args?.channel_type,
  );
  const rawConnectUrl = asString(sessionRec?.connect_url) ?? asString(payload?.connect_url);
  const fallbackConnectUrl = id
    ? `${messagingUiOrigin()}/?mode=connect&channel_type=${encodeURIComponent(channelType)}&session_id=${encodeURIComponent(id)}`
    : null;
  const connectUrl = isSafeConnectUrl(rawConnectUrl) ? rawConnectUrl : fallbackConnectUrl;
  const errorRec = asRecord(sessionRec?.error) ?? asRecord(payload?.error);
  const errorCode =
    asString(sessionRec?.error_code) ??
    asString(payload?.error_code) ??
    asString(sessionRec?.code) ??
    asString(payload?.code) ??
    asString(errorRec?.code);

  if (!id && !connectUrl && !isPlanUpgradeRequired(null, errorCode)) return null;

  return {
    id: id ?? "",
    channelType,
    status: asString(sessionRec?.status) ?? asString(payload?.status) ?? "pending",
    connectUrl,
    state: asString(sessionRec?.state) ?? asString(payload?.state),
    expiresAt: asString(sessionRec?.expires_at) ?? asString(payload?.expires_at),
    channelId:
      asString(sessionRec?.channel_id) ??
      asString(channelRec?.id) ??
      asString(payload?.channel_id),
    channelName:
      asString(sessionRec?.channel_name) ??
      asString(channelRec?.name) ??
      asString(payload?.channel_name),
    publishableKey:
      asString(sessionRec?.publishable_key) ??
      asString(channelConfig?.publishable_key) ??
      asString(channelRec?.publishable_key) ??
      asString(payload?.publishable_key),
    discoveredAssets: parseAssets(sessionRec?.discovered_assets ?? payload?.discovered_assets),
    errorCode,
    errorMessage:
      asString(sessionRec?.error_message) ??
      asString(payload?.error_message) ??
      asString(sessionRec?.detail) ??
      asString(payload?.detail),
  };
}

/** Detecta tarjetas compactas `?mode=card&entity=conversation|campaign&id=<id>` declaradas en `_meta.ui`. */
export function parseMessagingCardTarget(call: McpAppCall | undefined): MessagingCardTarget | null {
  if (!call || isMessagingConnectCall(call)) return null;
  const ui = uiMetaOf(call);
  const entity = ui?.entity;
  if (entity !== "conversation" && entity !== "campaign") return null;
  const payload = extractPayload(call.result);
  const id =
    asString(ui?.entityId) ??
    asString(payload?.id) ??
    asString(entity === "conversation" ? payload?.conversation_id : payload?.campaign_id);
  if (!id) return null;
  return {
    entity,
    id,
    url: `${messagingUiOrigin()}/?mode=card&entity=${entity}&id=${encodeURIComponent(id)}`,
  };
}

export type ConnectCardPhase =
  | "idle"
  | "waiting"
  | "completing"
  | "selecting_asset"
  | "connected"
  | "expired"
  | "plan_upgrade_required"
  | "error";

export type ConnectProblemKey =
  | "chat.messaging_connect.error_expired"
  | "chat.messaging_connect.error_mismatch"
  | "chat.messaging_connect.error_type_mismatch"
  | "chat.messaging_connect.error_generic";

export function deriveInitialConnectPhase(session: MessagingConnectSession): ConnectCardPhase {
  if (session.status === "connected" || session.status === "completed") return "connected";
  if (session.status === "selecting_asset") return "selecting_asset";
  if (session.status === "expired") return "expired";
  if (isPlanUpgradeRequired(null, session.errorCode)) return "plan_upgrade_required";
  if (session.status === "failed" || session.errorCode) return "error";
  return "idle";
}

export function classifyConnectProblem(
  status: number,
  code: string | null | undefined,
): { phase: ConnectCardPhase; key: ConnectProblemKey } {
  if (status === 410 || code === "connect_session_expired") {
    return { phase: "expired", key: "chat.messaging_connect.error_expired" };
  }
  if (status === 409 || code === "reconnect_channel_mismatch") {
    return { phase: "error", key: "chat.messaging_connect.error_mismatch" };
  }
  if (status === 422 || code === "channel_type_mismatch") {
    return { phase: "error", key: "chat.messaging_connect.error_type_mismatch" };
  }
  return { phase: "error", key: "chat.messaging_connect.error_generic" };
}

export function parseAllowedOriginsInput(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Las tarjetas interactivas de Danil Socials se muestran directamente debajo
 * de la fila de ejecución (fuera del acordeón colapsable de `TurnActivity`).
 */
export function isInteractiveMcpApp(call: McpAppCall | undefined): boolean {
  return isMessagingConnectCall(call) || parseMessagingCardTarget(call) !== null;
}

/** Filtro barato: solo un texto con uno de estos orígenes puede traer un enlace de conexión. */
export function hasAllowedConnectOriginPrefix(text: string): boolean {
  for (const origin of ALLOWED_MESSAGING_ORIGINS) {
    if (text.includes(origin)) return true;
  }
  return false;
}

export function canonicalUrlKey(raw: string): string {
  const trimmed = raw.trim();
  try {
    return new URL(trimmed).href;
  } catch {
    return trimmed;
  }
}

export function normalizeExplicitChannel(raw: unknown): MessagingChannelType | null {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (value === "whatsapp" || value === "instagram" || value === "messenger" || value === "web") {
    return value;
  }
  return null;
}

/** Reúne las URLs de conexión ya cubiertas por tarjetas de llamadas MCP del turno. */
export function collectConnectUrls(calls: readonly (McpAppCall | undefined)[]): Set<string> {
  const urls = new Set<string>();
  for (const call of calls) {
    if (!call) continue;
    const session = parseConnectSessionPayload(call);
    if (!session?.connectUrl) continue;
    const trimmed = session.connectUrl.trim();
    const canonical = canonicalUrlKey(trimmed);
    urls.add(trimmed);
    urls.add(canonical);
  }
  return urls;
}

/** Extrae una pista explícita de canal (`channel_type`) desde una llamada MCP de conexión. */
export function connectCallChannelHint(call: McpAppCall | undefined): MessagingChannelType | null {
  if (!call || !isMessagingConnectCall(call)) return null;
  const payload = extractPayload(call.result);
  const sessionRec = asRecord(payload?.connect_session) ?? payload;
  const channelRec = asRecord(payload?.channel);
  const args = asRecord(call.arguments);
  return (
    normalizeExplicitChannel(sessionRec?.channel_type) ??
    normalizeExplicitChannel(channelRec?.channel_type) ??
    normalizeExplicitChannel(payload?.channel_type) ??
    normalizeExplicitChannel(args?.channel_type)
  );
}

/** Normaliza eventos `postMessage` emitidos por `danil-messaging-ui` al completar la conexión. */
export function parseChannelConnectedMessage(
  raw: unknown,
): { sessionId: string | null; channelName: string | null } | null {
  const msg = asRecord(raw);
  if (!msg) return null;
  if (
    msg.type !== "danil:channel-connected" &&
    msg.method !== "ui/notifications/channel-connected"
  ) {
    return null;
  }
  const params = asRecord(msg.params) ?? msg;
  const channel = asRecord(params.channel);
  return {
    sessionId: asString(params.session_id) ?? asString(params.sessionId),
    channelName: asString(params.channel_name) ?? asString(channel?.name),
  };
}
