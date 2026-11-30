import { invoke } from "./client.ts";
import { machineOf } from "../../host/src/machine";

/**
 * La foto de la cuenta, ya leída como `data:` URI. La política de la ventana no
 * pinta un `file://` (`AGENTS.md` § el guarda `csp`).
 *
 * La ruta no cambia al reemplazar el archivo: sin vaciar esto, la foto vieja
 * se quedaría hasta reiniciar.
 */
const urls = new Map<string, Promise<string | null>>();

if (typeof window !== "undefined") {
  window.addEventListener("harness:profiles", () => urls.clear());
}

export function urlDeAvatar(path: string): Promise<string | null> {
  let pendiente = urls.get(path);
  if (!pendiente) {
    pendiente = invoke<{ data_url: string | null }>("preview_file", { path, rel: path }, machineOf(path))
      .then((v) => v.data_url)
      .catch(() => null);
    urls.set(path, pendiente);
  }
  return pendiente;
}
