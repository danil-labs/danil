import { createEffect, createMemo, on, onCleanup, type Accessor } from "solid-js";
import { activeWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { hydratePlatformFreeRouter, onFreeRouterHostReady } from "../../../features/settings/src/queries/free-router-session.ts";

/**
 * Hidrata el pase temporal del Router IA gratis de plataforma cuando cambia el workspace, la máquina activa
 * o el contexto, cuando el anfitrión termina de instalarse y al volver del reposo.
 */
export function createPlatformFreeRouterHydration(deps: {
  workspaceActivo: Accessor<string | null>;
  machines: Accessor<readonly { id: string; active?: boolean }[]>;
}) {
  const activeMachineId = () => deps.machines().find((m) => m.active)?.id ?? null;

  const hydrate = (targetMachine?: string) => {
    const ws = deps.workspaceActivo();
    if (!ws) return Promise.resolve(false);
    const destination = targetMachine ? { workspace_id: ws, destination_machine: targetMachine } : undefined;
    return hydratePlatformFreeRouter(destination).then((status) => status === "accepted");
  };

  const hydrateScope = createMemo(
    () => [deps.workspaceActivo(), activeMachineId(), activeWorkspaceContext()] as const,
    undefined,
    { equals: (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] },
  );

  createEffect(
    on(
      hydrateScope,
      ([ws]) => {
        if (ws) void hydrate();
      },
    ),
  );

  const stopHost = onFreeRouterHostReady(() => {
    if (deps.workspaceActivo()) void hydrate();
  });

  const onVisible = () => {
    if (document.visibilityState === "visible" && deps.workspaceActivo()) void hydrate();
  };
  document.addEventListener("visibilitychange", onVisible);

  onCleanup(() => {
    stopHost();
    document.removeEventListener("visibilitychange", onVisible);
  });

  return { ensureFreeRouterGrant: hydrate };
}
