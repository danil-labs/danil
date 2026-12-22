/**
 * Wrappers tipados del motor para sesiones de terminal PTY (`terminal_v1`) y
 * navegador en vivo compartido con el agente (`browser_v1`).
 * El motor solo expone sesiones y ejecución; toda la presentación vive en el front.
 *
 * Contratos RPC1: `crates/engine-manifest/extensions/{terminal_v1,browser_v1}.json`
 * (parámetros en camelCase en el borde de servicio).
 */
import { callEngine, type InvokeOptions } from "./client.ts";

export const TERMINAL_V1_FEATURE = "terminal_v1";
export const BROWSER_V1_FEATURE = "browser_v1";

export type TerminalSessionInfo = {
  id: string;
  workspace: string;
  cwd: string;
  shell: string;
  cols: number;
  rows: number;
  created_at: number;
  replay_b64?: string;
};

export type TerminalEventPayload =
  | { kind: "output"; id: string; workspace?: string; data_b64: string }
  | { kind: "exit"; id: string; workspace?: string; code?: number | null };

export type BrowserSessionInfo = {
  session_id: string;
  workspace: string;
  url: string;
  title: string;
  width: number;
  height: number;
  /** Quién maneja la pestaña visible. Ausentes en motores sin control por agentes. */
  controller?: "agent" | "person";
  agent_connected?: boolean;
  /** Dominio sensible que espera la decisión de la persona, haya o no agente conectado. */
  pending_approval_domain?: string | null;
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
      controller?: "agent" | "person";
      agent_connected?: boolean;
    }
  | {
      kind: "state";
      session_id: string;
      workspace?: string;
      url: string;
      title?: string;
      loading?: boolean;
      controller?: "agent" | "person";
      agent_connected?: boolean;
      pending_approval_domain?: string | null;
    }
  /** El agente quiere actuar en un dominio sensible y espera la decisión de la persona. */
  | { kind: "approval_needed"; session_id: string; workspace?: string; domain: string }
  | { kind: "closed"; session_id: string; workspace?: string; reason?: string };

export type BrowserInputArgs =
  | {
      kind: "mouse";
      event_type: "mousePressed" | "mouseReleased" | "mouseMoved";
      x: number;
      y: number;
      button?: "left" | "middle" | "right" | "none";
      click_count?: number;
      modifiers?: number;
    }
  | {
      kind: "wheel";
      x: number;
      y: number;
      delta_x: number;
      delta_y: number;
      modifiers?: number;
    }
  | {
      kind: "key";
      event_type: "keyDown" | "keyUp" | "rawKeyDown" | "char";
      key?: string;
      code?: string;
      text?: string;
      modifiers?: number;
      windows_virtual_key_code?: number;
    }
  | {
      kind: "text";
      text: string;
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
  args: { sessionId: string; dataB64: string },
  options?: InvokeOptions,
): Promise<boolean> {
  return callEngine<boolean>(
    "terminal_write",
    { sessionId: args.sessionId, dataB64: args.dataB64 },
    options,
  );
}

export function terminalResize(
  args: { sessionId: string; cols: number; rows: number },
  options?: InvokeOptions,
): Promise<boolean> {
  return callEngine<boolean>(
    "terminal_resize",
    { sessionId: args.sessionId, cols: args.cols, rows: args.rows },
    options,
  );
}

export function terminalClose(sessionId: string, options?: InvokeOptions): Promise<boolean> {
  return callEngine<boolean>("terminal_close", { sessionId }, options);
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
  args: { sessionId: string; action: "goto" | "reload" | "back" | "forward"; url?: string },
  options?: InvokeOptions,
): Promise<BrowserSessionInfo> {
  return callEngine<BrowserSessionInfo>(
    "browser_navigate",
    {
      sessionId: args.sessionId,
      action: args.action,
      ...(args.url !== undefined ? { url: args.url } : {}),
    },
    options,
  );
}

/**
 * Prende o apaga la vista en vivo de la ventana: apagada, el motor deja de mandar fotogramas al
 * instante (sin esperar sus 120 s). Un motor sin `browser_viewer` lo ignora.
 */
export function browserViewer(args: { sessionId: string; active: boolean }, options?: InvokeOptions): Promise<boolean> {
  return callEngine<boolean>("browser_viewer", args, options);
}

/** Pausa al agente: la persona maneja la pestaña hasta `browserReleaseControl`. */
export function browserTakeControl(sessionId: string, options?: InvokeOptions): Promise<BrowserSessionInfo> {
  return callEngine<BrowserSessionInfo>("browser_take_control", { sessionId }, options);
}

export function browserReleaseControl(sessionId: string, options?: InvokeOptions): Promise<BrowserSessionInfo> {
  return callEngine<BrowserSessionInfo>("browser_release_control", { sessionId }, options);
}

/** Corta las conexiones del agente con el navegador; la sesión de la persona sigue abierta. */
export function browserStopAgent(sessionId: string, options?: InvokeOptions): Promise<BrowserSessionInfo> {
  return callEngine<BrowserSessionInfo>("browser_stop_agent", { sessionId }, options);
}

export function browserDecideDomain(
  args: { sessionId: string; domain: string; allow: boolean },
  options?: InvokeOptions,
): Promise<boolean> {
  const payload = { sessionId: args.sessionId, domain: args.domain };
  return args.allow
    ? callEngine<boolean>("browser_approve_domain", payload, options)
    : callEngine<boolean>("browser_deny_domain", payload, options);
}

export function browserInput(
  args: { sessionId: string; input: BrowserInputArgs },
  options?: InvokeOptions,
): Promise<boolean> {
  return callEngine<boolean>(
    "browser_input",
    { sessionId: args.sessionId, input: args.input },
    options,
  );
}

export function browserResize(
  args: { sessionId: string; width: number; height: number },
  options?: InvokeOptions,
): Promise<boolean> {
  return callEngine<boolean>(
    "browser_resize",
    { sessionId: args.sessionId, width: args.width, height: args.height },
    options,
  );
}

export function browserClose(sessionId: string, options?: InvokeOptions): Promise<boolean> {
  return callEngine<boolean>("browser_close", { sessionId }, options);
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
