import { createEffect, createMemo, on, onCleanup, type Accessor } from "solid-js";
import { activeWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { hydratePlatformFreeRouter, onFreeRouterHostReady } from "../../../features/settings/src/queries/free-router-session.ts";

/**
 * Hidrata el pase temporal del Router IA gratis de plataforma cuando cambia el workspace, la máquina activa
 * o el contexto, cuando esa máquina enciende (su motor nuevo no tiene pase), cuando el anfitrión termina de instalarse y
 * al volver del reposo. Con la máquina apagada no pide nada: ninguna de estas órdenes la enciende.
 */
export function createPlatformFreeRouterHydration(deps: {
  workspaceActivo: Accessor<string | null>;
  machines: Accessor<readonly { id: string; active?: boolean; on?: boolean }[]>;
}) {
  const activeMachine = () => deps.machines().find((m) => m.active) ?? null;
  const asleep = () => activeMachine()?.on === false;

  const hydrate = (targetMachine?: string) => {
    const ws = deps.workspaceActivo();
    // En un arranque en frío el workspace aún no llegó a la ventana: sin destino, lo dice el router.
    if (!ws && targetMachine) return Promise.resolve(false);
    const destination = ws && targetMachine ? { workspace_id: ws, destination_machine: targetMachine } : undefined;
    return hydratePlatformFreeRouter(destination).then((status) => status === "accepted");
  };

  const hydrateScope = createMemo(
    () => [deps.workspaceActivo(), activeMachine()?.id ?? null, activeWorkspaceContext(), asleep()] as const,
    undefined,
    { equals: (a, b) => a.every((value, i) => value === b[i]) },
  );

  createEffect(
    on(
      hydrateScope,
      ([ws, , , off]) => {
        if (ws && !off) void hydrate();
      },
    ),
  );

  const stopHost = onFreeRouterHostReady(() => {
    if (deps.workspaceActivo() && !asleep()) void hydrate();
  });

  const onVisible = () => {
    if (document.visibilityState === "visible" && deps.workspaceActivo() && !asleep()) void hydrate();
  };
  document.addEventListener("visibilitychange", onVisible);

  onCleanup(() => {
    stopHost();
    document.removeEventListener("visibilitychange", onVisible);
  });

  return { ensureFreeRouterGrant: hydrate };
}
