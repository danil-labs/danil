export const VIEWPORT_MOUNT_MARGIN = "300px";
export const VIEWPORT_SUSPEND_MARGIN = "1000px";
export const VIEWPORT_SUSPEND_GRACE_MS = 1500;

export type ViewportSuspendOptions = {
  onEnter: () => void;
  onSuspend: () => void;
  canSuspend?: () => boolean;
  mountMargin?: string;
  suspendMargin?: string;
  graceMs?: number;
};

export type ViewportSuspendController = {
  recheck: () => void;
  dispose: () => void;
};

/**
 * Observa un contenedor con histéresis (`mountMargin` < `suspendMargin`) y un
 * retardo de gracia antes de suspenderlo para evitar parpadeos al scrollear.
 */
export function observeViewportSuspend(
  target: Element,
  options: ViewportSuspendOptions,
): ViewportSuspendController {
  if (typeof IntersectionObserver === "undefined") {
    options.onEnter();
    return {
      recheck() {},
      dispose() {},
    };
  }

  const mountMargin = options.mountMargin ?? VIEWPORT_MOUNT_MARGIN;
  const suspendMargin = options.suspendMargin ?? VIEWPORT_SUSPEND_MARGIN;
  const graceMs = options.graceMs ?? VIEWPORT_SUSPEND_GRACE_MS;

  let disposed = false;
  let near = false;
  let active = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const cancelTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const canSuspendNow = () => !options.canSuspend || options.canSuspend();

  const scheduleSuspend = () => {
    if (disposed || near || !active || !canSuspendNow() || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (disposed || near || !active || !canSuspendNow()) return;
      active = false;
      options.onSuspend();
    }, graceMs);
  };

  const mountObserver = new IntersectionObserver(
    (entries) => {
      const last = entries.at(-1);
      if (disposed || !last?.isIntersecting) return;
      near = true;
      cancelTimer();
      if (!active) {
        active = true;
        options.onEnter();
      }
    },
    { rootMargin: mountMargin },
  );

  const keepAliveObserver = new IntersectionObserver(
    (entries) => {
      const last = entries.at(-1);
      if (disposed || !last) return;
      if (last.isIntersecting) {
        near = true;
        cancelTimer();
        return;
      }
      near = false;
      scheduleSuspend();
    },
    { rootMargin: suspendMargin },
  );

  mountObserver.observe(target);
  keepAliveObserver.observe(target);

  return {
    recheck() {
      if (disposed) return;
      if (!canSuspendNow()) {
        cancelTimer();
        return;
      }
      scheduleSuspend();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelTimer();
      mountObserver.disconnect();
      keepAliveObserver.disconnect();
    },
  };
}
