/**
 * Puente único JSON-RPC 2.0 sobre `postMessage` para iframes de plugins revisados
 * (`first_party` y `verified`), compartido por pantallas completas (`PluginFrame`),
 * visores por tipo de archivo y tarjetas compactas del chat (`MessagingMcpCard`).
 *
 * Reglas de seguridad inamovibles (C18 + ADR 2026-12-14):
 * - Nunca publica con `"*"` ni a origen opaco `"null"`.
 * - Rechaza si `targetOrigin` coincide con `window.location.origin` (previene escape
 *   de `allow-scripts allow-same-origin` hacia cookies/DOM del host).
 * - Valida estrictamente `event.source === frame.contentWindow && event.origin === targetOrigin`.
 * - Tokens `ext:<plugin>` (`danil/token`, `danil/token:refresh`) se entregan bajo demanda
 *   desde memoria y nunca se persisten.
 */
import { VISUAL_THEME_TOKENS, type VisualTheme } from "./chat/inlineVisual.ts";
import { isSafeExternalUrl } from "./url.ts";

export const PLUGIN_IFRAME_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads";

export const PLUGIN_CARD_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox";

export type PluginBridgeTokenResult = {
  token: string;
  audience: string;
  installation_id: string;
  expires_at: number;
};

export type PluginBridgeHttpParams = {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  signal: AbortSignal;
};

export type PluginBridgeToolInvokeParams = {
  tool: string;
  arguments: Record<string, unknown>;
  signal: AbortSignal;
};

export type PluginBridgeFilePayload = {
  path: string;
  name: string;
  extension: string;
  mimeType?: string;
  text?: string | null;
  base64?: string | null;
  readOnly?: boolean;
};

export type PluginBridgeErrorPayload = {
  code: string;
  message: string;
  recoverable?: boolean;
};

export type PluginBridgeOptions = {
  getFrame: () => HTMLIFrameElement | undefined;
  getTargetUrl: () => string;
  getContainer?: () => HTMLElement | undefined;
  getContextPayload: (theme: VisualTheme) => Record<string, unknown>;
  getHostContextPayload?: (theme: VisualTheme) => Record<string, unknown>;
  getHostCapabilities?: () => Record<string, unknown>;
  /** Evento heredado de tema (solo cuando el llamador lo pasa por compatibilidad). */
  legacyThemeEventType?: string;
  /** Evento heredado de altura (solo cuando el llamador lo pasa por compatibilidad). */
  legacyHeightEventType?: string;
  onReady?: () => void;
  onHttpRpc?: (params: PluginBridgeHttpParams) => Promise<unknown>;
  onRequestToken?: (signal: AbortSignal) => Promise<PluginBridgeTokenResult>;
  onInvokeTool?: (params: PluginBridgeToolInvokeParams) => Promise<unknown>;
  onOpenLink?: (url: string) => void;
  onDownload?: (url: string, filename?: string) => void;
  onBadge?: (count: number) => void;
  onHeight?: (height: number) => void;
  onChannelConnected?: (payload: unknown) => void;
  onModuleChanged?: (module: string, agentId: string | null) => void;
  onAgentsChanged?: () => void;
  onOpenOrgSwitcher?: () => void;
  onError?: (error: PluginBridgeErrorPayload) => void;
  orgSwitcherMessageType?: string;
};

export type PluginBridgeHandle = {
  post: (payload: unknown) => boolean;
  readTheme: () => VisualTheme;
  syncTheme: () => void;
  sendContext: () => boolean;
  sendFile: (file: PluginBridgeFilePayload) => boolean;
  abortPending: () => void;
  dispose: () => void;
};

export function isAllowedCrossOriginIframeTarget(targetUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  const origin = parsed.origin;
  if (!origin || origin === "null") return null;
  if (typeof window !== "undefined" && window.location?.origin && origin === window.location.origin) {
    return null;
  }
  return origin;
}

function isScalarRpcId(value: unknown): value is string | number {
  return (typeof value === "string" && value.length > 0) || (typeof value === "number" && Number.isFinite(value));
}

export function readHostVisualTheme(container?: HTMLElement): VisualTheme {
  const root = document.documentElement;
  const tokens = getComputedStyle(root);
  const text = getComputedStyle(container ?? root);
  return {
    mode: root.dataset.theme === "dark" ? "dark" : "light",
    tokens: Object.fromEntries(VISUAL_THEME_TOKENS.map((key) => [key, tokens.getPropertyValue(key).trim()])),
    fontFamily: text.fontFamily,
    fontSize: text.fontSize,
    lineHeight: text.lineHeight,
  };
}

