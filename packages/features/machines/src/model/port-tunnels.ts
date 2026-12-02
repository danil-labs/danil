/**
 * El túnel privado de un puerto de otra máquina (`port_tunnel_v1`), sin Solid ni DOM.
 *
 * Un `localhost:3000` que levantó una tarea en una máquina de la nube no existe en
 * esta computadora: abrirlo tal cual falla. Abrir o copiar un puerto de otra máquina
 * pasa por aquí, que crea el túnel la primera vez y lo reutiliza después. **No hay un
 * paso «iniciar túnel»**: pedir abrir el puerto es la petición.
 *
 * El túnel tiene dos mitades y las dos tienen que contestar:
 * 1. el motor de la máquina aprueba el lease (`port_tunnel_open`): revalida que el
 *    puerto escuche en loopback y sea de la tarea;
 * 2. el borde lo registra en el relay (`POST /v1/machines/{id}/tunnels`) y da, por
 *    cada apertura, un ticket de un solo uso (`…/ticket`).
 *
 * El ticket nunca se guarda ni se copia: sirve una vez. Copiar da `preview_url`
 * (estable, pide sesión de Danil); si el borde no la manda, un ticket nuevo.
 *
 * Tolerante (regla 10): un motor sin `port_tunnel_v1` es `unsupported` y el borde
 * sin la ruta (404/501) es `unavailable`, que se reintenta.
 */
import type { PortTunnel, PortTunnelChanged } from "../../../../engine-client/src/types.ts";
import type { MachinesAnswer } from "../../../../platform-client/src/machines-config.ts";
import type { MachineTunnel } from "../../../../platform-client/src/machines.ts";

export const PORT_TUNNEL_FEATURE = "port_tunnel_v1";

/** Por qué no hay enlace. `unsupported`: el motor no lo sabe hacer; `unavailable`: el borde aún no. */
export type TunnelFailure = "unsupported" | "unavailable" | "not_listening" | "forbidden" | "unknown";

export type TunnelState =
  | { kind: "connecting" }
  | { kind: "active"; tunnelId: string; previewUrl: string | null }
  | { kind: "source_closed" }
  | { kind: "failed"; reason: TunnelFailure };

/** Un puerto de una máquina. `pid` y `session` los revalida el motor; `external`, un puerto que no abrió ninguna tarea. */
export type TunnelTarget = { machine: string; port: number; pid?: number | null; session?: string | null; external?: boolean; path?: string | null; workspace?: string | null; task?: string | null };

export type TunnelDeps = {
  /** Una orden al motor de esa máquina. */
  engine: <T>(machine: string, command: string, args?: Record<string, unknown>) => Promise<T>;
  /** El cliente de máquinas del borde (`platform-client` `machinesClient`). */
  edge: {
    openTunnel(machine: string, tunnel: { tunnel_id: string; port: number; workspace?: string; task?: string }): Promise<MachinesAnswer<MachineTunnel>>;
    closeTunnel(machine: string, tunnelId: string): Promise<MachinesAnswer<true>>;
    tunnelTicket(machine: string, tunnelId: string, opts?: { next?: string }): Promise<MachinesAnswer<{ url: string }>>;
  };
  /** Si el motor anuncia `port_tunnel_v1`: `null` si aún no se sabe (se intenta). */
  supports?: (machine: string) => boolean | null;
  /** `isUnknownCommand` de `engine-client`: el motor no conoce la orden. */
  unknownCommand: (error: unknown) => boolean;
};

const keyOf = (machine: string, port: number) => `${machine}\u0000${port}`;

/** El código de un fallo del motor (`port_tunnel.error.port_not_listening` → `not_listening`). */
export function failureOf(error: unknown, unknownCommand: (e: unknown) => boolean): TunnelFailure {
  if (unknownCommand(error)) return "unsupported";
  const code = (error as { code?: unknown } | null)?.code;
  const c = typeof code === "string" ? code.replace(/^port_tunnel\.error\./, "") : "";
  if (c === "port_not_listening" || c === "pid_mismatch") return "not_listening";
  if (c === "target_forbidden" || c === "external_port_forbidden" || c === "not_task_attributed" || c === "session_mismatch") return "forbidden";
  if (c === "unavailable") return "unavailable";
  return "unknown";
}

class TunnelError extends Error {
  readonly reason: TunnelFailure;
  constructor(reason: TunnelFailure) {
    super(reason);
    this.reason = reason;
  }
}

export const tunnelFailureOf = (error: unknown): TunnelFailure => (error instanceof TunnelError ? error.reason : "unknown");

const edgeFailure = (answer: MachinesAnswer<unknown>) => new TunnelError(answer.kind === "unavailable" ? "unavailable" : "unknown");

