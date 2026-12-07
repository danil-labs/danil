import type { Superficie } from "../../../../ui/src/lib/surfaces.ts";
import { isDanilCreditsSurface } from "../../../../ui/src/lib/tasks/danil-services.ts";

/**
 * Reintentos acotados de `list_surfaces` mientras Danil Credits nace `usable: false`: al despertar la máquina aún negocia
 * `machine_person` y los modelos. 12 s y 25 s cubren esa ventana inicial; el tope de 2 por máquina/workspace evita
 * un sondeo continuo (el contador se reinicia al cambiar de ámbito o cuando Credits pasa a `usable`).
 */
const CREDITS_RETRY_MS = [12_000, 25_000];

export function createCreditsRetry(deps: {
  isDisposed: () => boolean;
  canRetry: (revision: number) => boolean;
  retry: () => void;
}) {
  let retries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let visibility: (() => void) | undefined;

  function cancel() {
    clearTimeout(timer);
    timer = undefined;
    if (visibility && typeof document !== "undefined") document.removeEventListener("visibilitychange", visibility);
    visibility = undefined;
  }

  function reset() {
    cancel();
    retries = 0;
  }

  function schedule(rows: Superficie[], revision: number) {
    cancel();
    const credits = rows.filter((x) => isDanilCreditsSurface(x.id));
    if (credits.length === 0 || credits.some((x) => x.usable)) { retries = 0; return; }
    if (deps.isDisposed() || retries >= CREDITS_RETRY_MS.length) return;
    const delay = CREDITS_RETRY_MS[retries];
    const fire = () => {
      timer = undefined;
      if (!deps.canRetry(revision)) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        visibility = () => {
          if (document.visibilityState !== "visible") return;
          cancel();
          fire();
        };
        document.addEventListener("visibilitychange", visibility);
        return;
      }
      retries += 1;
      deps.retry();
    };
    timer = setTimeout(fire, delay);
  }

  return { cancel, reset, schedule };
}