export function attachPluginBridge(options: PluginBridgeOptions): PluginBridgeHandle {
  let pending = new AbortController();

  const targetOrigin = () => isAllowedCrossOriginIframeTarget(options.getTargetUrl());

  const post = (payload: unknown): boolean => {
    const origin = targetOrigin();
    const frame = options.getFrame();
    if (!origin || !frame?.contentWindow) return false;
    frame.contentWindow.postMessage(payload, origin);
    return true;
  };

  const readTheme = () => readHostVisualTheme(options.getContainer?.());

  const syncTheme = () => {
    const theme = readTheme();
    post({ type: "danil:visual-theme", theme });
    if (options.legacyThemeEventType) {
      post({ type: options.legacyThemeEventType, theme });
    }
    post({
      jsonrpc: "2.0",
      method: "ui/notifications/host-context-changed",
      params: options.getHostContextPayload ? options.getHostContextPayload(theme) : { theme: theme.mode },
    });
  };

  const sendContext = (): boolean => {
    const theme = readTheme();
    return post({
      type: "danil:context",
      ...options.getContextPayload(theme),
    });
  };

  const sendFile = (file: PluginBridgeFilePayload): boolean => post({ type: "danil:file", file });

  const abortPending = () => {
    pending.abort();
    pending = new AbortController();
  };

  const onMessage = (event: MessageEvent) => {
    const origin = targetOrigin();
    const frame = options.getFrame();
    if (!origin || !frame?.contentWindow) return;
    if (event.source !== frame.contentWindow || event.origin !== origin) return;
    const msg = event.data as Record<string, unknown> | null;
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "danil:ready") {
      options.onReady?.();
      sendContext();
      syncTheme();
      return;
    }

    const isJsonRpc2 = msg.jsonrpc === "2.0";
    const rpcId = isScalarRpcId(msg.id) ? msg.id : undefined;

    if (isJsonRpc2 && msg.method === "ui/initialize") {
      options.onReady?.();
      const theme = readTheme();
      if (rpcId !== undefined) {
        post({
          jsonrpc: "2.0",
          id: rpcId,
          result: {
            protocolVersion: "2025-11-25",
            hostInfo: { name: "Danil", version: "0.3.6" },
            hostCapabilities: {
              openLinks: {},
              proxyHttp: Boolean(options.onHttpRpc),
              extensionToken: Boolean(options.onRequestToken),
              toolInvoke: Boolean(options.onInvokeTool),
              ...(options.getHostCapabilities ? options.getHostCapabilities() : {}),
            },
            hostContext: options.getHostContextPayload
              ? options.getHostContextPayload(theme)
              : { theme: theme.mode },
          },
        });
      }
      sendContext();
      syncTheme();
      return;
    }

    const rawHeight =
      msg.type === "danil:visual-height" ||
      (options.legacyHeightEventType && msg.type === options.legacyHeightEventType)
        ? msg.height
        : isJsonRpc2 &&
            msg.method === "ui/notifications/size-changed" &&
            msg.params &&
            typeof msg.params === "object"
          ? (msg.params as Record<string, unknown>).height
          : undefined;
    if (typeof rawHeight === "number" && Number.isFinite(rawHeight)) {
      options.onHeight?.(Math.max(120, Math.min(720, Math.ceil(rawHeight))));
      return;
    }

    if (isJsonRpc2 && msg.method === "danil/http" && rpcId !== undefined) {
      if (!options.onHttpRpc) {
        post({
          jsonrpc: "2.0",
          id: rpcId,
          error: { code: -32601, message: "proxy_http_unavailable" },
        });
        return;
      }
      const params = (msg.params && typeof msg.params === "object" ? msg.params : {}) as Record<string, unknown>;
      const controller = pending;
      void options
        .onHttpRpc({
          method: typeof params.method === "string" ? params.method : "GET",
          path: typeof params.path === "string" ? params.path : "",
          headers:
            params.headers && typeof params.headers === "object" && !Array.isArray(params.headers)
              ? (params.headers as Record<string, string>)
              : undefined,
          body: params.body,
          signal: controller.signal,
        })
        .then((result) => {
          if (controller.signal.aborted) return;
          post({ jsonrpc: "2.0", id: rpcId, result });
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          post({
            jsonrpc: "2.0",
            id: rpcId,
            error: {
              code: -32000,
              message: error instanceof Error ? error.message : "proxy_request_failed",
            },
          });
        });
      return;
    }

    if (isJsonRpc2 && (msg.method === "danil/token" || msg.method === "danil/token:refresh") && rpcId !== undefined) {
      if (!options.onRequestToken) {
        post({
          jsonrpc: "2.0",
          id: rpcId,
          error: { code: -32601, message: "extension_token_unavailable" },
        });
        return;
      }
      const controller = pending;
      void options
        .onRequestToken(controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          post({ jsonrpc: "2.0", id: rpcId, result });
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          post({
            jsonrpc: "2.0",
            id: rpcId,
            error: {
              code: -32001,
              message: error instanceof Error ? error.message : "extension_token_failed",
            },
          });
        });
      return;
    }

    if (isJsonRpc2 && msg.method === "danil/tool:invoke" && rpcId !== undefined) {
      if (!options.onInvokeTool) {
        post({
          jsonrpc: "2.0",
          id: rpcId,
          error: { code: -32601, message: "tool_invoke_unavailable" },
        });
        return;
      }
      const params = (msg.params && typeof msg.params === "object" ? msg.params : {}) as Record<string, unknown>;
      const tool = typeof params.tool === "string" ? params.tool.trim() : "";
      const args =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (!tool) {
        post({
          jsonrpc: "2.0",
          id: rpcId,
          error: { code: -32602, message: "invalid_tool_name" },
        });
        return;
      }
      const controller = pending;
      void options
        .onInvokeTool({ tool, arguments: args, signal: controller.signal })
        .then((result) => {
          if (controller.signal.aborted) return;
          post({ jsonrpc: "2.0", id: rpcId, result });
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          post({
            jsonrpc: "2.0",
            id: rpcId,
            error: {
              code: -32002,
              message: error instanceof Error ? error.message : "tool_invoke_failed",
            },
          });
        });
      return;
    }

    if (msg.type === "danil:error") {
      const code = typeof msg.code === "string" && msg.code.trim() ? msg.code.trim() : "plugin_error";
      const message = typeof msg.message === "string" && msg.message.trim() ? msg.message.trim() : code;
      options.onError?.({
        code,
        message,
        recoverable: typeof msg.recoverable === "boolean" ? msg.recoverable : true,
      });
      return;
    }

    if (msg.type === "danil:channel-connected" || msg.method === "ui/notifications/channel-connected") {
      options.onChannelConnected?.(msg.params ?? msg);
      return;
    }

    if (msg.type === "danil:module-changed" && typeof msg.module === "string") {
      options.onModuleChanged?.(msg.module, typeof msg.agentId === "string" ? msg.agentId : null);
      return;
    }

    if (msg.type === "danil:agents-changed") {
      options.onAgentsChanged?.();
      return;
    }

    if (
      options.orgSwitcherMessageType &&
      isJsonRpc2 &&
      msg.method === options.orgSwitcherMessageType
    ) {
      options.onOpenOrgSwitcher?.();
      if (rpcId !== undefined) {
        post({ jsonrpc: "2.0", id: rpcId, result: { ok: true } });
      }
      return;
    }

    if (isJsonRpc2 && msg.method === "ui/open-link") {
      const url = (msg.params as Record<string, unknown> | undefined)?.url;
      if (typeof url === "string" && isSafeExternalUrl(url)) {
        options.onOpenLink?.(url);
      }
      return;
    }

    if (isJsonRpc2 && msg.method === "ui/download") {
      const params = msg.params as Record<string, unknown> | undefined;
      const url = params?.url;
      if (typeof url === "string" && isSafeExternalUrl(url)) {
        options.onDownload?.(url, typeof params?.filename === "string" ? params.filename : undefined);
      }
      return;
    }

    if (isJsonRpc2 && msg.method === "ui/badge") {
      const count = (msg.params as Record<string, unknown> | undefined)?.count;
      if (typeof count === "number" && Number.isFinite(count)) {
        options.onBadge?.(Math.max(0, Math.floor(count)));
      }
    }
  };

  window.addEventListener("message", onMessage);

  return {
    post,
    readTheme,
    syncTheme,
    sendContext,
    sendFile,
    abortPending,
    dispose: () => {
      pending.abort();
      window.removeEventListener("message", onMessage);
    },
  };
}
