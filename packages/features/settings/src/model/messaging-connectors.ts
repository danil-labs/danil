/**
 * Reglas puras para agrupar y resumir canales de mensajería y conectores HTTP
 * en Configuración › Conectores y en el menú rápido del riel izquierdo.
 */
import type { ConnectedMessagingChannel } from "../../../../platform-client/src/messaging-connectors.ts";

export const CATALOG_MESSAGING_CHANNELS = ["whatsapp", "instagram", "web"] as const;
export type CatalogMessagingChannelId = (typeof CATALOG_MESSAGING_CHANNELS)[number];

/** Agrupa canales activos por tipo del catálogo y ordena alfabéticamente por nombre. */
export function groupChannelsByType(
  channels: readonly ConnectedMessagingChannel[],
): Record<CatalogMessagingChannelId, ConnectedMessagingChannel[]> {
  const grouped: Record<CatalogMessagingChannelId, ConnectedMessagingChannel[]> = {
    whatsapp: [],
    instagram: [],
    web: [],
  };
  for (const ch of channels) {
    if (ch.channelType === "whatsapp" || ch.channelType === "instagram" || ch.channelType === "web") {
      grouped[ch.channelType].push(ch);
    }
  }
  for (const key of CATALOG_MESSAGING_CHANNELS) {
    grouped[key].sort((a, b) => a.name.localeCompare(b.name));
  }
  return grouped;
}

/** Limita la cantidad de chips visibles en una card y reporta el sobrante. */
export function summarizeChipLabels<T extends { name: string }>(
  items: readonly T[],
  maxVisible = 4,
): { visible: T[]; overflow: number } {
  const cap = Math.max(0, Math.floor(maxVisible));
  const visible = items.slice(0, cap);
  return { visible, overflow: Math.max(0, items.length - visible.length) };
}

/** Resume una lista de canales o APIs HTTP en una fila compacta del menú izquierdo. */
export function summarizeMenuChip(
  items: readonly { name: string }[],
): { label: string | null; extraCount: number } {
  if (items.length === 0) return { label: null, extraCount: 0 };
  return { label: items[0].name, extraCount: Math.max(0, items.length - 1) };
}
