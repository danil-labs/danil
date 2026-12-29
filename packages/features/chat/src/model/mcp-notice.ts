type NoticeMessage = { role: string; meta?: string; text: string };

/** Por qué un servidor MCP no entró en el turno: la clave de la frase que lo explica. */
export const MCP_NOTICES = ["chat.notice.free_router_mcp_unavailable", "chat.notice.mcp_reserved_env"] as const;
export type McpNotice = (typeof MCP_NOTICES)[number];

/** Las identidades son datos de la fila siguiente, nunca prosa del modelo. */
export function mcpNoticeAt(messages: readonly NoticeMessage[], index: number): { notice: McpNotice; names: string[] | null } | null {
  const message = messages[index];
  if (message?.role !== "system" || message.meta !== "aviso") return null;
  const notice = MCP_NOTICES.find((key) => key === message.text);
  if (!notice) return null;
  const next = messages[index + 1];
  if (next?.role !== "system" || next.meta !== "aviso" || next.text.length > 32768) return { notice, names: null };
  try {
    const names: unknown = JSON.parse(next.text);
    return {
      notice,
      names: Array.isArray(names) && names.every((name) => typeof name === "string")
        ? names.slice(0, 32).map((name: string) => Array.from(name).slice(0, 480).join(""))
        : null,
    };
  } catch {
    return { notice, names: null };
  }
}
