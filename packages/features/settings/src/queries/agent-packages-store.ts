import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { agentPackagesController, type AgentPackagesSnapshot } from "./agent-packages-controller.ts";
import type { PackagesScope } from "./agent-packages.ts";

/**
 * Los paquetes de agentes del workspace en la ventana: el controlador sin framework hecho señal.
 * Cambiar de contexto o de workspace descarta lo anterior. Tras instalar avisa a la lista de
 * agentes de la máquina (`harness:encargados`) y relee cuando otra pantalla cambia el workspace.
 */
export function createAgentPackages(scope: () => PackagesScope | null) {
  const controller = agentPackagesController({ onInstalled: () => window.dispatchEvent(new Event("harness:encargados")) });
  const [snapshot, setSnapshot] = createSignal<AgentPackagesSnapshot>(controller.get());
  const unsubscribe = controller.subscribe(() => setSnapshot(controller.get()));
  createEffect(on(scope, (next) => controller.setScope(next)));
  const reload = () => controller.reload();
  window.addEventListener("harness:workspace", reload);
  onCleanup(() => {
    unsubscribe();
    controller.dispose();
    window.removeEventListener("harness:workspace", reload);
  });
  return {
    view: () => snapshot().view,
    role: () => snapshot().role,
    installing: () => snapshot().installing,
    notice: () => snapshot().notice,
    descriptions: () => snapshot().descriptions,
    install: () => controller.install(),
    describe: () => void controller.describe(),
    reload,
  };
}

export type AgentPackagesState = ReturnType<typeof createAgentPackages>;
