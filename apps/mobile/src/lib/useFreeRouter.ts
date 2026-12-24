import { useEffect, useRef, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useAccount } from "./account";
import { readComposerCatalog } from "./composer-cache";
import { type WorkspaceEntry, freeCatalogChanged, freePolicyOf } from "./engine";
import { awaitsPass, hasRouter, installFreeRouter, isPreparing, passGranted, passLost, requestPass, watchRouter } from "./free-router-pass";
import type { Host } from "./hosts";
import { useMachines } from "./machines";

/**
 * El pase del Router IA gratis del workspace abierto: se pide al abrirlo, cuando una de sus máquinas enciende (su motor
 * nuevo no lo tiene) y al volver a la app. Con la máquina apagada no pide nada.
 */
export function useFreeRouter(current: WorkspaceEntry | null) {
  const { session, plane } = useAccount();
  const { hosts, registry, tick } = useMachines();
  const now = useRef({ hosts, registry });
  now.current = { hosts, registry };
  const person = session?.user.id ?? null;
  const edge = plane.freeRouter;

  useEffect(() => {
    if (!person || !edge) return;
    installFreeRouter({ edge, person, hosts: () => now.current.hosts, registry: () => now.current.registry, policy: (host, workspace) => freePolicyOf(host, workspace, true) });
    return () => installFreeRouter(null);
  }, [person, edge]);

  void tick;
  const awake = hosts.flatMap((host) => {
    const workspace = current?.members.get(host.id);
    return workspace && host.power() === "on" ? [`${host.id}\n${workspace}`] : [];
  }).join("\n\n");
  const listed = registry !== null;
  useEffect(() => {
    if (!person || !edge || !listed || !awake) return;
    const ask = () => {
      for (const target of awake.split("\n\n")) {
        const [id, workspace] = target.split("\n");
        const host = now.current.hosts.find((h) => h.id === id);
        if (host) void requestPass(host, workspace).then((status) => { if (status === "accepted") freeCatalogChanged(id, workspace); });
      }
    };
    ask();
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") ask(); });
    return () => {
      sub.remove();
      for (const target of awake.split("\n\n")) {
        const [id, workspace] = target.split("\n");
        if (now.current.hosts.find((h) => h.id === id)?.power() !== "on") passLost(id, workspace);
      }
    };
  }, [person, edge, listed, awake]);
}

/** Si un envío de esa tarea, o de una nueva en esa máquina, espera el pase. */
export const useRouterPreparing = (host: string | undefined, session: string | null = null) => useSyncExternalStore(watchRouter, () => isPreparing(host, session), () => false);
/**
 * Si ahí no se le dice que falte un proveedor: la persona tiene el Router, o aún se está preguntando. Con el pase ya puesto
 * decide lo último que ofreció el motor: si nada sirve, sí falta.
 */
export function useHasRouter(host: Host | null | undefined, workspace: string | null): boolean {
  const has = useSyncExternalStore(watchRouter, () => hasRouter(host?.id, workspace), () => false);
  const granted = useSyncExternalStore(watchRouter, () => passGranted(host?.id, workspace), () => false);
  if (!has || !granted || !host || !workspace) return has;
  return readComposerCatalog(host.id, workspace, host.context)?.surfaces?.some((surface) => surface.usable) ?? true;
}
/** Si en esa máquina solo falta el pase del Router. */
export const useAwaitsPass = (host: string | undefined, workspace: string | null) => useSyncExternalStore(watchRouter, () => awaitsPass(host, workspace), () => false);
