import {
  completeConnectSession,
  executePluginProxyHttp,
  readConnectSession,
  type ConnectSessionState,
  type PluginProxyHttpRequest,
  type PluginProxyHttpResponse,
} from "../../../../platform-client/src/messaging-proxy";
import { allowsChannels, readPlanAccess } from "../../../../platform-client/src/organization-access";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../../session/src/workspace-context";

export type { ConnectSessionState, PluginProxyHttpRequest, PluginProxyHttpResponse };

function resolveContext(explicit?: string | null): string | null {
  return explicit ?? activeWorkspaceContext() ?? displayWorkspaceContext();
}

/** Comprueba si el plan conocido de la organización activa requiere subir a Pro+ para conectar canales. */
export async function checkChannelsUpgradeRequired(
  context?: string | null,
  signal?: AbortSignal,
): Promise<boolean> {
  const access = await readPlanAccess(resolveContext(context), null, { signal });
  return access !== null && !allowsChannels(access);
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
