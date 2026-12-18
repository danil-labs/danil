import { createSignal } from "solid-js";

const INTENT_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/**
 * Plugin o proveedor pedido desde enlaces del chat (`danil://connect?provider=…`), el menú de
 * herramientas o un destino de Configuración. La página de Plugins lo resuelve contra el catálogo
 * (`findExtensionByIntent`) y lo limpia; uno que no es plugin no abre nada.
 */
const [connectorIntent, setConnectorIntent] = createSignal<string | null>(null);

export { connectorIntent };

export function openConnectorIfValid(id: unknown): void {
  if (typeof id !== "string") return;
  const normalized = id.trim().toLowerCase();
  if (INTENT_SLUG_RE.test(normalized)) setConnectorIntent(normalized);
}

export function clearConnectorIntent(id?: string) {
  setConnectorIntent((current) => (!id || current === id ? null : current));
}
