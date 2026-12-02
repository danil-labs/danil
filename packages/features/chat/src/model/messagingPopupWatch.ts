export type ClosablePopup = { readonly closed?: boolean };

export const POPUP_CLOSE_POLL_MS = 400;
export const POPUP_CLOSE_SETTLE_MS = 600;

function isPopupClosed(popup: ClosablePopup): boolean {
  try {
    return Boolean(popup.closed);
  } catch {
    return false;
  }
}

/** Abre el flujo de conexión centrado en una ventana emergente. */
export function openConnectWindow(url: string): Window | null {
  if (typeof window === "undefined" || typeof window.open !== "function") return null;
  const width = 640;
  const height = 760;
  const left = Math.max(0, Math.round((window.screenX || 0) + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round((window.screenY || 0) + (window.outerHeight - height) / 2));
  try {
    return window.open(
      url,
      "danil_channel_connect",
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
    );
  } catch {
    return null;
  }
}

/**
 * Vigila cuándo se cierra el popup externo y espera un margen breve (`settleMs`)
 * antes de disparar `onClosed` para no pisar un `postMessage` en tránsito.
 */
export function watchPopupClose(
  popup: ClosablePopup,
  options: { onClosed: () => void; pollMs?: number; settleMs?: number },
): () => void {
  const pollMs = Math.max(5, options.pollMs ?? POPUP_CLOSE_POLL_MS);
  const settleMs = Math.max(0, options.settleMs ?? POPUP_CLOSE_SETTLE_MS);
  let stopped = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    stopped = true;
    clearInterval(pollTimer);
    if (settleTimer !== undefined) {
      clearTimeout(settleTimer);
      settleTimer = undefined;
    }
  };

  const notify = () => {
    stop();
    if (settleMs <= 0) {
      options.onClosed();
      return;
    }
    settleTimer = setTimeout(() => {
      settleTimer = undefined;
      options.onClosed();
    }, settleMs);
    // Restauramos stopped=false mientras corre settleTimer para permitir cancelación tardía.
    stopped = false;
  };

  const pollTimer = setInterval(() => {
    if (stopped) return;
    if (!isPopupClosed(popup)) return;
    notify();
  }, pollMs);

  return stop;
}
