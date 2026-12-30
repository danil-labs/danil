const MCP_NOTICES = ["chat.notice.free_router_mcp_unavailable", "chat.notice.mcp_reserved_env"] as const;
export type McpNotice = (typeof MCP_NOTICES)[number];
const isMcpNotice = (text: string | null | undefined): text is McpNotice => MCP_NOTICES.some((key) => key === text);

export type ComposerBannerKind =
  | "mode_unconfirmed"
  | "mcp_free_router"
  | "mcp_config"
  | "handler_tool_missing"
  | "handler_no_memory";

export type ComposerBanner = {
  id: string;
  kind: ComposerBannerKind;
  names?: string[];
};

/** Avisos de encargado que en vivo van al banner del compositor en lugar de intercalarse en el hilo. */
export const LIVE_BANNER_HANDLER_METAS: ReadonlySet<string> = new Set([
  "handler_requires_tool_missing",
  "handler_memory_unavailable",
  "handler_memory_in_doubt",
]);

const MCP_TRANSPORT_NOTICE = /^El servidor MCP «([^»]+)» no se le pasó al agente en este turno:/;

export function parseMcpTransportNotice(text: string): string | null {
  return MCP_TRANSPORT_NOTICE.exec(text)?.[1]?.trim() || null;
}

export function parseMcpNoticeNames(text: string): string[] | null {
  if (!text || text.length > 32768) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed) || !parsed.every((name) => typeof name === "string")) return null;
    return parsed.slice(0, 32).map((name) => Array.from(name).slice(0, 480).join(""));
  } catch {
    return null;
  }
}

/**
 * Clasifica un `ChatEvent(kind="notice")` en vivo que pertenece al banner del compositor
 * (MCP no cargado o encargado sin herramienta/memoria) en vez del hilo de la conversación.
 */
export function classifyLiveNotice(
  text: string,
  meta: string | undefined,
  pendingMcp: McpNotice | null,
):
  | { handled: false }
  | { handled: true; nextPendingMcp: McpNotice | null; banner?: ComposerBanner } {
  if (pendingMcp) {
    const names = parseMcpNoticeNames(text);
    if (names) {
      const kind: ComposerBannerKind =
        pendingMcp === "chat.notice.free_router_mcp_unavailable" ? "mcp_free_router" : "mcp_config";
      return {
        handled: true,
        nextPendingMcp: null,
        banner: { id: kind, kind, names },
      };
    }
  }
  if (isMcpNotice(text)) {
    const kind: ComposerBannerKind =
      text === "chat.notice.free_router_mcp_unavailable" ? "mcp_free_router" : "mcp_config";
    return {
      handled: true,
      nextPendingMcp: text,
      banner: { id: kind, kind },
    };
  }
  const transportServer = parseMcpTransportNotice(text);
  if (transportServer) {
    return {
      handled: true,
      nextPendingMcp: null,
      banner: { id: "mcp_config", kind: "mcp_config", names: [transportServer] },
    };
  }
  if (meta && LIVE_BANNER_HANDLER_METAS.has(meta)) {
    const kind: ComposerBannerKind =
      meta === "handler_requires_tool_missing" ? "handler_tool_missing" : "handler_no_memory";
    return {
      handled: true,
      nextPendingMcp: null,
      banner: { id: kind, kind },
    };
  }
  return { handled: false };
}

/** Inserta o fusiona un banner por `id` (une nombres de servidores MCP sin duplicarlos). */
export function upsertComposerBanner(
  current: readonly ComposerBanner[],
  incoming: ComposerBanner,
): ComposerBanner[] {
  const idx = current.findIndex((b) => b.id === incoming.id);
  if (idx < 0) return [...current, incoming];
  const existing = current[idx];
  const mergedNames = incoming.names?.length
    ? [...new Set([...(existing.names ?? []), ...incoming.names])]
    : existing.names;
  const next = [...current];
  next[idx] = { ...existing, ...incoming, ...(mergedNames?.length ? { names: mergedNames } : {}) };
  return next;
}