export function createPortTunnels(deps: TunnelDeps) {
  const states = new Map<string, TunnelState>();
  const inflight = new Map<string, Promise<{ tunnelId: string; previewUrl: string | null }>>();
  const listeners = new Set<() => void>();
  const set = (key: string, state: TunnelState | null) => {
    if (state) states.set(key, state);
    else states.delete(key);
    for (const l of listeners) l();
  };

  /** El túnel listo de ese puerto: lo crea la primera vez; dos clics a la vez comparten la misma creación. */
  function ensure(target: TunnelTarget): Promise<{ tunnelId: string; previewUrl: string | null }> {
    const key = keyOf(target.machine, target.port);
    const now = states.get(key);
    if (now?.kind === "active") return Promise.resolve({ tunnelId: now.tunnelId, previewUrl: now.previewUrl });
    const running = inflight.get(key);
    if (running) return running;
    const work = (async () => {
      if (deps.supports?.(target.machine) === false) throw new TunnelError("unsupported");
      set(key, { kind: "connecting" });
      let lease: PortTunnel;
      try {
        lease = await deps.engine<PortTunnel>(target.machine, "port_tunnel_open", {
          port: target.port,
          ...(target.pid ? { pid: target.pid } : {}),
          ...(target.session ? { session: target.session } : {}),
          ...(target.external ? { allowExternal: true } : {}),
        });
      } catch (error) {
        throw new TunnelError(failureOf(error, deps.unknownCommand));
      }
      const registered = await deps.edge.openTunnel(target.machine, {
        tunnel_id: lease.tunnel_id,
        port: target.port,
        ...(target.workspace ? { workspace: target.workspace } : {}),
        ...(target.task ? { task: target.task } : {}),
      });
      if (registered.kind !== "ok") {
        // El lease sin relay no lleva a ningún lado: se suelta para no ocupar una de las 8 plazas.
        void deps.engine(target.machine, "port_tunnel_close", { tunnelId: lease.tunnel_id }).catch(() => {});
        throw edgeFailure(registered);
      }
      const ready = { tunnelId: lease.tunnel_id, previewUrl: registered.value.preview_url };
      set(key, { kind: "active", ...ready });
      return ready;
    })();
    inflight.set(key, work);
    work.catch((error) => set(key, { kind: "failed", reason: tunnelFailureOf(error) })).finally(() => inflight.delete(key));
    return work;
  }

  /** La URL para abrir en un navegador: un ticket de un solo uso. */
  async function openUrl(target: TunnelTarget): Promise<string> {
    const { tunnelId } = await ensure(target);
    const ticket = await deps.edge.tunnelTicket(target.machine, tunnelId, target.path ? { next: target.path } : undefined);
    if (ticket.kind === "ok") return ticket.value.url;
    // Fallido y no activo: si el relay ya no conoce el túnel, el siguiente clic lo crea de nuevo.
    const error = edgeFailure(ticket);
    set(keyOf(target.machine, target.port), { kind: "failed", reason: error.reason });
    throw error;
  }

  /** La URL para copiar: la estable si el borde la dio; si no, un ticket. */
  async function copyUrl(target: TunnelTarget): Promise<string> {
    const { previewUrl } = await ensure(target);
    if (previewUrl) {
      if (target.path && target.path !== "/") {
        try {
          return new URL(target.path, previewUrl).href;
        } catch {
          return previewUrl;
        }
      }
      return previewUrl;
    }
    return openUrl(target);
  }

  /** «Detener el enlace»: cierra el túnel en las dos mitades. El servidor sigue corriendo. */
  async function stop(machine: string, port: number) {
    const key = keyOf(machine, port);
    const now = states.get(key);
    if (now?.kind !== "active") return set(key, null);
    await deps.engine(machine, "port_tunnel_close", { tunnelId: now.tunnelId }).catch(() => {});
    await deps.edge.closeTunnel(machine, now.tunnelId).catch(() => null);
    set(key, null);
  }

  /** Lo que dice el motor por `port-tunnel-changed`. Un cierre por puerto cerrado se queda a la vista. */
  function changed(event: PortTunnelChanged) {
    for (const [key, state] of states) {
      if (state.kind !== "active" || state.tunnelId !== event.tunnel_id) continue;
      if (event.state === "closed") set(key, event.reason === "port_closed" ? { kind: "source_closed" } : null);
    }
  }

  /** La lista del motor manda: un túnel activo aquí que el motor ya no tiene se olvida. */
  function reconcile(machine: string, alive: readonly PortTunnel[]) {
    const ids = new Set(alive.map((t) => t.tunnel_id));
    for (const [key, state] of states) {
      if (key.startsWith(`${machine}\u0000`) && state.kind === "active" && !ids.has(state.tunnelId)) set(key, null);
    }
  }

  return {
    state: (machine: string, port: number): TunnelState | null => states.get(keyOf(machine, port)) ?? null,
    ensure,
    openUrl,
    copyUrl,
    stop,
    /** «Quitar» una línea de fallo o de puerto cerrado. */
    forget: (machine: string, port: number) => set(keyOf(machine, port), null),
    changed,
    reconcile,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type PortTunnels = ReturnType<typeof createPortTunnels>;

/** Añade el contexto de sesión vigente (`X-Danil-Session`) a `danil_edge_fetch` cuando existe. */
export function withTunnelEdgeContext(
  rpc: (command: string, args?: Record<string, unknown>) => Promise<unknown>,
  readContext: () => string | null,
): (command: string, args?: Record<string, unknown>) => Promise<unknown> {
  return (command, args) => {
    const context = readContext();
    return rpc(command, context && args?.context === undefined ? { ...(args ?? {}), context } : args);
  };
}
