/**
 * Resolución pura de tarjetas de chat declaradas por plugins (`ui.chat[]`)
 * a partir del resultado de una llamada a herramienta MCP (`McpAppCall`).
 */
import {
  getActiveExtensionUiSnapshot,
  matchPluginChatItemForTool,
  type PluginChatItem,
} from "../../../../platform-client/src/extensions.ts";
import type { McpAppCall } from "./transcript.ts";

/** Extrae el payload JSON estructurado desde un `CallToolResult` de MCP o un objeto plano. */
export function extractToolResultData(result: unknown): unknown {
  if (result === null || result === undefined) return undefined;
  if (typeof result === "string") {
    try {
      return JSON.parse(result);
    } catch {
      return { text: result };
    }
  }
  if (typeof result !== "object") return result;
  const rec = result as Record<string, unknown>;
  if (rec.structuredContent !== undefined) return rec.structuredContent;
  if (Array.isArray(rec.content)) {
    for (const part of rec.content) {
      if (part && typeof part === "object" && (part as Record<string, unknown>).type === "text") {
        const txt = (part as Record<string, unknown>).text;
        if (typeof txt === "string" && txt.trim()) {
          try {
            return JSON.parse(txt);
          } catch {
            // Siguiente bloque o texto plano.
          }
        }
      }
    }
  }
  return result;
}

/** Busca la tarjeta `ui.chat[]` de los plugins activos que corresponde a `call.tool`. */
export function resolvePluginChatCard(
  call: Pick<McpAppCall, "tool" | "result">,
  chatItems: readonly PluginChatItem[] = getActiveExtensionUiSnapshot().chatItems,
): { item: PluginChatItem; data: unknown } | null {
  const item = matchPluginChatItemForTool(chatItems, call.tool);
  if (!item) return null;
  const data = extractToolResultData(call.result);
  return { item, data };
}
