/**
 * «Usar mi cuenta para los canales» en Configuración › Plugins: qué ve cada tarjeta y qué hace el botón
 * (`PUT`/`DELETE …/installation/agent-connection`). Solo para plugins con cara Canal y `oauth2`.
 */
import type { Accessor } from "solid-js";
import { accountConnection, connectionById } from "../model/extension-accounts";
import { agentConnectionView, extensionUsesAgentConnection } from "../model/extensions";
import type { createExtensionConnections } from "../queries/extension-connections";
import type { ExtensionCatalogItem } from "../queries/extensions";
import type { ExtensionAgentConnectionProps } from "./ExtensionAgentConnection";

export function createExtensionAgentConnection(deps: {
  isAdmin: Accessor<boolean>;
  personId: () => string | null;
  connections: ReturnType<typeof createExtensionConnections>;
  /** Corre una acción sobre el plugin con su estado de «ocupado» y su manejo de fallos. */
  run: (item: ExtensionCatalogItem, task: () => Promise<void>) => Promise<void>;
  /** Actualiza el `agent_oauth_subject` del plugin sin recargar el catálogo. */
  setSubject: (extensionId: string, subject: string | null) => void;
}) {
  const apply = (item: ExtensionCatalogItem, designate: boolean) =>
    deps.run(item, async () => {
      const installation = await deps.connections.designate(item.id, designate);
      deps.setSubject(item.id, installation?.agent_oauth_subject ?? (designate ? deps.personId() : null));
    });

  /** Lo que pinta la tarjeta, o `null` si el plugin no usa una cuenta para los canales. */
  return (item: ExtensionCatalogItem): Omit<ExtensionAgentConnectionProps, "busy"> | null => {
    if (!item.installed || item.status !== "active" || !extensionUsesAgentConnection(item)) return null;
    const view = agentConnectionView(item, deps.personId());
    const mine = connectionById(deps.connections.itemsOf(item.id), accountConnection(item, null));
    return {
      view,
      // Designarse exige ser admin (lo valida el Hub) y tener la cuenta propia conectada.
      canDesignate: deps.isAdmin() && mine?.status === "connected",
      canClear: deps.isAdmin() || view.kind === "me",
      onDesignate: () => void apply(item, true),
      onClear: () => void apply(item, false),
    };
  };
}
