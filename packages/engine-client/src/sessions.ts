/**
 * Wrappers tipados del motor para sesiones de terminal PTY (`terminal_v1`) y
 * navegador en vivo compartido con el agente (`browser_v1`).
 * El motor solo expone sesiones y ejecución; toda la presentación vive en el front.
 */
import { callEngine, type InvokeOptions } from "./client.ts";

export const TERMINAL_V1_FEATURE = "terminal_v1";
export const BROWSER_V1_FEATURE = "browser_v1";

export type TerminalSessionInfo = {
  session_id: string;
  workspace: string;
  cwd: string;
  shell: string;
  cols: number;
  rows: number;
};

export type TerminalEventPayload =
  | { kind: "output"; session_id: string; workspace?: string; data_b64: string }
  | { kind: "exit"; session_id: string; workspace?: string; code?: number | null };

export type BrowserSessionInfo = {
  session_id: string;
  workspace: string;
  url: string;
  title: string;
  width: number;
  height: number;
  cdp_url: string;
  profile_dir: string;
};

export type BrowserEventPayload =
  | {
      kind: "frame";
      session_id: string;
      workspace?: string;
      data_b64: string;
      width: number;
      height: number;
      url?: string;
      title?: string;
    }
  | { kind: "navigated"; session_id: string; workspace?: string; url: string; title?: string }
  | { kind: "closed"; session_id: string; workspace?: string; reason?: string };

export type BrowserInputArgs = {
  kind: "mousePressed" | "mouseReleased" | "mouseMoved" | "mouseWheel" | "keyDown" | "keyUp" | "char";
  x?: number;
  y?: number;
  button?: "left" | "middle" | "right" | "none";
  click_count?: number;
  delta_x?: number;
  delta_y?: number;
  key?: string;
  code?: string;
  text?: string;
  modifiers?: number;
};

export function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function terminalList(options?: InvokeOptions): Promise<TerminalSessionInfo[]> {
  return callEngine<TerminalSessionInfo[]>("terminal_list", {}, options);
}

export function terminalOpen(
  args: { cols?: number; rows?: number; cwd?: string } = {},
  options?: InvokeOptions,
): Promise<TerminalSessionInfo> {
  return callEngine<TerminalSessionInfo>("terminal_open", args, options);
}

export function terminalWrite(
  args: { session_id: string; data_b64: string },
  options?: InvokeOptions,
): Promise<void> {
  return callEngine<void>("terminal_write", args, options);
}

export function terminalResize(
  args: { session_id: string; cols: number; rows: number },
  options?: InvokeOptions,
): Promise<void> {
  return callEngine<void>("terminal_resize", args, options);
}

export function terminalClose(session_id: string, options?: InvokeOptions): Promise<void> {
  return callEngine<void>("terminal_close", { session_id }, options);
}

export function browserStatus(options?: InvokeOptions): Promise<BrowserSessionInfo | null> {
  return callEngine<BrowserSessionInfo | null>("browser_status", {}, options);
}

export function browserOpen(
  args: { url?: string; width?: number; height?: number } = {},
  options?: InvokeOptions,
): Promise<BrowserSessionInfo> {
  return callEngine<BrowserSessionInfo>("browser_open", args, options);
}

export function browserNavigate(
  args: { url?: string; action?: "reload" | "back" | "forward" },
  options?: InvokeOptions,
): Promise<BrowserSessionInfo | null> {
  return callEngine<BrowserSessionInfo | null>("browser_navigate", args, options);
}

export function browserInput(args: BrowserInputArgs, options?: InvokeOptions): Promise<void> {
  return callEngine<void>("browser_input", args, options);
}

export function browserResize(
  args: { width: number; height: number },
  options?: InvokeOptions,
): Promise<void> {
  return callEngine<void>("browser_resize", args, options);
}

export function browserClose(options?: InvokeOptions): Promise<void> {
  return callEngine<void>("browser_close", {}, options);
}

/** Convierte coordenadas de un elemento DOM escalado al viewport lógico de Chromium. */
export function scaleViewportPoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number } {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  const rx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const ry = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  return {
    x: Math.round(rx * viewportWidth),
    y: Math.round(ry * viewportHeight),
  };
}
