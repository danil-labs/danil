/**
 * Los túneles de puertos de la ventana: una sola instancia de `model/port-tunnels.ts`
 * con el motor (`callEngine` a la máquina de la cabecera), el borde (`danil_edge_fetch`
 * en Desk, la cookie en la web) y una señal para que Solid repinte.
 *
 * Aquí también vive **qué máquina es «otra»**: la de una tarea que no es esta
 * computadora. Un `localhost` de una tarea local se abre como siempre; solo el de
 * otra máquina va por su túnel.
 */
import { createRoot, createSignal } from "solid-js";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { isUnknownCommand } from "../../../../engine-client/src/support.ts";
import type { PortTunnel, PortTunnelChanged } from "../../../../engine-client/src/types.ts";
import { currentEdgeSession } from "../../../../platform-client/src/client.ts";
import { machinesClient, wokeOf } from "../../../../platform-client/src/machines.ts";
import { capabilities } from "../../../../host/src/platform";
import { machineOf } from "../../../../host/src/machine";
import { listen } from "../../../../host/src/serviceEvents.ts";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../../session/src/workspace-context.ts";
import { createPortTunnels, PORT_TUNNEL_FEATURE, type TunnelState, type TunnelTarget, withTunnelEdgeContext } from "../model/port-tunnels.ts";
import { EDGE_ENDPOINT, edgeFetch } from "./cloud-machines.ts";
import { machineName, machines } from "./store.ts";

export { PORT_TUNNEL_FEATURE, type TunnelState, type TunnelTarget };
export type { TunnelFailure } from "../model/port-tunnels.ts";

/** Un borde sin la ruta no deja la fila «conectando» medio minuto: ocho segundos y se dice. */
const EDGE_PATIENCE_MS = 8_000;
let edgeClient: ReturnType<typeof machinesClient> | null = null;
const edgeRpc = withTunnelEdgeContext(
  callEngine,
  () => activeWorkspaceContext() ?? displayWorkspaceContext() ?? currentEdgeSession(),
);
const edge = () => (edgeClient ??= machinesClient({ endpoint: EDGE_ENDPOINT, fetch: edgeFetch(edgeRpc, undefined, { retryBudgetMs: EDGE_PATIENCE_MS }) }));

const onMachine = (machine: string) => ({ headers: { "x-terminus-machine": machine } });

/** `true`/`false` si la fila de la máquina dice qué anuncia su motor; `null` si aún no se sabe. */
function supports(machine: string): boolean | null {
  const features = machines().find((m) => m.id === machine)?.features;
  return features ? features.includes(PORT_TUNNEL_FEATURE) : null;
}

export const portTunnels = createPortTunnels({
  engine: (machine, command, args) => callEngine(command, args, onMachine(machine)),
  edge: {
    openTunnel: (machine, tunnel) => edge().openTunnel(machine, tunnel),
    closeTunnel: (machine, id) => edge().closeTunnel(machine, id),
    tunnelTicket: (machine, id, opts) => edge().tunnelTicket(machine, id, opts),
  },
  supports,
  unknownCommand: isUnknownCommand,
});

const [version, setVersion] = createRoot(() => createSignal(0));
portTunnels.subscribe(() => setVersion((v) => v + 1));

/** El estado del enlace de ese puerto, reactivo. */
export function tunnelState(machine: string, port: number): TunnelState | null {
  version();
  return portTunnels.state(machine, port);
}

/** Relee los túneles vivos de esa máquina; un motor anterior no tiene la lista y no pasa nada. */
export async function refreshTunnels(machine: string) {
  if (supports(machine) === false) return;
  try {
    portTunnels.reconcile(machine, await callEngine<PortTunnel[]>("port_tunnel_list", undefined, onMachine(machine)));
  } catch {
    // Sin la lista se queda lo que se sabe: el siguiente abrir lo corrige.
  }
}

/** Escucha `port-tunnel-changed` mientras viva quien llama; devuelve cómo dejar de escuchar. */
export function listenTunnelChanges(): () => void {
  const off = listen<PortTunnelChanged>("port-tunnel-changed", (e) => portTunnels.changed(e.payload));
  return () => void off.then((f) => f()).catch(() => {});
}

export type MachineStatus = "awake" | "asleep" | "offline";
export type RemoteMachine = { id: string; name: string; status: MachineStatus };

function statusOf(id: string): MachineStatus {
  const row = machines().find((m) => m.id === id);
  if (!row) return "awake";
  if (row.power === "off" || row.connection === "stopped") return "asleep";
  if (row.connection === "offline" || row.on === false) return "offline";
  return "awake";
}

/** Si `id` es esta computadora: lo suyo se abre como siempre. */
function isHere(id: string): boolean {
  if (!capabilities().nativeWindow) return false;
  if (id === "local") return true;
  const row = machines().find((m) => m.id === id);
  if (row) return row.local;
  const here = capabilities().windowMachine?.();
  return !!here?.local && here.id === id;
}

const remote = (id: string | null | undefined): RemoteMachine | null =>
  id && !isHere(id) ? { id, name: machineName(id, false), status: statusOf(id) } : null;

/** La máquina de una tarea si no es esta computadora; `null` si es esta (o no se sabe). */
export function remoteMachineOf(session: string | null | undefined): RemoteMachine | null {
  return remote(machineOf(session)?.headers["x-terminus-machine"]);
}

/** En la web, la máquina de la ventana: lo que no es de una tarea (los puertos externos) vive ahí. */
export function windowRemoteMachine(): RemoteMachine | null {
  return capabilities().nativeWindow ? null : remote(capabilities().windowMachine?.()?.id);
}

/** Enciende una máquina dormida desde «Despertar». */
export async function wakeMachine(id: string): Promise<boolean> {
  return wokeOf(await edge().wake(id)) === true;
}

