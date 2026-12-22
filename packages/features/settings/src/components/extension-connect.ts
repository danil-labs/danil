/**
 * La conexión de cuenta de un plugin en Configuración › Plugins: qué diálogo abre «Conectar»
 * (OAuth del manifiesto o token sellado) y cómo se resuelve un pedido `connect:<slug>`.
 */
import { createEffect, createSignal, type Accessor } from "solid-js";
import { TOOL_LABELS, toolMarkId } from "../../../../ui/src/toolMarkNames";
import { extensionConnectMode, extensionOAuthProvider, findExtensionByIntent } from "../model/extensions";
import { clearConnectorIntent, connectorIntent } from "../queries/connector-intent";
import type { createExtensionOAuth } from "../queries/extension-oauth";
import type { ExtensionCatalogItem } from "../queries/extensions";

export type OAuthTarget = { provider: string; name: string; summary: string };

export function createExtensionConnect(deps: {
  items: Accessor<ExtensionCatalogItem[]>;
  loading: Accessor<boolean>;
  isAdmin: Accessor<boolean>;
  isPlanLocked: (item: ExtensionCatalogItem) => boolean;
  oauth: ReturnType<typeof createExtensionOAuth>;
  name: (item: ExtensionCatalogItem) => string;
  summary: (item: ExtensionCatalogItem) => string;
}) {
  const [oauthTarget, setOauthTarget] = createSignal<OAuthTarget | null>(null);
  const [secretTarget, setSecretTarget] = createSignal<ExtensionCatalogItem | null>(null);

  const modeOf = (item: ExtensionCatalogItem) => extensionConnectMode(item, deps.oauth.statusOf(item));

  /** «Conectar»: OAuth si el manifiesto lo declara y se ofrece; si no, el token sellado (solo admin). */
  const openConnect = (item: ExtensionCatalogItem) => {
    const provider = extensionOAuthProvider(item);
    const mode = modeOf(item);
    if (mode === "oauth" && provider) {
      setOauthTarget({ provider, name: deps.name(item), summary: deps.summary(item) });
      void deps.oauth.refresh();
    } else if (mode === "secret" && deps.isAdmin()) {
      setSecretTarget(item);
    }
  };

  createEffect(() => {
    const requested = connectorIntent();
    if (!requested || deps.loading()) return;
    const answer = deps.oauth.providers();
    const matched = findExtensionByIntent(deps.items(), requested);
    // Sin la respuesta de `credentials` todavía no se sabe si OAuth se ofrece: se espera (el efecto la lee).
    if (!answer && (!matched || extensionOAuthProvider(matched))) return;
    if (matched) {
      if (matched.installed || !deps.isPlanLocked(matched)) openConnect(matched);
    } else if (
      answer?.kind === "ok" &&
      answer.value.some((p) => p.provider === requested && p.kind === "oauth" && p.enabled)
    ) {
      // Una cuenta OAuth que `credentials` ofrece sin plugin en el catálogo (p. ej. desde el menú de
      // herramientas): el nombre sale del catálogo de marcas.
      const mark = toolMarkId(requested);
      setOauthTarget({ provider: requested, name: (mark && TOOL_LABELS[mark]) || requested, summary: "" });
    }
    clearConnectorIntent(requested);
  });

  return { oauthTarget, setOauthTarget, secretTarget, setSecretTarget, modeOf, openConnect };
}
