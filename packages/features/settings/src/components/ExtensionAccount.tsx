import { lengua, t } from "../../../../ui/src/lib/i18n";
import { accountConnection, connectionById } from "../model/extension-accounts";
import { extensionMarkSource, localizedExtensionText } from "../model/extensions";
import type { createExtensionConnections } from "../queries/extension-connections";
import type { ExtensionCatalogItem } from "../queries/extensions";
import type { OAuthTarget } from "./extension-connect";
import { ProviderConnectorDialog } from "./ProviderConnectorDialog";

/** El diálogo de una cuenta del plugin: la principal, o una opcional con su propio nombre y su marca. */
export function ExtensionAccount(props: {
  item: ExtensionCatalogItem;
  name: string;
  summary: string;
  target: OAuthTarget;
  connections: ReturnType<typeof createExtensionConnections>;
  onClose: () => void;
}) {
  const declared = () => accountConnection(props.item, props.target.connectionId);
  const optional = () => (props.target.connectionId ? declared() : null);
  const mark = () => {
    const source = extensionMarkSource(props.item);
    const provider = optional()?.providers[0];
    return provider && !source.isPrivate ? { slug: provider, icon: source.icon, providers: [source.slug] } : source;
  };
  return (
    <ProviderConnectorDialog
      extensionId={props.item.id}
      name={localizedExtensionText(optional()?.title, lengua()) || props.name}
      summary={optional() ? t("settings.extensions.optional.body", { name: props.name }) : props.summary}
      mark={mark()}
      declared={declared()}
      state={props.connections.stateOf(props.item.id)}
      connection={connectionById(props.connections.itemsOf(props.item.id), declared())}
      reconnect={props.target.reconnect}
      refresh={() => props.connections.load(props.item.id, true)}
      start={(c) => props.connections.start(props.item.id, c)}
      disconnect={(c) => props.connections.disconnect(props.item.id, c)}
      onClose={props.onClose}
    />
  );
}
