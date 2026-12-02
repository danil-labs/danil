import {
  completeConnectSession,
  executePluginProxyHttp,
  readConnectSession,
  type ConnectSessionState,
  type PluginProxyHttpRequest,
  type PluginProxyHttpResponse,
} from "../../../../platform-client/src/messaging-proxy";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../../session/src/workspace-context";

export type { ConnectSessionState, PluginProxyHttpRequest, PluginProxyHttpResponse };

function resolveContext(explicit?: string | null): string | null {
  return explicit ?? activeWorkspaceContext() ?? displayWorkspaceContext();
}

export function fetchConnectSessionStatus(
  sessionId: string,
  options: { context?: string | null; workspaceId?: string | null; signal?: AbortSignal } = {},
) {
  return readConnectSession(sessionId, {
    ...options,
    context: resolveContext(options.context),
  });
}

export function submitConnectSessionCompletion(
  sessionId: string,
  payload: Record<string, unknown>,
  options: { context?: string | null; workspaceId?: string | null; idempotencyKey?: string; signal?: AbortSignal } = {},
) {
  return completeConnectSession(sessionId, payload, {
    ...options,
    context: resolveContext(options.context),
  });
}

export function proxyMessagingCardHttp(request: PluginProxyHttpRequest) {
  return executePluginProxyHttp({
    ...request,
    context: resolveContext(request.context),
  });
}
