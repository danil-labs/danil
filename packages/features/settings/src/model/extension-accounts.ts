/**
 * Un plugin puede declarar varias conexiones de cuenta. La primera es la suya; las demás son opcionales: se ofrecen
 * sin pedir nada ni cambiar el estado del plugin (quien solo usa Jira no tiene Bitbucket «pendiente»).
 */
import type { ExtensionCatalogItem } from "../../../../platform-client/src/extensions-cache.ts";
import { extensionOAuthConnections, type ExtensionOAuthConnection } from "./extensions.ts";

/** La conexión declarada con ese `id`; sin `id`, la principal. */
export function accountConnection(item: ExtensionCatalogItem, id: string | null): ExtensionOAuthConnection | null {
  const all = extensionOAuthConnections(item);
  return (id ? all.find((conn) => conn.id === id) : all[0]) ?? null;
}

/** Las que siguen a la principal. */
export const optionalAccounts = (item: ExtensionCatalogItem): ExtensionOAuthConnection[] => extensionOAuthConnections(item).slice(1);

/** La conexión opcional de ese proveedor (`connect:bitbucket`, un `409` que lo nombra); `null` = la principal. */
export function optionalAccountFor(item: ExtensionCatalogItem, provider: string | null | undefined): string | null {
  const target = provider?.trim().toLowerCase();
  const offers = (conn: ExtensionOAuthConnection | null) => conn?.providers.some((p) => p.toLowerCase() === target) ?? false;
  // Un proveedor que comparten las dos cuentas es de la principal.
  if (!target || offers(accountConnection(item, null))) return null;
  return optionalAccounts(item).find(offers)?.id ?? null;
}

/** El estado de una conexión en la respuesta del servidor: por `id`, no por posición. */
export function connectionById<T extends { id: string }>(items: readonly T[] | null, declared: ExtensionOAuthConnection | null): T | null {
  return items?.find((c) => c.id === declared?.id) ?? null;
}
