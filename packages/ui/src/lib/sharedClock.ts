/**
 * El reloj común de todo lo que se repite: loaders, astros, skeletons. WebKit
 * no lleva al compositor una animación con `steps()`: cada paso es una
 * actualización de la ventana en el hilo principal. Si cada elemento cuenta sus
 * pasos desde que montó, N elementos caen en N momentos distintos y la ventana
 * repinta hasta N veces más. Anclados a `startTime = 0` y con pasos de 1/12 s
 * (`global.css`), todos cambian en el mismo cuadro: 12 repintados por segundo
 * con uno o con cuarenta. Entra sola toda animación de CSS infinita.
 */
import { batch, createSignal, onCleanup } from "solid-js";

type PendingAnimation = { target: Element; animationName: string; subtree: boolean };
let pendingAnimations: PendingAnimation[] = [];
let alignmentFrame: number | undefined;

function flushAlignedAnimations() {
  alignmentFrame = undefined;
  const pending = pendingAnimations;
  pendingAnimations = [];
  for (const entry of pending) {
    if (entry.target.isConnected === false || !entry.target.getAnimations) continue;
    for (const animation of entry.target.getAnimations({ subtree: entry.subtree })) {
      if (!("animationName" in animation) || animation.animationName !== entry.animationName) continue;
      anchor(animation);
    }
  }
}

function anchor(animation: Animation) {
  if (animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY) return;
  // Darle `startTime` a una pausada la echa a andar; se ancla al reanudarse.
  if (animation.playState === "paused") return;
  if (animation.startTime !== 0) animation.startTime = 0;
}

/**
 * Al reanudarse, cada animación recalcula su `startTime` y pierde el paso común:
 * quien quita una pausa por CSS (`windowActivity.ts`) vuelve a anclarlas.
 */
export function realignSharedClock() {
  if (typeof document === "undefined" || !document.getAnimations) return;
  for (const animation of document.getAnimations()) {
    if ("animationName" in animation) void animation.ready.then(anchor, () => {});
  }
}

function alignToSharedClock(event: AnimationEvent) {
  const target = event.target as Element | null;
  if (!target?.getAnimations) return;
  pendingAnimations.push({
    target,
    animationName: event.animationName,
    subtree: Boolean(event.pseudoElement),
  });
  if (typeof requestAnimationFrame !== "function") {
    flushAlignedAnimations();
    return;
  }
  alignmentFrame ??= requestAnimationFrame(flushAlignedAnimations);
}

if (typeof document !== "undefined") {
  document.addEventListener("animationstart", alignToSharedClock, true);
}

/**
 * Ejecuta `run` cada `every` ms solo mientras el documento está visible
 * (`!document.hidden`): al ocultarse se cancela el temporizador para evitar
 * CPU en reposo y al volver a mostrarse corre `onVisible` (si existe) y se reanuda.
 */
export function startVisibleInterval(
  run: () => void,
  every: number,
  options?: { onVisible?: () => void },
): () => void {
  const doc = typeof document === "undefined" ? null : document;
  let timer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  const stop = () => {
    if (timer === null) return;
    clearInterval(timer);
    timer = null;
  };
  const start = () => {
    if (disposed || timer !== null) return;
    timer = setInterval(run, every);
  };
  const sync = () => {
    if (disposed) return;
    if (!doc) return start();
    if (doc.hidden) {
      stop();
      return;
    }
    if (timer !== null) return;
    options?.onVisible?.();
    if (disposed) return;
    start();
  };
  if (!doc || !doc.hidden) start();
  doc?.addEventListener("visibilitychange", sync);
  return () => {
    disposed = true;
    stop();
    doc?.removeEventListener("visibilitychange", sync);
  };
}

type SharedTicker = {
  listeners: Set<(now: number) => void>;
  dispose: () => void;
};

const sharedTickers = new Map<number, SharedTicker>();

function subscribeSharedClock(every: number, listener: (now: number) => void): () => void {
  let ticker = sharedTickers.get(every);
  if (!ticker) {
    const listeners = new Set<(now: number) => void>();
    const broadcast = () => {
      const stamp = Date.now();
      batch(() => {
        for (const fn of [...listeners]) fn(stamp);
      });
    };
    const dispose = startVisibleInterval(broadcast, every, { onVisible: broadcast });
    ticker = { listeners, dispose };
    sharedTickers.set(every, ticker);
  }
  ticker.listeners.add(listener);
  return () => {
    const current = sharedTickers.get(every);
    if (!current) return;
    current.listeners.delete(listener);
    if (current.listeners.size === 0) {
      current.dispose();
      sharedTickers.delete(every);
    }
  };
}

/**
 * La hora en una señal compartida por periodo: para cuentas atrás y «hace N».
 * Se pausa cuando `document.hidden` es verdadero y se sincroniza al volver visible.
 */
export function createNow(every = 1000) {
  const [now, setNow] = createSignal(Date.now());
  const unsubscribe = subscribeSharedClock(every, (stamp) => setNow(stamp));
  onCleanup(unsubscribe);
  return now;
}
