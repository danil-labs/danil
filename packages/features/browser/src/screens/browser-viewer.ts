/**
 * La vista en vivo solo pide fotogramas mientras la persona la ve. Al ocultarse la pestaña o al salir
 * de la pantalla se apaga (`browser_viewer` con `active: false`). Mientras está visible se avisa cada
 * minuto (`active: true`): el motor (danil-engine#776) corta el screencast tras 120 s sin señal, y
 * quien mira sin tocar (un video, una página que se actualiza sola) no debe ver la imagen congelada.
 * Un motor sin `browser_viewer` contesta que no lo conoce: se ignora, porque ese motor ya corta solo.
 */
import { onCleanup } from "solid-js";
import { browserViewer, type BrowserSessionInfo } from "../../../../engine-client/src/index.ts";

/** Cada cuánto se repite `active: true` con la vista visible (la mitad del corte del motor). */
export const VIEWER_HEARTBEAT_MS = 60_000;

type ViewerDeps = {
  doc: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
  send: (args: { sessionId: string; active: boolean }) => Promise<unknown>;
  every: (fn: () => void, ms: number) => unknown;
  stop: (handle: unknown) => void;
};

export const viewerDefaults = (): ViewerDeps => ({
  doc: document,
  send: (args) => browserViewer(args),
  every: (fn, ms) => setInterval(fn, ms),
  stop: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
});

export function createBrowserViewer(session: () => BrowserSessionInfo | null, deps: ViewerDeps = viewerDefaults()): void {
  let heartbeat: unknown = null;
  const set = (active: boolean) => {
    const cur = session();
    if (!cur) return;
    void deps.send({ sessionId: cur.session_id, active }).catch(() => {});
  };
  const stopHeartbeat = () => {
    if (heartbeat !== null) deps.stop(heartbeat);
    heartbeat = null;
  };
  const startHeartbeat = () => {
    stopHeartbeat();
    heartbeat = deps.every(() => set(true), VIEWER_HEARTBEAT_MS);
  };
  const onVisibility = () => {
    const visible = deps.doc.visibilityState === "visible";
    set(visible);
    if (visible) startHeartbeat();
    else stopHeartbeat();
  };
  deps.doc.addEventListener("visibilitychange", onVisibility);
  if (deps.doc.visibilityState === "visible") startHeartbeat();
  onCleanup(() => {
    deps.doc.removeEventListener("visibilitychange", onVisibility);
    stopHeartbeat();
    set(false);
  });
}
