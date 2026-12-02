import { capabilities } from "../../../host/src/platform";
import { callShellEngine } from "../../../session/src/shell-queries.ts";

/**
 * Prepara, **dentro del clic**, la salida al navegador de una URL que llega después.
 *
 * La URL de un túnel sale de dos llamadas (el lease y el ticket). En la web, un
 * `window.open` que llega después de un `await` ya no cuenta como gesto de la persona
 * y el navegador lo bloquea sin avisar. Por eso la pestaña se abre vacía en el clic y
 * se navega cuando llega la URL; si no llega, se cierra. `opener` se corta antes de
 * navegar: la página de la tarea no tiene por qué alcanzar esta ventana.
 *
 * En la ventana nativa no hay bloqueo: sale por `site_open_external`, la puerta estrecha
 * de siempre (`sites::abrible_fuera`).
 */
export function prepareOutside(): (url: string | null) => void {
  if (capabilities().nativeWindow) {
    return (url) => {
      if (url) void callShellEngine("site_open_external", { url }).catch(() => {});
    };
  }
  const pending = window.open("", "_blank");
  if (pending) pending.opener = null;
  return (url) => {
    if (!pending) {
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    if (url) pending.location.href = url;
    else pending.close();
  };
}
