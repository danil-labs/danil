/**
 * El `localhost` de un mensaje en el teléfono: la tarea corre siempre en otra máquina,
 * así que se abre por su túnel privado (`port_tunnel_v1`). La lógica es la de la ventana
 * (`packages/features/machines/src/model/port-tunnels.ts`): el motor aprueba el lease por
 * el relay (`Host.call`) y el borde lo registra y da el ticket (`ControlPlane.tunnels`).
 * Una instancia por máquina, para que dos mensajes del mismo puerto compartan el túnel.
 */
import { COMMAND_UNSUPPORTED } from "@terminus/protocol";
import { createPortTunnels, type PortTunnels } from "../../../../packages/features/machines/src/model/port-tunnels.ts";
import type { ControlPlane } from "./controlPlane.ts";
import { HostError, type Host } from "./hosts.ts";

export type { TunnelFailure, TunnelState } from "../../../../packages/features/machines/src/model/port-tunnels.ts";

const byHost = new Map<string, { host: Host; tunnels: PortTunnels }>();

/** Los túneles de esa máquina, o `null` si el plano de control no los tiene (el bridge de desarrollo). */
export function tunnelsOf(host: Host, workspace: string, plane: ControlPlane | null): PortTunnels | null {
  const edge = plane?.tunnels;
  if (!edge || host.kind !== "computer") return null;
  const key = `${host.id}\u0000${workspace}`;
  const known = byHost.get(key);
  if (known && known.host === host) return known.tunnels;
  const tunnels = createPortTunnels({
    engine: async <T,>(_machine: string, command: string, args?: Record<string, unknown>) =>
      (await host.call<T>(command as Parameters<Host["call"]>[0], workspace, args)).value,
    edge,
    supports: () => (host.available?.("port_tunnels") === "no" ? false : null),
    unknownCommand: (e) => e instanceof HostError && e.code === COMMAND_UNSUPPORTED,
  });
  byHost.set(key, { host, tunnels });
  return tunnels;
}

/**
 * En la web, `window.open` después de un `await` lo bloquea el navegador: la pestaña se
 * abre vacía dentro del toque y se navega cuando llega la URL (o se cierra).
 */
export function prepareTab(open: (url: string) => void): (url: string | null) => void {
  const w = typeof window !== "undefined" && typeof window.open === "function" ? window.open("", "_blank") : null;
  if (w) w.opener = null;
  return (url) => {
    if (!w) {
      if (url) open(url);
      return;
    }
    if (url) w.location.href = url;
    else w.close();
  };
}
