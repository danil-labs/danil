export { Channel, convertFileSrc, invoke as invokeNative, type InvokeOptions } from "@tauri-apps/api/core";
export type { EventCallback } from "@tauri-apps/api/event";

/** El IPC de la ventana Tauri tal como lo deja el runtime en `window`; la web no lo tiene. */
export type NativeInternals = {
  invoke: (command: string, args?: Record<string, unknown>, options?: { headers?: HeadersInit }) => Promise<unknown>;
  metadata?: { currentWindow?: { label?: string } };
};

type Target = Window & { __TAURI_INTERNALS__?: NativeInternals };

/** El IPC nativo de la ventana, o `null` en la web. */
export const nativeInternals = (): NativeInternals | null => (window as Target).__TAURI_INTERNALS__ ?? null;

/** Etiqueta de la ventana actual sin arrastrar `@tauri-apps/api/window` al arranque web. */
export const nativeWindowLabel = (): string =>
  (typeof window !== "undefined" ? (window as Target).__TAURI_INTERNALS__?.metadata?.currentWindow?.label : undefined) ?? "main";

export const loadCurrentWindow = () => import("@tauri-apps/api/window").then((m) => m.getCurrentWindow());
export const loadCurrentWebview = () => import("@tauri-apps/api/webview").then((m) => m.getCurrentWebview());

/** En macOS, el evento nativo de soltar archivos llega en puntos lógicos; en el resto, en píxeles físicos. */
export const dragDropInPoints = (): boolean =>
  typeof navigator !== "undefined" && navigator.userAgent.includes("Macintosh");
