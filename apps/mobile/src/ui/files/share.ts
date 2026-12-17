/** En el navegador se puede guardar o compartir lo que llegó de la máquina. */
export const CAN_SAVE = true;

/** Resultado de intentar guardar o compartir un archivo o URL. */
export type SaveOutcome = "saved" | "cancelled" | "needs_gesture";

export type AnchorLike = {
  href: string;
  download: string;
  rel: string;
  target: string;
  click: () => void;
  remove: () => void;
};

export type SaveEnv = {
  navigator?: {
    userAgent?: string;
    platform?: string;
    maxTouchPoints?: number;
    standalone?: boolean;
    userActivation?: { isActive?: boolean };
    canShare?: (data?: { files?: File[] }) => boolean;
    share?: (data?: { files?: File[]; title?: string }) => Promise<void>;
  };
  window?: {
    matchMedia?: (query: string) => { matches: boolean };
    location?: { origin?: string };
  };
  document?: {
    createElement: (tag: "a") => AnchorLike;
    body: { append: (el: AnchorLike) => void };
  };
  URL?: {
    createObjectURL?: (obj: Blob) => string;
    revokeObjectURL?: (url: string) => void;
  };
  scheduleRevoke?: (fn: () => void, ms: number) => void;
};

const envOf = (override?: SaveEnv) => ({
  navigator: override?.navigator ?? (typeof navigator !== "undefined" ? (navigator as SaveEnv["navigator"]) : undefined),
  window: override?.window ?? (typeof window !== "undefined" ? (window as unknown as SaveEnv["window"]) : undefined),
  document: override?.document ?? (typeof document !== "undefined" ? (document as unknown as SaveEnv["document"]) : undefined),
  URL: override?.URL ?? (typeof URL !== "undefined" ? URL : undefined),
  scheduleRevoke: override?.scheduleRevoke ?? ((fn: () => void, ms: number) => { setTimeout(fn, ms); }),
});

/** Detecta si la app corre instalada como PWA (`standalone`). */
export function isStandalonePwa(override?: SaveEnv): boolean {
  const { navigator: nav, window: win } = envOf(override);
  if (nav?.standalone === true) return true;
  try {
    return typeof win?.matchMedia === "function" && win.matchMedia("(display-mode: standalone)").matches;
  } catch {
    return false;
  }
}

/** Detecta Safari / WebKit en iOS y iPadOS (incluyendo modo escritorio en iPad). */
export function isIosWeb(override?: SaveEnv): boolean {
  const { navigator: nav } = envOf(override);
  const ua = nav?.userAgent ?? "";
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  return nav?.platform === "MacIntel" && (nav?.maxTouchPoints ?? 0) > 1;
}

/** Detecta navegadores móviles (iOS / Android). */
export function isMobileWeb(override?: SaveEnv): boolean {
  const { navigator: nav } = envOf(override);
  if (isIosWeb(override)) return true;
  return /Android|Mobile/i.test(nav?.userAgent ?? "");
}

/** Devuelve `true`/`false` si el navegador expone `navigator.userActivation`; `null` si no. */
export function hasUserActivation(override?: SaveEnv): boolean | null {
  const { navigator: nav } = envOf(override);
  return typeof nav?.userActivation?.isActive === "boolean" ? nav.userActivation.isActive : null;
}

/**
 * Después de una descarga asíncrona de red, en iOS Safari, PWA móvil instalada o
 * móvil con activación expirada, un `a.click()` programático suele fallar en silencio
 * o navegar la PWA sin botón de regreso.
 */
export function needsFreshGestureAfterAsync(override?: SaveEnv): boolean {
  if (isIosWeb(override)) return true;
  if (isMobileWeb(override) && (isStandalonePwa(override) || hasUserActivation(override) === false)) return true;
  return false;
}

/** Si la URL apunta a otro origen respecto a la app actual (p. ej. URL prefirmada de S3). */
export function isCrossOriginUrl(url: string, override?: SaveEnv): boolean {
  const { window: win } = envOf(override);
  const origin = win?.location?.origin;
  if (!origin || url.startsWith("blob:")) return false;
  try {
    return new URL(url, origin).origin !== origin;
  } catch {
    return true;
  }
}

