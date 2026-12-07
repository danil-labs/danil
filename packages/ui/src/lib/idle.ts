/** Sin `requestIdleCallback` (WKWebView, jsdom), lo que tarda en pintarse un primer cuadro y un poco más. */
const NO_IDLE_FALLBACK_MS = 300;

/**
 * Lo que no tiene que salir en el arranque espera a que la ventana repose: `requestIdleCallback` con
 * un tope, o un temporizador corto donde no existe (WKWebView, jsdom, `node --test`). Ver `editorLoad.ts`.
 */
export function afterIdle(timeout = 2_000): Promise<void> {
  return new Promise((done) => {
    const request = (globalThis as { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
    if (request) request(() => done(), { timeout });
    else setTimeout(done, Math.min(timeout, NO_IDLE_FALLBACK_MS));
  });
}

/** Al menos `delay` ms después de ahora y, pasado eso, en reposo. */
export function afterDelayAndIdle(delay: number, timeout = 2_000): Promise<void> {
  return new Promise<void>((done) => setTimeout(done, Math.max(0, delay))).then(() => afterIdle(timeout));
}
