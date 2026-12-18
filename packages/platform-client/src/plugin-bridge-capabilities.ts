import { invokeExtensionTool, issueExtensionBridgeToken } from "./extensions.ts";
import {
  executePluginProxyHttp,
  isInventoryProxyPath,
  type PluginProxyHttpRequest,
  type PluginProxyHttpResponse,
} from "./messaging-proxy.ts";

/**
 * Callbacks compartidos del puente único de plugins (`danil/http`, `danil/token` y `danil/tool:invoke`)
 * para pantallas completas (`PluginFrame`) y tarjetas de chat (`MessagingMcpCard`).
 * Vive fuera de `extensions.ts` para conservar `messaging-proxy.ts` en chunks perezosos.
 */
export function createExtensionBridgeCapabilities(readScope: () => {
  extensionId?: string | null;
  context?: string | null;
  workspaceId?: string | null;
  orgId?: string | null;
  allowProxyHttp?: boolean;
  inventoryInstalled?: boolean;
  proxyHttp?: (req: PluginProxyHttpRequest) => Promise<PluginProxyHttpResponse>;
}) {
  return {
    onHttpRpc: async (params: {
      method: string;
      path: string;
      headers?: Record<string, string>;
      body?: unknown;
      signal?: AbortSignal;
    }) => {
      const scope = readScope();
      if (!scope.allowProxyHttp) {
        return {
          status: 403,
          ok: false,
          headers: { "content-type": "application/problem+json" },
          body: {
            status: 403,
            code: "proxy_origin_forbidden",
            title: "Origin is not allowed to call danil/http",
          },
        };
      }
      if (scope.inventoryInstalled === false && isInventoryProxyPath(params.path)) {
        return {
          status: 403,
          ok: false,
          headers: { "content-type": "application/problem+json" },
          body: {
            status: 403,
            code: "extension_not_installed",
            title: "Inventory extension is not installed",
          },
        };
      }
      const proxy = scope.proxyHttp ?? executePluginProxyHttp;
      return proxy({
        method: params.method,
        path: params.path,
        headers: params.headers,
        body: params.body,
        context: scope.context,
        workspaceId: scope.workspaceId,
        signal: params.signal,
      });
    },
    onRequestToken: (signal?: AbortSignal) => {
      const scope = readScope();
      if (!scope.extensionId) return Promise.reject(new Error("extension_token_unavailable"));
      return issueExtensionBridgeToken(scope.extensionId, {
        context: scope.context,
        workspaceId: scope.workspaceId,
        orgId: scope.orgId,
        signal,
      });
    },
    onInvokeTool: ({
      tool,
      arguments: args,
      signal,
    }: {
      tool: string;
      arguments?: Record<string, unknown>;
      signal?: AbortSignal;
    }) => {
      const scope = readScope();
      if (!scope.extensionId) return Promise.reject(new Error("tool_invoke_unavailable"));
      return invokeExtensionTool(scope.extensionId, tool, args, {
        context: scope.context,
        workspaceId: scope.workspaceId,
        orgId: scope.orgId,
        signal,
      });
    },
  };
}
