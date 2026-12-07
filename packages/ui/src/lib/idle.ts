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

/**
 * Cede el hilo principal y sigue en una tarea nueva: `scheduler.yield()` donde existe (vuelve antes que otras
 * tareas en cola) o `setTimeout(0)`. Parte una tarea larga para que el navegador pinte y atienda entradas entre medias.
 */
export function yieldToBrowser(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return scheduler?.yield ? scheduler.yield() : new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Corre `fn` después del próximo pintado: un cuadro y una tarea. Lo que lee el layout (`focus()`, medidas) ahí no lo
 * fuerza, porque el navegador ya lo calculó para pintar. Sin `requestAnimationFrame` (`node --test`), en una tarea.
 * Devuelve cómo cancelarlo.
 */
export function afterPaint(fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const raf = (globalThis as { requestAnimationFrame?: (cb: () => void) => number }).requestAnimationFrame;
  const caf = (globalThis as { cancelAnimationFrame?: (id: number) => void }).cancelAnimationFrame;
  const frame = raf ? raf(() => { timer = setTimeout(fn, 0); }) : undefined;
  if (frame === undefined) timer = setTimeout(fn, 0);
  return () => {
    if (frame !== undefined) caf?.(frame);
    clearTimeout(timer);
  };
}
