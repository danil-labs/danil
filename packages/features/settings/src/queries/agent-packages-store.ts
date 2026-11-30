import { createEffect, createMemo, createSignal, on, onCleanup, untrack } from "solid-js";
import { acquireAgentPackages, type AgentPackagesSnapshot } from "./agent-packages-controller.ts";
import type { PackagesScope } from "./agent-packages.ts";

const EMPTY: AgentPackagesSnapshot = { view: null, role: null, installing: false, notice: null, noticeCode: null, descriptions: {} };
const keyOf = (scope: PackagesScope | null) => (scope ? `${scope.context}\u0000${scope.workspace}` : null);
const deps = { onInstalled: () => window.dispatchEvent(new Event("harness:encargados")) };

/**
 * Los paquetes y agentes del repo `.agents/` del workspace en la ventana. El estado es uno por
 * (contexto, workspace) y lo comparten el riel y Configuración (`acquireAgentPackages`): una sola
 * lectura. Tras instalar avisa a la lista de agentes de la máquina (`harness:encargados`) y relee
 * cuando otra pantalla cambia el workspace. El rol es el del `scope` de cada superficie.
 */
export function createAgentPackages(scope: () => PackagesScope | null) {
  const [snapshot, setSnapshot] = createSignal<AgentPackagesSnapshot>(EMPTY);
  let held: { controller: ReturnType<typeof acquireAgentPackages>["controller"]; release: () => void; unsubscribe: () => void } | null = null;
  const drop = () => {
    held?.unsubscribe();
    held?.release();
    held = null;
  };
  createEffect(on(() => keyOf(scope()), () => {
    const next = untrack(scope);
    // Se toma el nuevo antes de soltar el anterior: otra superficie del mismo workspace no lo pierde.
    const acquired = next ? acquireAgentPackages(next, deps) : null;
    drop();
    if (!acquired) {
      setSnapshot(EMPTY);
      return;
    }
    const { controller } = acquired;
    held = { controller, release: acquired.release, unsubscribe: controller.subscribe(() => setSnapshot(controller.get())) };
    setSnapshot(controller.get());
  }));
  const reload = () => held?.controller.reload();
  // Por identidad: un aviso o las descripciones no hacen recalcular a quien solo lee la vista.
  const view = createMemo(() => snapshot().view);
  window.addEventListener("harness:workspace", reload);
  onCleanup(() => {
    drop();
    window.removeEventListener("harness:workspace", reload);
  });
  return {
    view,
    role: () => scope()?.role,
    installing: () => snapshot().installing,
    notice: () => snapshot().notice,
    descriptions: () => snapshot().descriptions,
    install: () => held?.controller.install(),
    describe: () => void held?.controller.describe(),
    reload,
  };
}

export type AgentPackagesState = ReturnType<typeof createAgentPackages>;
