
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

