import { createSignal } from "solid-js";
import { type ConnectorId, isActiveConnectorId } from "../model/connectors";

/** Conector solicitado desde enlaces del chat (`danil://connect?provider=…`) o atajos externos. */
const [connectorIntent, setConnectorIntent] = createSignal<ConnectorId | null>(null);

export { connectorIntent };

export function requestConnectorOpen(id: ConnectorId) {
  setConnectorIntent(id);
}

export function openConnectorIfValid(id: unknown): void {
  if (isActiveConnectorId(id)) requestConnectorOpen(id);
}

export function clearConnectorIntent(id?: ConnectorId) {
  setConnectorIntent((current) => (!id || current === id ? null : current));
}
