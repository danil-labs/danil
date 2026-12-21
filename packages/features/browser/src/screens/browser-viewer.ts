/**
 * La vista en vivo solo pide fotogramas mientras la persona la ve: al ocultarse la pestaña o al salir
 * de la pantalla se apaga (`browser_viewer` con `active: false`) y al volver visible se prende. Un
 * motor sin `browser_viewer` (anterior a danil-engine#776) contesta que no lo conoce: se ignora,
 * porque ese motor ya corta solo el screencast.
 */
import { onCleanup } from "solid-js";
import { browserViewer, type BrowserSessionInfo } from "../../../../engine-client/src/index.ts";

export function createBrowserViewer(session: () => BrowserSessionInfo | null): void {
  const set = (active: boolean) => {
    const cur = session();
    if (!cur) return;
    void browserViewer({ sessionId: cur.session_id, active }).catch(() => {});
  };
  const onVisibility = () => set(document.visibilityState === "visible");
  document.addEventListener("visibilitychange", onVisibility);
  onCleanup(() => {
    document.removeEventListener("visibilitychange", onVisibility);
    set(false);
  });
}
