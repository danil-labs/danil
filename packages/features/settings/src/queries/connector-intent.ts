import { createSignal } from "solid-js";

const INTENT_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Proveedor o extensión solicitada desde enlaces del chat (`danil://connect?provider=…`) o menú de herramientas. */
const [connectorIntent, setConnectorIntent] = createSignal<string | null>(null);

export { connectorIntent };

export function requestConnectorOpen(id: string) {
  const normalized = id.trim().toLowerCase();
  if (INTENT_SLUG_RE.test(normalized)) setConnectorIntent(normalized);
}

export function openConnectorIfValid(id: unknown): void {
  if (typeof id !== "string") return;
  const normalized = id.trim().toLowerCase();
  if (normalized === "github" || normalized === "cloudflare" || normalized === "linear" || normalized === "jira" || normalized === "confluence" || normalized === "notion") {
    setConnectorIntent(normalized);
  }
}

export function clearConnectorIntent(id?: string) {
  setConnectorIntent((current) => (!id || current === id ? null : current));
}