const errorName = (error: unknown): string =>
  error && typeof error === "object" && "name" in error ? String((error as { name?: unknown }).name) : "";

const isAllowedDownloadUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "blob:";
  } catch {
    return false;
  }
};

/**
 * La hoja de compartir del sistema si el navegador sabe mandar archivos (Safari
 * y Chrome en el teléfono); si no, una descarga.
 *
 * Con `fromAsync: true`, si la activación del toque expiró (`NotAllowedError`) o
 * estamos en iOS / PWA móvil donde un `a.click()` tras `await` no es fiable,
 * devuelve `"needs_gesture"` para que la UI ofrezca un botón listo al toque.
 */
export async function saveFile(
  name: string,
  bytes: Uint8Array,
  mime: string,
  options: { fromAsync?: boolean; env?: SaveEnv } = {},
): Promise<SaveOutcome> {
  const env = envOf(options.env);
  const file = typeof File === "function"
    ? new File([bytes as BlobPart], name, { type: mime })
    : new Blob([bytes as BlobPart], { type: mime });

  if (typeof env.navigator?.canShare === "function" && typeof env.navigator?.share === "function" && env.navigator.canShare({ files: [file as File] })) {
    try {
      await env.navigator.share({ files: [file as File], title: name });
      return "saved";
    } catch (error) {
      const kind = errorName(error);
      // Cerrar la hoja no es un fallo.
      if (kind === "AbortError") return "cancelled";
      // Activación expirada tras fetch asíncrono: pedir un toque fresco para abrir la hoja nativa.
      if (options.fromAsync && (kind === "NotAllowedError" || needsFreshGestureAfterAsync(options.env))) {
        return "needs_gesture";
      }
      // En un toque fresco con otro error (p. ej. MIME no aceptado por Share), cae a descarga por enlace.
    }
  }

  if (options.fromAsync && needsFreshGestureAfterAsync(options.env)) {
    return "needs_gesture";
  }

  if (!env.document || typeof env.URL?.createObjectURL !== "function") {
    throw new Error("download_unavailable");
  }

  const blobUrl = env.URL.createObjectURL(file);
  try {
    const a = env.document.createElement("a");
    a.href = blobUrl;
    a.download = name;
    a.rel = "noopener noreferrer";
    if (isStandalonePwa(options.env)) a.target = "_blank";
    env.document.body.append(a);
    a.click();
    a.remove();
    env.scheduleRevoke(() => env.URL?.revokeObjectURL?.(blobUrl), 60_000);
    return "saved";
  } catch (error) {
    env.URL.revokeObjectURL?.(blobUrl);
    throw error;
  }
}

/**
 * Lo grande, desde la URL GET de S3 (`Content-Disposition: attachment`): el navegador lo guarda.
 * En PWA / móvil (o si la URL es cross-origin y la activación expiró), tras un `await` devuelve
 * `"needs_gesture"` para renderizar un enlace directo `<a target="_blank" rel="noopener noreferrer">`
 * y evitar bloqueos de ventana o secuestrar la PWA sin botón de regreso.
 */
export async function saveUrl(
  url: string,
  name: string,
  options: { fromAsync?: boolean; env?: SaveEnv } = {},
): Promise<SaveOutcome> {
  if (!isAllowedDownloadUrl(url)) {
    throw new Error("invalid_download_url");
  }
  const crossOrigin = isCrossOriginUrl(url, options.env);
  if (options.fromAsync && (needsFreshGestureAfterAsync(options.env) || (crossOrigin && hasUserActivation(options.env) === false))) {
    return "needs_gesture";
  }
  const env = envOf(options.env);
  if (!env.document) {
    throw new Error("download_unavailable");
  }
  const a = env.document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener noreferrer";
  if (crossOrigin || isStandalonePwa(options.env) || isMobileWeb(options.env)) {
    a.target = "_blank";
  }
  env.document.body.append(a);
  a.click();
  a.remove();
  return "saved";
}
