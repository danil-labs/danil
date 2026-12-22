/**
 * Las conexiones de cuenta de los plugins en Configuración › Plugins: estado por plugin desde
 * `GET /v1/extensions/{id}/connections`, conectar (`POST`) y desconectar (`DELETE`) sobre
 * `/v1/extensions/{id}/connections/{connection_id}`,
 * y la cuenta designada para la cara Canal. Nada aquí depende del proveedor.
 */
import { createSignal, type Accessor } from "solid-js";
import {
  disconnectExtensionConnection,
  ExtensionsApiError,
  listExtensionConnections,
  setExtensionAgentConnection,
  startExtensionConnection,
  type ExtensionConnection,
  type ExtensionsCallOptions,
} from "../../../../platform-client/src/extensions.ts";
import { isNotAvailableStatus } from "../../../../platform-client/src/index.ts";
import { currentReturnTo, rememberPendingOAuthContext } from "./provider-connections";

/** Lo que se sabe de las conexiones de un plugin. */
export type ExtensionConnectionsState =
  | { kind: "loading" }
  | { kind: "unavailable"; code: string }
  | { kind: "failed"; code: string | null }
  | { kind: "ok"; items: ExtensionConnection[] };

const codeOf = (error: unknown): string | null => (error instanceof ExtensionsApiError ? error.code : null);

function stateOfError(error: unknown): ExtensionConnectionsState {
  if (error instanceof ExtensionsApiError) {
    // Un borde o un Hub que todavía no sirve la ruta: se dice, no se rompe la pantalla.
    // Un 404 con código propio (`extension_not_found`) es un fallo real, no una ruta que falta.
    const routeMissing = isNotAvailableStatus(error.status) && (!error.code || error.code === "not_found" || error.code === "route_not_found");
    if (error.status === 0 || routeMissing || error.code === "route_unavailable") {
      return { kind: "unavailable", code: error.code ?? `http_${error.status}` };
    }
    return { kind: "failed", code: error.code };
  }
  return { kind: "failed", code: null };
}

export function createExtensionConnections(callOptions: Accessor<ExtensionsCallOptions>) {
  const [states, setStates] = createSignal<Record<string, ExtensionConnectionsState>>({});
  const inflight = new Map<string, Promise<void>>();
  let generation = 0;

  /** Olvida todo (cambio de organización o workspace). */
  function reset(): void {
    generation++;
    inflight.clear();
    setStates({});
  }

  function load(extensionId: string, force = false): Promise<void> {
    const running = inflight.get(extensionId);
    if (running && !force) return running;
    if (!force && states()[extensionId]?.kind === "ok") return Promise.resolve();
    const gen = generation;
    if (!states()[extensionId]) setStates((prev) => ({ ...prev, [extensionId]: { kind: "loading" } }));
    const task = listExtensionConnections(extensionId, callOptions())
      .then((items): ExtensionConnectionsState => ({ kind: "ok", items }))
      .catch(stateOfError)
      .then((next) => {
        if (gen !== generation) return;
        setStates((prev) => ({ ...prev, [extensionId]: next }));
      })
      .finally(() => {
        if (inflight.get(extensionId) === task) inflight.delete(extensionId);
      });
    inflight.set(extensionId, task);
    return task;
  }

  const stateOf = (extensionId: string): ExtensionConnectionsState => states()[extensionId] ?? { kind: "loading" };
  const itemsOf = (extensionId: string): ExtensionConnection[] | null => {
    const s = stateOf(extensionId);
    return s.kind === "ok" ? s.items : null;
  };

  /** Inicia la conexión (`POST …/connections/{id}`) y devuelve la página del proveedor, o el código del fallo. */
  async function start(
    extensionId: string,
    connection: ExtensionConnection,
  ): Promise<{ ok: true; url: string } | { ok: false; code: string | null }> {
    if (!connection.can_connect) return { ok: false, code: "not_offered" };
    rememberPendingOAuthContext();
    try {
      const { authorize_url } = await startExtensionConnection(extensionId, connection.id, currentReturnTo(), callOptions());
      return { ok: true, url: authorize_url };
    } catch (error) {
      // `409 connection_not_offered`: el estado que se pintaba ya no vale; se relee.
      if (codeOf(error) === "connection_not_offered") void load(extensionId, true);
      return { ok: false, code: codeOf(error) };
    }
  }

  async function disconnect(extensionId: string, connection: ExtensionConnection): Promise<{ ok: boolean; code: string | null }> {
    if (!connection.can_disconnect) return { ok: false, code: "not_offered" };
    try {
      await disconnectExtensionConnection(extensionId, connection.id, callOptions());
      await load(extensionId, true);
      return { ok: true, code: null };
    } catch (error) {
      return { ok: false, code: codeOf(error) };
    }
  }

  /** «Usar mi cuenta para los canales» (`designate`) o dejar de usarla. */
  function designate(extensionId: string, on: boolean) {
    return setExtensionAgentConnection(extensionId, on, callOptions());
  }

  return { reset, load, stateOf, itemsOf, start, disconnect, designate };
}
