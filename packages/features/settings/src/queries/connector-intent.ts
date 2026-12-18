import { createSignal } from "solid-js";
import { isOAuthConnectorId } from "../model/connectors";

/** Proveedor o extensión solicitada desde enlaces del chat (`danil://connect?provider=…`) o menú de herramientas. */
const [connectorIntent, setConnectorIntent] = createSignal<string | null>(null);

export { connectorIntent };

/** Solo proveedores con cara de cuenta (OAuth) o de secreto (`cloudflare`); cualquier otro panel no deja intención colgada. */
export function openConnectorIfValid(id: unknown): void {
  if (typeof id !== "string") return;
  const normalized = id.trim().toLowerCase();
  if (isOAuthConnectorId(normalized) || normalized === "cloudflare") setConnectorIntent(normalized);
}

export function clearConnectorIntent(id?: string) {
  setConnectorIntent((current) => (!id || current === id ? null : current));
}
