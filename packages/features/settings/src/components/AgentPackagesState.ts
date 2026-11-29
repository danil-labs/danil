import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { installAgentPackage, loadAgentPackages, type InstallOutcome, type PackagesScope, type PackagesView } from "../queries/agent-packages";
import { workspaceRole } from "../queries/workspace-role";

const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;

/** Lo que la tarjeta dice después de pedir la instalación. */
export type InstallNotice = Exclude<InstallOutcome["kind"], "installed" | "error"> | "error" | null;

/**
 * Los paquetes del workspace por el borde. Un 404 o 501 de una ruta que aún no existe se
 * reintenta solo con espera creciente (regla 10); cambiar de workspace descarta lo anterior.
 */
export function createAgentPackages(scope: () => PackagesScope | null) {
  const [view, setView] = createSignal<PackagesView | null>(null);
  const [installing, setInstalling] = createSignal(false);
  const [notice, setNotice] = createSignal<InstallNotice>(null);
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delay = FIRST_RETRY_MS;
  const clear = () => { if (timer !== undefined) { clearTimeout(timer); timer = undefined; } };
  const later = (run: () => void) => {
    clear();
    timer = setTimeout(run, delay);
    delay = Math.min(delay * 2, MAX_RETRY_MS);
  };

  async function load(current = generation) {
    const selected = scope();
    if (!selected) { setView(null); return; }
    const next = await loadAgentPackages(selected, () => workspaceRole(selected)).catch((): PackagesView => ({ kind: "not_yet" }));
    if (current !== generation) return;
    setView(next);
    if (next.kind === "not_yet") later(() => void load(current));
    else delay = FIRST_RETRY_MS;
  }

  async function attempt(current: number) {
    const selected = scope();
    if (!selected) return;
    clear();
    setInstalling(true);
    const outcome = await installAgentPackage(selected).catch((): InstallOutcome => ({ kind: "not_yet" }));
    if (current !== generation) return;
    if (outcome.kind === "not_yet") {
      // La siembra es idempotente: repetirla no duplica nada.
      setNotice("not_yet");
      later(() => void attempt(current));
      return;
    }
    setInstalling(false);
    delay = FIRST_RETRY_MS;
    if (outcome.kind === "installed") {
      window.dispatchEvent(new Event("harness:encargados"));
      await load(current);
      return;
    }
    setNotice(outcome.kind === "error" ? "error" : outcome.kind);
  }

  createEffect(on(
    () => { const s = scope(); return s ? `${s.context}\u0000${s.workspace}` : null; },
    () => {
      generation++;
      clear();
      delay = FIRST_RETRY_MS;
      setInstalling(false);
      setNotice(null);
      setView(null);
      void load(generation);
    },
  ));
  const reload = () => { if (!installing()) void load(generation); };
  window.addEventListener("harness:workspace", reload);
  onCleanup(() => {
    generation++;
    clear();
    window.removeEventListener("harness:workspace", reload);
  });

  const install = () => {
    if (installing() || !scope()) return;
    setNotice(null);
    void attempt(generation);
  };
  return { view, installing, notice, install, reload };
}

export type AgentPackagesState = ReturnType<typeof createAgentPackages>;
