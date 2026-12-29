/**
 * La conexión de cuenta de un plugin en Configuración › Plugins: qué diálogo abre «Conectar»
 * (la cuenta OAuth del manifiesto o el token sellado), cómo se abre «Volver a conectar» desde un `409`
 * y cómo se resuelve un pedido `connect:<slug>`.
 */
import { createEffect, createMemo, createSignal, type Accessor } from "solid-js";
import type { ExtensionReconnectRequest } from "../../../../platform-client/src/extension-connections.ts";
import { optionalAccountFor } from "../model/extension-accounts";
import { extensionConnectMode, findExtensionByIntent } from "../model/extensions";
import { clearConnectorIntent, connectorIntent } from "../queries/connector-intent";
import type { createExtensionConnections } from "../queries/extension-connections";
import type { ExtensionCatalogItem } from "../queries/extensions";

export type OAuthTarget = {
  extensionId: string;
  /** Una de las cuentas opcionales del plugin; `null` es la principal. */
  connectionId: string | null;
  reconnect: ExtensionReconnectRequest | null;
};

export function createExtensionConnect(deps: {
  items: Accessor<ExtensionCatalogItem[]>;
  loading: Accessor<boolean>;
  isAdmin: Accessor<boolean>;
  isPlanLocked: (item: ExtensionCatalogItem) => boolean;
  connections: ReturnType<typeof createExtensionConnections>;
}) {
  const [oauthTarget, setOauthTarget] = createSignal<OAuthTarget | null>(null);
  const [secretTarget, setSecretTarget] = createSignal<ExtensionCatalogItem | null>(null);

  const modeOf = (item: ExtensionCatalogItem) => extensionConnectMode(item, deps.connections.itemsOf(item.id));

  /** «Conectar»: la cuenta OAuth si el manifiesto la declara y se ofrece; si no, el token sellado (solo admin). */
  const openConnect = (item: ExtensionCatalogItem, reconnect: ExtensionReconnectRequest | null = null, connectionId: string | null = null) => {
    const mode = modeOf(item);
    if (connectionId || mode === "oauth") {
      setOauthTarget({ extensionId: item.id, connectionId, reconnect });
      void deps.connections.load(item.id, true);
    } else if (mode === "secret" && deps.isAdmin()) {
      setSecretTarget(item);
    }
  };

  /** Un `409` de reconexión: abre «Volver a conectar» del plugin que nombra. `false` si no hay a cuál. */
  const openReconnect = (request: ExtensionReconnectRequest, fallback?: ExtensionCatalogItem): boolean => {
    const item = (request.extension_id && deps.items().find((i) => i.id === request.extension_id)) || fallback;
    if (!item || modeOf(item) !== "oauth") return false;
    openConnect(item, request, optionalAccountFor(item, request.provider));
    return true;
  };

  createEffect(() => {
    const requested = connectorIntent();
    if (!requested || deps.loading()) return;
    const matched = findExtensionByIntent(deps.items(), requested);
    if (matched && (matched.installed || !deps.isPlanLocked(matched))) openConnect(matched, null, optionalAccountFor(matched, requested));
    clearConnectorIntent(requested);
  });

  const accountKey = createMemo(() => {
    const target = oauthTarget();
    return target && `${target.extensionId}:${target.connectionId ?? ""}`;
  });

  return { accountKey, oauthTarget, setOauthTarget, secretTarget, setSecretTarget, modeOf, openConnect, openReconnect };
}
