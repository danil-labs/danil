import { For, Show } from "solid-js";
import type { ExtensionConnection } from "../../../../platform-client/src/extensions.ts";
import { Button } from "../../../../ui/src/Button";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { connectionById, optionalAccounts } from "../model/extension-accounts";
import { localizedExtensionText } from "../model/extensions";
import type { ExtensionCatalogItem } from "../queries/extensions";
import { ExtensionFact } from "./ExtensionFact";

/** Las cuentas opcionales de un plugin instalado. Sin conectar no avisan de nada: solo se ofrecen. */
export function ExtensionOptionalAccounts(props: {
  item: ExtensionCatalogItem;
  /** Lo que respondió el servidor; `null` mientras no se sabe. */
  connections: ExtensionConnection[] | null;
  busy: boolean;
  onOpen: (connectionId: string) => void;
}) {
  const value = (c: ExtensionConnection) => {
    if (c.status === "needs_reconnect") return t("settings.extensions.optional.needs_reconnect");
    if (c.status === "connected") return c.account_label ?? t("settings.connectors.state.connected");
    return t("settings.extensions.optional.value");
  };
  const action = (c: ExtensionConnection) => {
    if (c.status === "needs_reconnect") return t("settings.connectors.reconnect");
    return c.status === "connected" ? t("settings.connectors.manage") : t("settings.extensions.action.connect");
  };
  return (
    <For each={optionalAccounts(props.item)}>
      {(declared) => (
        <Show when={connectionById(props.connections, declared)}>
          {(c) => (
            <Show when={c().status !== "not_offered"}>
              <div data-extension-optional-account={declared.id}>
                <ExtensionFact label={localizedExtensionText(declared.title, lengua()) || t("settings.extensions.account")} value={value(c())}>
                  <Button type="button" variant="ghost" size="sm" disabled={props.busy} onClick={() => props.onOpen(declared.id)}>
                    {action(c())}
                  </Button>
                </ExtensionFact>
              </div>
            </Show>
          )}
        </Show>
      )}
    </For>
  );
}
