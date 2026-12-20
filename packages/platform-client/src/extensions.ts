/**
 * Cliente HTTP tipado para `/v1/extensions/*` (Web y Desk) con deduplicación,
 * caché local de 24 h por organización y degradación segura ante Hub caído.
 */
import { currentEdgeOrigin, edgeFetch, platformFetch, type EdgeMethod } from "./client.ts";
import { csrfRequest } from "./csrf-cache.ts";
import {
  clearCachedResolvedExtensions,
  extractResolvedChatItems,
  extractResolvedMenuItems,
  extractResolvedRailItems,
  extractResolvedViewers,
  EXTENSIONS_CHANGED_EVENT,
  ExtensionsApiError,
  isExtensionInstalledInResolved,
  isFirstPartyExtensionId,
  readCachedResolvedExtensions,
  writeCachedResolvedExtensions,
  type ExtensionInstallationCheckResult,
  type ExtensionInstallationResult,
  type ExtensionProposal,
  type ExtensionsCallOptions,
  type ExtensionsCatalogResponse,
  type ExtensionSurface,
  type ExtensionsTransportDeps,
  type InstallExtensionPayload,
  type RegisterPrivateExtensionPayload,
  type ResolvedExtensionsResponse,
  type ResolvedOrgExtensionsResult,
} from "./extensions-cache.ts";
import { authorizeUrlOf } from "./credential-providers.ts";
import {
  edgePathOf,
  extensionConnectionsOf,
  withReturnTo,
  type ExtensionConnectAction,
  type ExtensionConnection,
  type ExtensionDisconnectAction,
} from "./extension-connections.ts";
import { newIdempotencyKey } from "./idempotency.ts";
import { sharedReads } from "./shared-read.ts";

import { readCatalogPages } from "./workspaces.ts";
export * from "./extensions-cache.ts";
export * from "./extension-connections.ts";
export * from "./plugin-rail.ts";

const REQUEST_TIMEOUT_MS = 15_000;
const RESOLVED_FRESH_MS = 60_000;
const OPAQUE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const NUMERIC_WORKSPACE_RE = /^[1-9][0-9]{0,18}$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function extractErrorCode(body: unknown): string | null {
  if (!isObject(body)) return null;
  if (typeof body.code === "string" && body.code.trim()) return body.code.trim();
  if (typeof body.detail === "string" && body.detail.trim()) return body.detail.trim();
  if (isObject(body.error) && typeof body.error.code === "string" && body.error.code.trim()) {
    return body.error.code.trim();
  }
  return null;
}

