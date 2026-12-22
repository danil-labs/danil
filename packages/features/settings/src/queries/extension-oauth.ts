/**
 * La cara de cuenta (OAuth personal) de las extensiones: estado por proveedor desde
 * `connectionsStore`, recarga a pedido y la cuenta conectada que se muestra en la tarjeta.
 */
import { createEffect, createMemo, on, onCleanup, type Accessor } from "solid-js";
import { providerStatus, type OAuthProviderStatus } from "../model/connectors";
import { extensionOAuthProvider } from "../model/extensions";
import { connectionsStore, type ConnectionsScope } from "./connections-store";
import type { ExtensionCatalogItem } from "./extensions";

export function createExtensionOAuth(scope: Accessor<ConnectionsScope>) {
  const store = connectionsStore();
  const providersKey = createMemo(() => store.keyOf(scope()));
  const providers = () => store.peek(scope(), "providers").value ?? null;

  let controller: AbortController | null = null;
  let lastKey: string | null | undefined;
  createEffect(
    on([providersKey, store.invalidations], ([key]) => {
      if (key !== lastKey) {
        controller?.abort();
        controller = new AbortController();
        lastKey = key;
      }
      void store.ensure(scope(), ["providers"], controller?.signal);
    }),
  );
  onCleanup(() => controller?.abort());

  async function refresh(): Promise<void> {
    store.invalidate(["providers"]);
    await store.ensure(scope(), ["providers"]);
  }

  const statusOf = (item: ExtensionCatalogItem): OAuthProviderStatus | null => {
    const provider = extensionOAuthProvider(item);
    return provider ? providerStatus(providers(), provider) : null;
  };

  const accountOf = (item: ExtensionCatalogItem): string | null => {
    const s = statusOf(item);
    if (!s || (s.kind !== "connected" && s.kind !== "needs_reconnect")) return null;
    return [s.account, s.email].filter(Boolean).join(" · ") || null;
  };

  return { providers, refresh, statusOf, accountOf };
}
