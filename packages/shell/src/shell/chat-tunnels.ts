import type { Accessor } from "solid-js";
import { setRemoteLoopback, type RemoteLoopback } from "../../../ui/src/lib/chat/remoteLoopback";
import {
  listenTunnelChanges,
  portTunnels,
  refreshTunnels,
  remoteMachineOf,
  tunnelState,
  wakeMachine,
} from "../../../features/machines/src/queries/port-tunnels-live";
import { refetchMachines } from "../../../features/machines/src/queries/store";
import { prepareOutside } from "./tunnel-open";

/**
 * Los `localhost` del chat de una tarea que corre en otra máquina van por el túnel
 * privado de esa máquina (`port_tunnel_v1`). Instala en `ui` quién contesta por un
 * puerto (`lib/chat/remoteLoopback.ts`) con la tarea abierta, y escucha
 * `port-tunnel-changed` para que la línea del enlace diga cuándo se cerró.
 *
 * «Abrir aquí» manda la URL del túnel por el mismo camino que cualquier enlace
 * (`harness:abrir-sitio`); «Abrir en mi navegador» prepara la pestaña dentro del clic
 * (`tunnel-open.ts`). Devuelve cómo desinstalarlo.
 */
export function mountChatTunnels(sessionId: Accessor<string | null>): () => void {
  // La lista del motor se lee una vez por máquina: corrige un enlace que se cerró mientras no se miraba.
  const reconciled = new Set<string>();
  setRemoteLoopback((port): RemoteLoopback | null => {
    const session = sessionId();
    const machine = remoteMachineOf(session);
    if (!machine || !session) return null;
    if (!reconciled.has(machine.id)) {
      reconciled.add(machine.id);
      void refreshTunnels(machine.id);
    }
    const target = { machine: machine.id, port, session };
    return {
      port,
      machine: machine.name,
      status: machine.status,
      state: () => tunnelState(machine.id, port),
      open(where) {
        if (where === "outside") {
          const salir = prepareOutside();
          portTunnels.openUrl(target).then(salir, () => salir(null));
          return;
        }
        void portTunnels.openUrl(target).then(
          (url) => window.dispatchEvent(new CustomEvent("harness:abrir-sitio", { detail: url })),
          () => {},
        );
      },
      copyUrl: () => portTunnels.copyUrl(target),
      stop: () => portTunnels.stop(machine.id, port),
      retry() {
        if (machine.status !== "awake") void refetchMachines();
        else void portTunnels.ensure(target).catch(() => {});
      },
      async wake() {
        await wakeMachine(machine.id).catch(() => false);
        await refetchMachines();
      },
    };
  });
  const off = listenTunnelChanges();
  return () => {
    setRemoteLoopback(null);
    off();
  };
}