async function readCsrfToken(origin: string, fetcher: typeof fetch): Promise<string> {
  const res = await fetcher(`${origin}/v1/identity/csrf`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new ExtensionsApiError(res.status, "csrf_unavailable");
  const parsed = (await res.json().catch(() => null)) as { csrf_token?: unknown } | null;
  if (typeof parsed?.csrf_token !== "string" || !parsed.csrf_token || parsed.csrf_token.length > 128) {
    throw new ExtensionsApiError(502, "invalid_csrf");
  }
  return parsed.csrf_token;
}

async function sendExtensionsRequest<T>(
  method: EdgeMethod,
  path: string,
  body: unknown,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<T> {
  const origin = deps.origin !== undefined ? deps.origin : currentEdgeOrigin();
  const idempotencyKey = method === "GET" ? undefined : newIdempotencyKey();

  if (origin) {
    const fetcher = deps.fetcher ?? platformFetch;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (typeof options.context === "string" && OPAQUE_ID_RE.test(options.context)) {
      headers["X-Danil-Session"] = options.context;
    }
    if (typeof options.workspaceId === "string" && NUMERIC_WORKSPACE_RE.test(options.workspaceId)) {
      headers["X-Danil-Workspace"] = options.workspaceId;
    }
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    let serializedBody: string | undefined;
    if (body !== undefined && method !== "GET" && method !== "DELETE") {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(body);
    }

    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const send = (csrf: string | null) =>
      fetcher(`${origin}${path}`, {
        method,
        credentials: "include",
        cache: "no-store",
        redirect: "error",
        headers: csrf ? { ...headers, "X-CSRF-Token": csrf } : headers,
        body: serializedBody,
        signal,
      });

    let res: Response;
    try {
      res =
        method === "GET"
          ? await send(null)
          : await csrfRequest<Response>({
              origin,
              load: () => readCsrfToken(origin, fetcher),
              signal: options.signal,
              optional: true,
              retryable: true,
              send,
              classify: async (outcome) => {
                if (!outcome.ok) return null;
                if (outcome.value.status !== 403) return { status: outcome.value.status, code: null };
                const problem = (await outcome.value.clone().json().catch(() => null)) as unknown;
                return { status: 403, code: extractErrorCode(problem) };
              },
            });
    } catch (error) {
      if (error instanceof ExtensionsApiError) throw error;
      if (options.signal?.aborted) throw error;
      throw new ExtensionsApiError(0, "unavailable", null, error instanceof Error ? error.message : "network_error");
    }

    const contentType = res.headers.get("content-type") ?? "";
    const parsedBody =
      res.status === 204
        ? null
        : contentType.includes("json")
          ? await res.json().catch(() => null)
          : await res.text().catch(() => null);

    if (!res.ok) throw new ExtensionsApiError(res.status, extractErrorCode(parsedBody), parsedBody);
    return parsedBody as T;
  }

  const deskFetch = deps.deskFetch ?? edgeFetch;
  const validContext =
    typeof options.context === "string" && OPAQUE_ID_RE.test(options.context) ? options.context : undefined;
  const validWorkspaceId =
    typeof options.workspaceId === "string" && NUMERIC_WORKSPACE_RE.test(options.workspaceId)
      ? options.workspaceId
      : undefined;

  let reply;
  try {
    reply = await deskFetch<T>(
      method,
      path,
      method === "GET" || method === "DELETE" ? undefined : body,
      idempotencyKey,
      validContext,
      validWorkspaceId,
    );
  } catch (error) {
    if (options.signal?.aborted) throw error;
    const detail = isObject(error)
      ? typeof error.code === "string"
        ? error.code
        : typeof error.detail === "string"
          ? error.detail
          : null
      : null;
    const status = isObject(error) && typeof error.status === "number" ? error.status : 0;
    throw new ExtensionsApiError(
      status,
      detail === "invalid_request" ? "route_unavailable" : detail ?? "unavailable",
      error,
    );
  }

  if (reply.status < 200 || reply.status >= 300) {
    throw new ExtensionsApiError(reply.status, extractErrorCode(reply.body), reply.body);
  }
  return reply.body;
}

type SharedResolvePayload = { options: ExtensionsCallOptions; deps: ExtensionsTransportDeps };
const sharedResolveContexts = new Map<string, SharedResolvePayload>();
const resolvedReads = sharedReads<ResolvedExtensionsResponse>(
  (key) => {
    const payload = sharedResolveContexts.get(key);
    if (!payload) return Promise.reject(new ExtensionsApiError(0, "unavailable"));
    return getResolvedExtensions({ ...payload.options, surface: "session" }, payload.deps).finally(() => {
      if (sharedResolveContexts.get(key) === payload) sharedResolveContexts.delete(key);
    });
  },
  { freshMs: RESOLVED_FRESH_MS },
);

export function resetExtensionsReadCache(): void {
  resolvedReads.invalidate();
  sharedResolveContexts.clear();
}

export function notifyExtensionsChanged(
  orgId?: string | null,
  deps?: Pick<ExtensionsTransportDeps, "storage">,
): void {
  resolvedReads.invalidate();
  if (orgId) clearCachedResolvedExtensions(orgId, deps);
  if (typeof window !== "undefined" && typeof CustomEvent === "function") {
    window.dispatchEvent(new CustomEvent(EXTENSIONS_CHANGED_EVENT, { detail: { orgId: orgId ?? null } }));
  }
}

export async function listExtensions(
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ExtensionsCatalogResponse> {
  const data = await sendExtensionsRequest<ExtensionsCatalogResponse>("GET", "/v1/extensions", undefined, options, deps);
  if (!isObject(data) || !Array.isArray(data.items)) {
    throw new ExtensionsApiError(502, "invalid_response", data);
  }
  return {
    organization_id: typeof data.organization_id === "string" ? data.organization_id : options.orgId ?? "",
    is_admin: Boolean(data.is_admin),
    plan: typeof data.plan === "string" ? data.plan : null,
    edition: typeof data.edition === "string" ? data.edition : null,
    items: data.items,
  };
}

export async function getResolvedExtensions(
  options: ExtensionsCallOptions & { surface?: ExtensionSurface } = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ResolvedExtensionsResponse> {
  const surface = options.surface ?? "session";
  const params = new URLSearchParams({ surface });
  if (options.workspaceId && NUMERIC_WORKSPACE_RE.test(options.workspaceId)) {
    params.set("workspace_id", options.workspaceId);
  }
  const data = await sendExtensionsRequest<ResolvedExtensionsResponse>(
    "GET",
    `/v1/extensions/resolved?${params.toString()}`,
    undefined,
    options,
    deps,
  );
  if (!isObject(data) || !isObject(data.document) || !Array.isArray(data.document.extensions)) {
    throw new ExtensionsApiError(502, "invalid_response", data);
  }
  const docOrg = typeof data.document.organization_id === "string" ? data.document.organization_id : options.orgId ?? "";
  if (docOrg && (!options.orgId || docOrg === options.orgId)) {
    const activeIds = data.document.extensions
      .filter((entry) => entry.status === "active" && typeof entry.extension === "string")
      .map((entry) => entry.extension);
    const railItems = extractResolvedRailItems(data.document);
    const viewers = extractResolvedViewers(data.document);
    const chatItems = extractResolvedChatItems(data.document);
    const menuItems = extractResolvedMenuItems(data.document);
    const expiresAtMs = typeof data.document.expires_at === "number" ? data.document.expires_at * 1000 : undefined;
    writeCachedResolvedExtensions(docOrg, activeIds, {
      now: deps.now,
      expiresAtMs,
      storage: deps && "storage" in deps ? deps.storage : undefined,
      railItems,
      viewers,
      chatItems,
      menuItems,
    });
  }
  return data;
}

export async function installExtension(
  extensionId: string,
  payload: InstallExtensionPayload = {},
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ExtensionInstallationResult> {
  const path = `/v1/extensions/${encodeURIComponent(extensionId)}/install`;
  const result = await sendExtensionsRequest<ExtensionInstallationResult>("POST", path, payload, options, deps);
  notifyExtensionsChanged(result.organization_id || options.orgId, deps);
  return result;
}

export async function removeExtension(
  extensionId: string,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ExtensionInstallationResult> {
  const path = `/v1/extensions/${encodeURIComponent(extensionId)}`;
  const result = await sendExtensionsRequest<ExtensionInstallationResult>("DELETE", path, undefined, options, deps);
  notifyExtensionsChanged(result.organization_id || options.orgId, deps);
  return result;
}

/**
 * `PUT /v1/extensions/{id}/installation/workspaces`: reemplaza en qué workspaces de la organización está
 * disponible la instalación (`null` = todos). Solo owner/admin; el Hub exige `Idempotency-Key`.
 */
export async function setExtensionInstallationWorkspaces(
  extensionId: string,
  workspaceIds: readonly string[] | null,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ExtensionInstallationResult> {
  const path = `/v1/extensions/${encodeURIComponent(extensionId)}/installation/workspaces`;
  const body = { workspace_ids: workspaceIds === null ? null : [...workspaceIds] };
  const result = await sendExtensionsRequest<ExtensionInstallationResult>("PUT", path, body, options, deps);
  notifyExtensionsChanged(result.organization_id || options.orgId, deps);
  return result;
}

/** `GET /v1/extensions/{id}/connections`: las conexiones de cuenta del plugin, resueltas por el servidor. */
export async function listExtensionConnections(
  extensionId: string,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ExtensionConnection[]> {
  const path = `/v1/extensions/${encodeURIComponent(extensionId)}/connections`;
  const data = await sendExtensionsRequest<unknown>("GET", path, undefined, options, deps);
  try {
    return extensionConnectionsOf(data, extensionId);
  } catch {
    throw new ExtensionsApiError(502, "invalid_response", data);
  }
}

/**
 * Inicia una conexión con la acción que dio el servidor y devuelve la página que hay que abrir:
 * `navigate` es la propia URL con `return_to`; `post_then_navigate` hace `POST { return_to }` y abre
 * su `authorize_url`. Nada aquí depende del proveedor.
 */
export async function startExtensionConnection(
  connect: ExtensionConnectAction,
  returnTo: string | undefined,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<string> {
  const path = edgePathOf(connect.url);
  if (!path) throw new ExtensionsApiError(502, "invalid_response");
  if (connect.kind === "navigate") {
    // Se abre en el navegador: necesita el origen del borde y la sesión del navegador (Web).
    const origin = deps.origin !== undefined ? deps.origin : currentEdgeOrigin();
    if (!origin) throw new ExtensionsApiError(0, "route_unavailable");
    return `${origin}${withReturnTo(path, returnTo)}`;
  }
  const body = await sendExtensionsRequest<unknown>("POST", path, returnTo ? { return_to: returnTo } : {}, options, deps);
  const url = authorizeUrlOf(body);
  if (!url) throw new ExtensionsApiError(502, "invalid_response", body);
  return url;
}

/** Desconecta la cuenta con la acción `disconnect` que dio el servidor. */
export async function disconnectExtensionConnection(
  disconnect: ExtensionDisconnectAction,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<void> {
  const path = edgePathOf(disconnect.url);
  if (!path) throw new ExtensionsApiError(502, "invalid_response");
  await sendExtensionsRequest<unknown>("DELETE", path, undefined, options, deps);
}

/**
 * `PUT` / `DELETE /v1/extensions/{id}/installation/agent-connection` (sin cuerpo, `Idempotency-Key`):
 * `PUT` designa la cuenta de quien llama para la cara Canal; `DELETE` la limpia. Devuelve la
 * instalación con `agent_oauth_subject`.
 */
export async function setExtensionAgentConnection(
  extensionId: string,
  designate: boolean,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ExtensionInstallationResult> {
  const path = `/v1/extensions/${encodeURIComponent(extensionId)}/installation/agent-connection`;
  const result = await sendExtensionsRequest<ExtensionInstallationResult>(designate ? "PUT" : "DELETE", path, undefined, options, deps);
  notifyExtensionsChanged(result?.organization_id || options.orgId, deps);
  return result;
}

/** Un workspace de la organización que se puede elegir en «Disponible en». */
export type ExtensionWorkspaceOption = { id: string; name: string };

/**
 * Los workspaces de la organización que ve quien administra (`GET /v1/workspaces`, paginado por
 * `readCatalogPages`), para «Disponible en». Solo filas activas de la misma organización, con ID numérico.
 */
export async function listExtensionWorkspaceOptions(
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ExtensionWorkspaceOption[]> {
  const { items, complete } = await readCatalogPages((path) =>
    sendExtensionsRequest<unknown>("GET", path, undefined, options, deps).then((body) => ({ status: 200, body })),
  );
  if (!complete && items.length === 0) throw new ExtensionsApiError(502, "workspaces_unavailable");
  const out: ExtensionWorkspaceOption[] = [];
  const seen = new Set<string>();
  for (const row of items as Record<string, unknown>[]) {
    const id = typeof row.id === "string" ? row.id : "";
    if (!NUMERIC_WORKSPACE_RE.test(id) || seen.has(id)) continue;
    if (options.orgId && typeof row.org === "string" && row.org !== options.orgId) continue;
    if (row.archived === true || row.state === "archived") continue;
    seen.add(id);
    out.push({ id, name: typeof row.name === "string" && row.name.trim() ? row.name : id });
  }
  return out;
}

export async function listExtensionProposals(
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ExtensionProposal[]> {
  const data = await sendExtensionsRequest<{ items?: ExtensionProposal[] }>(
    "GET",
    "/v1/extensions/proposals",
    undefined,
    options,
    deps,
  );
  return Array.isArray(data?.items) ? data.items : [];
}

export async function approveExtensionProposal(
  proposalId: string,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<{ proposal: ExtensionProposal; installation?: ExtensionInstallationResult }> {
  const path = `/v1/extensions/proposals/${encodeURIComponent(proposalId)}:approve`;
  const result = await sendExtensionsRequest<{ proposal: ExtensionProposal; installation?: ExtensionInstallationResult }>(
    "POST",
    path,
    {},
    options,
    deps,
  );
  notifyExtensionsChanged(result.installation?.organization_id || options.orgId, deps);
  return result;
}

export async function rejectExtensionProposal(
  proposalId: string,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<{ proposal: ExtensionProposal }> {
  const path = `/v1/extensions/proposals/${encodeURIComponent(proposalId)}:reject`;
  return sendExtensionsRequest<{ proposal: ExtensionProposal }>("POST", path, {}, options, deps);
}

export type ConnectorSecretAuthConfig =
  | { type: "bearer"; slot: string }
  | { type: "header"; header_name: string; slot: string; prefix?: string }
  | { type: "basic"; username_slot: string; password_slot: string }
  | { type: "query"; param_name: string; slot: string }
  | { type: "none" };

export type CreateConnectorSecretPayload = {
  provider: string;
  secrets: Record<string, string>;
  auth?: ConnectorSecretAuthConfig;
  allowed_hosts?: string[];
};

export type ConnectorSecretConnectionResult = {
  connection_id: string;
  provider: string;
  state: string;
  version: number;
};

/**
 * Crea y sella una conexión de secreto en `danil-credentials` vía `/v1/connectors/connections`
 * para cualquier extensión cuyo manifiesto declare `auth.kind = "secret"`.
 */
export async function createConnectorSecretConnection(
  payload: CreateConnectorSecretPayload,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ConnectorSecretConnectionResult> {
  const data = await sendExtensionsRequest<ConnectorSecretConnectionResult>(
    "POST",
    "/v1/connectors/connections",
    payload,
    options,
    deps,
  );
  if (!isObject(data) || typeof data.connection_id !== "string" || !data.connection_id) {
    throw new ExtensionsApiError(502, "invalid_response", data);
  }
  return data;
}

export async function registerPrivateExtension(
  payload: RegisterPrivateExtensionPayload,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<{ manifest: Record<string, unknown>; installation: ExtensionInstallationResult }> {
  const result = await sendExtensionsRequest<{
    manifest: Record<string, unknown>;
    installation: ExtensionInstallationResult;
  }>("POST", "/v1/extensions/private", payload, options, deps);
  notifyExtensionsChanged(result.installation?.organization_id || options.orgId, deps);
  return result;
}

export type ExtensionBridgeTokenResponse = {
  token: string;
  audience: string;
  installation_id: string;
  expires_at: number;
};

/**
 * Solicita al borde un token corto (`danil-extension+jwt`, exp <= 60 s, aud=ext:<plugin>)
 * para el puente único de plugins revisados. Nunca se persiste en disco ni storage.
 */
export async function issueExtensionBridgeToken(
  extensionId: string,
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<ExtensionBridgeTokenResponse> {
  const path = `/v1/extensions/${encodeURIComponent(extensionId)}/token`;
  const data = await sendExtensionsRequest<ExtensionBridgeTokenResponse>("POST", path, {}, options, deps);
  if (
    !isObject(data) ||
    typeof data.token !== "string" ||
    typeof data.audience !== "string" ||
    typeof data.installation_id !== "string" ||
    typeof data.expires_at !== "number"
  ) {
    throw new ExtensionsApiError(502, "invalid_response", data);
  }
  return data;
}

/**
 * Ejecuta una herramienta de un plugin instalado (`POST /v1/extensions/{id}/tools/{tool}:invoke`).
 * Usado por vistas declaradas, menús de herramientas y llamadas `danil/tool:invoke` del puente único.
 */
export async function invokeExtensionTool(
  extensionId: string,
  toolName: string,
  args: Record<string, unknown> = {},
  options: ExtensionsCallOptions = {},
  deps: ExtensionsTransportDeps = {},
): Promise<unknown> {
  const path = `/v1/extensions/${encodeURIComponent(extensionId)}/tools/${encodeURIComponent(toolName)}:invoke`;
  return sendExtensionsRequest<unknown>("POST", path, { arguments: args }, options, deps);
}

export async function resolveOrgExtensions(
  params: {
    orgId?: string | null;
    context?: string | null;
    workspaceId?: string | null;
    signal?: AbortSignal;
    force?: boolean;
  },
  deps: ExtensionsTransportDeps = {},
): Promise<ResolvedOrgExtensionsResult> {
  const key = params.context || params.orgId || "";
  sharedResolveContexts.set(key, {
    options: { context: params.context, workspaceId: params.workspaceId, orgId: params.orgId },
    deps,
  });

  try {
    const resolved = await resolvedReads.read(key, {
      fresh: Boolean(params.force),
      signal: params.signal,
    });
    const docOrg = resolved.document.organization_id || params.orgId || null;
    if (params.orgId && docOrg && docOrg !== params.orgId) {
      throw new ExtensionsApiError(502, "organization_mismatch");
    }
    const installedIds = resolved.document.extensions
      .filter((entry) => entry.status === "active" && typeof entry.extension === "string")
      .map((entry) => entry.extension);
    return {
      installedIds,
      railItems: extractResolvedRailItems(resolved.document),
      viewers: extractResolvedViewers(resolved.document),
      chatItems: extractResolvedChatItems(resolved.document),
      menuItems: extractResolvedMenuItems(resolved.document),
      source: "live",
      organization_id: docOrg,
    };
  } catch (error) {
    if (params.signal?.aborted) throw error;
    const cached = readCachedResolvedExtensions(params.orgId, deps);
    if (cached) {
      return {
        installedIds: cached.installed_ids,
        railItems: cached.rail_items ?? [],
        viewers: cached.viewers ?? [],
        chatItems: cached.chat_items ?? [],
        menuItems: cached.menu_items ?? [],
        source: "cache",
        organization_id: cached.organization_id,
      };
    }
    return {
      installedIds: [],
      railItems: [],
      viewers: [],
      chatItems: [],
      menuItems: [],
      source: "degraded",
      organization_id: params.orgId ?? null,
    };
  }
}

export async function resolveExtensionInstallation(
  params: {
    extensionId: string;
    orgId?: string | null;
    context?: string | null;
    workspaceId?: string | null;
    signal?: AbortSignal;
    force?: boolean;
  },
  deps: ExtensionsTransportDeps = {},
): Promise<ExtensionInstallationCheckResult> {
  const key = params.context || params.orgId || "";
  sharedResolveContexts.set(key, {
    options: { context: params.context, workspaceId: params.workspaceId, orgId: params.orgId },
    deps,
  });

  try {
    const resolved = await resolvedReads.read(key, {
      fresh: Boolean(params.force),
      signal: params.signal,
    });
    const docOrg = resolved.document.organization_id || params.orgId || null;
    if (params.orgId && docOrg && docOrg !== params.orgId) {
      throw new ExtensionsApiError(502, "organization_mismatch");
    }
    return {
      installed: isExtensionInstalledInResolved(resolved.document, params.extensionId),
      source: "live",
      organization_id: docOrg,
    };
  } catch (error) {
    if (params.signal?.aborted) throw error;
    const cached = readCachedResolvedExtensions(params.orgId, deps);
    if (cached) {
      return {
        installed: cached.installed_ids.includes(params.extensionId),
        source: "cache",
        organization_id: cached.organization_id,
      };
    }
    const firstParty = isFirstPartyExtensionId(params.extensionId);
    return {
      installed: firstParty,
      source: firstParty ? "degraded_first_party" : "degraded_closed",
      organization_id: params.orgId ?? null,
    };
  }
}
