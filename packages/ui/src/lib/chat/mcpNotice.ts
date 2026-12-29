type NoticeMessage = { role: string; meta?: string | null; text?: string | null };

/** Por qué un servidor MCP no entró en el turno: la clave de la frase que lo explica. */
export const MCP_NOTICES = ["chat.notice.free_router_mcp_unavailable", "chat.notice.mcp_reserved_env"] as const;
export type McpNotice = (typeof MCP_NOTICES)[number];
export type McpNoticeRow = { notice: McpNotice; names: string[] | null };

export const isMcpNotice = (text: string | null | undefined): text is McpNotice => MCP_NOTICES.some((key) => key === text);

/** Las identidades son datos de la fila siguiente, nunca prosa del modelo. */
export function mcpNoticeAt(messages: readonly NoticeMessage[], index: number): McpNoticeRow | null {
  const message = messages[index];
  if (message?.role !== "system" || message.meta !== "aviso") return null;
  const notice = message.text;
  if (!isMcpNotice(notice)) return null;
  const next = messages[index + 1];
  if (next?.role !== "system" || next.meta !== "aviso" || !next.text || next.text.length > 32768) return { notice, names: null };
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

/** Al abrir una tarea en marcha, el mismo aviso llega guardado y en vivo: dentro de un turno se pinta una vez. */
export function isRepeatedMcpNotice(messages: readonly NoticeMessage[], index: number): boolean {
  const row = mcpNoticeAt(messages, index);
  if (!row) return false;
  const names = JSON.stringify(row.names);
  for (let i = index - 1; i >= 0 && messages[i].role !== "user"; i--) {
    const earlier = mcpNoticeAt(messages, i);
    // Sin lista todavía: la fila que la trae viene en el evento siguiente.
    if (earlier?.notice === row.notice && (!row.names || JSON.stringify(earlier.names) === names)) return true;
  }
  return false;
}

/** La frase ya traducida y, debajo, los servidores entre comillas. */
export function mcpNoticeText({ names }: McpNoticeRow, sentence: string): string {
  return [sentence, names?.map((name) => JSON.stringify(name)).join(", ")].filter(Boolean).join("\n");
}
