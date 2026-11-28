import { createSignal } from "solid-js";

/**
 * Estado de carga al cambiar de workspace sin caché.
 * Solo la generación activa puede apagar la señal, evitando que una transición
 * obsoleta quite el skeleton de un cambio más reciente.
 */
export function createWorkspaceLoading(currentGeneration: () => number) {
  const [loadingWorkspace, setLoadingWorkspace] = createSignal(false);

  function begin(fromCache: boolean, active: string | null) {
    setLoadingWorkspace(!fromCache && active !== null);
  }

  function finish(generation: number) {
    if (generation === currentGeneration()) setLoadingWorkspace(false);
  }

  return { loadingWorkspace, begin, finish };
}
