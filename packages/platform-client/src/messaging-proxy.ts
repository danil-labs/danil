/**
 * Puente HTTP y SSE acotado para el conector visual de Danil Socials / Messaging
 * (Modalidad 1 `proxy`: cero tokens en el `<iframe>`, #398 / #400 / #401).
 *
 * Es el único punto autorizado en el front para hablar con `/v1/messaging/*`,
 * `/v1/agents/*`, `/v1/inventory/*` y `/v1/connectors/{catalog,custom,installations}/*` a través
 * del borde `/v1` de Danil.
 */
import { invoke } from "../../engine-client/src/client.ts";
import { currentEdgeOrigin, edgeFetch, platformFetch, type EdgeMethod } from "./client.ts";
import { csrfRequest } from "./csrf-cache.ts";
import { newIdempotencyKey } from "./idempotency.ts";

const ALLOWED_METHODS = new Set<EdgeMethod>(["GET", "POST", "PATCH", "PUT", "DELETE"]);
export const MESSAGING_CHANNELS_PROXY_PATH = "/v1/messaging/channels";
export const CUSTOM_CONNECTORS_PROXY_PATH = "/v1/connectors/custom";
const ALLOWED_CONNECTOR_ROOTS = new Set(["catalog", "custom", "installations"]);
const BLOCKED_SEGMENTS = new Set(["internal", "admin", "operator"]);
const BLOCKED_MESSAGING_ROOTS = new Set(["events", "widget"]);
const MAX_PATHNAME_LEN = 512;
const MAX_SEGMENTS = 16;
const MAX_SEGMENT_LEN = 128;
const MAX_QUERY_LEN = 2048;
const FORWARDED_REQUEST_HEADERS = new Set([
  "accept",
  "content-type",
  "idempotency-key",
  "last-event-id",
  "x-request-id",
]);
const NUMERIC_WORKSPACE_RE = /^[1-9][0-9]{0,18}$/;
const OPAQUE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{1,128}$/;
const QUERY_CHAR_RE = /^[A-Za-z0-9._~=&%+,:-]$/;

const DESK_ERROR_STATUS: Record<string, { status: number; title: string }> = {
  no_session: { status: 401, title: "Authentication required" },
  session_not_in_set: { status: 403, title: "Session context not allowed" },
  invalid_request: { status: 400, title: "Invalid proxy request" },
  payload_too_large: { status: 413, title: "Request payload too large" },
  not_available_yet: { status: 501, title: "Plugin proxy not available yet" },
  session_echo_mismatch: { status: 502, title: "Session context echo mismatch" },
  response_too_large: { status: 502, title: "Response payload too large" },
  unavailable: { status: 503, title: "Service temporarily unavailable" },
};

export type PluginProxyHttpRequest = {
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  context?: string | null;
  workspaceId?: string | null;
  signal?: AbortSignal;
};

export type PluginProxyHttpResponse = {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: unknown;
};

export type PluginSseEvent = {
  id: string | null;
  event: string;
  data: unknown;
  raw: string;
};

type ConnectSessionAsset = {
  id: string;
  name: string;
  category?: string | null;
};

export type ConnectSessionState = {
  id: string;
  channel_type?: string;
  status?: string;
  connect_url?: string | null;
  state?: string | null;
  expires_at?: string | null;
  channel_id?: string | null;
  channel_name?: string | null;
  publishable_key?: string | null;
  discovered_assets?: ConnectSessionAsset[];
  error_code?: string | null;
  error_message?: string | null;
};

function hexVal(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  return -1;
}

function decodeSegmentOnce(segment: string): string | null {
  if (segment.length < 1 || segment.length > MAX_SEGMENT_LEN || segment === "." || segment === "..") {
    return null;
  }
  if (!segment.includes("%")) return segment;
  let decoded = "";
  for (let i = 0; i < segment.length; ) {
    const ch = segment.charCodeAt(i);
    if (ch === 0x25) {
      if (i + 2 >= segment.length) return null;
      const hi = hexVal(segment.charCodeAt(i + 1));
      const lo = hexVal(segment.charCodeAt(i + 2));
      if (hi < 0 || lo < 0) return null;
      const byte = (hi << 4) | lo;
      if (
        byte <= 0x1f ||
        byte === 0x7f ||
        byte === 0x25 ||
        byte === 0x2f ||
        byte === 0x5c ||
        byte === 0x3f ||
        byte === 0x23
      ) {
        return null;
      }
      decoded += String.fromCharCode(byte);
      i += 3;
    } else {
      decoded += segment[i];
      i += 1;
    }
  }
  if (decoded === "." || decoded === "..") return null;
  return decoded;
}

function isValidQuery(query: string): boolean {
  if (query.length < 1 || query.length > MAX_QUERY_LEN) return false;
  for (let i = 0; i < query.length; ) {
    const ch = query[i];
    if (ch === "%") {
      if (i + 2 >= query.length) return false;
      const hi = hexVal(query.charCodeAt(i + 1));
      const lo = hexVal(query.charCodeAt(i + 2));
      if (hi < 0 || lo < 0) return false;
      const byte = (hi << 4) | lo;
      if (byte === 0x00 || byte === 0x0a || byte === 0x0d) return false;
      i += 3;
    } else if (QUERY_CHAR_RE.test(ch)) {
      i += 1;
    } else {
      return false;
    }
  }
  return true;
}

/** Normaliza y valida una ruta pedida por el `<iframe>` contra la allowlist estricta. */
export function normalizePluginProxyPath(raw: string): string | null {
  if (typeof raw !== "string") return null;
  let trimmed = raw.trim();
  if (!trimmed) return null;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || code === 0x23 || code === 0x5c) return null;
  }
  if (trimmed.startsWith("/api/v1/")) trimmed = trimmed.slice("/api".length);
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;

  const queryIndex = trimmed.indexOf("?");
  const pathname = queryIndex >= 0 ? trimmed.slice(0, queryIndex) : trimmed;
  const query = queryIndex >= 0 ? trimmed.slice(queryIndex + 1) : null;
  if (pathname.length > MAX_PATHNAME_LEN) return null;

  const rawSegments = pathname.slice(1).split("/");
  if (rawSegments.length < 2 || rawSegments.length > MAX_SEGMENTS) return null;

  const decodedLower: string[] = [];
  for (const seg of rawSegments) {
    const decoded = decodeSegmentOnce(seg);
    if (decoded === null) return null;
    decodedLower.push(decoded.toLowerCase());
  }

  if (rawSegments[0].toLowerCase() !== "v1") return null;
  const domain = rawSegments[1].toLowerCase();
  if (domain === "messaging") {
    if (decodedLower.length >= 3 && BLOCKED_MESSAGING_ROOTS.has(decodedLower[2])) return null;
  } else if (domain === "agents" || domain === "inventory" || domain === "extensions") {
    // Prefijos permitidos salvo segmentos bloqueados más abajo.
  } else if (domain === "connectors") {
    if (rawSegments.length < 3 || !ALLOWED_CONNECTOR_ROOTS.has(rawSegments[2].toLowerCase())) {
      return null;
    }
  } else {
    return null;
  }

  for (let i = 2; i < decodedLower.length; i++) {
    if (BLOCKED_SEGMENTS.has(decodedLower[i])) return null;
  }

  if (query !== null && !isValidQuery(query)) return null;

  return query !== null ? `${pathname}?${query}` : pathname;
}

/** Indica si una ruta del puente proxy apunta al dominio de Inventario. */
export function isInventoryProxyPath(raw: string): boolean {
  const normalized = normalizePluginProxyPath(raw);
  if (!normalized) return false;
  const pathname = normalized.split("?")[0]?.toLowerCase() ?? "";
  return pathname === "/v1/inventory" || pathname.startsWith("/v1/inventory/");
}

function normalizeProxyMethod(raw: string | undefined): EdgeMethod | null {
  const upper = (raw ?? "GET").trim().toUpperCase() as EdgeMethod;
  return ALLOWED_METHODS.has(upper) ? upper : null;
}

/** Filtra encabezados desde el `<iframe>`: nunca permite inyectar auth, cookies ni CSRF. */
export function sanitizeProxyHeaders(
  input: Record<string, string> | undefined,
  options: { method: EdgeMethod; workspaceId?: string | null },
): Record<string, string> {
  const out: Record<string, string> = {};
  if (input && typeof input === "object") {
    for (const [key, value] of Object.entries(input)) {
      const lower = key.toLowerCase();
      if (!FORWARDED_REQUEST_HEADERS.has(lower) || typeof value !== "string") continue;
      if (/[\r\n\0]/.test(value)) continue;
      if (lower === "idempotency-key" && !IDEMPOTENCY_KEY_RE.test(value)) continue;
      out[key] = value;
    }
  }
  const hasKey = (target: string) =>
    Object.keys(out).some((k) => k.toLowerCase() === target);

  if (!hasKey("accept")) out.Accept = "application/json";
  if (options.method !== "GET" && !hasKey("idempotency-key")) {
    out["Idempotency-Key"] = newIdempotencyKey();
  }
  if (options.workspaceId && NUMERIC_WORKSPACE_RE.test(options.workspaceId)) {
    out["X-Danil-Workspace"] = options.workspaceId;
  }
  return out;
}

function problemResponse(status: number, code: string, title: string): PluginProxyHttpResponse {
  return {
    status,
    ok: false,
    headers: { "content-type": "application/problem+json" },
    body: { status, code, title },
  };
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
  if (!res.ok) throw new Error("csrf_unavailable");
  const parsed = (await res.json().catch(() => null)) as { csrf_token?: unknown } | null;
  if (typeof parsed?.csrf_token !== "string" || !parsed.csrf_token || parsed.csrf_token.length > 128) throw new Error("invalid_csrf");
  return parsed.csrf_token;
}

/**
 * Ejecuta una petición `danil/http` desde el host hacia el borde `/v1`.
 * Usa cookie HttpOnly + CSRF en Web (`currentEdgeOrigin()`) o `danil_edge_fetch` en Desk.
 */
export async function executePluginProxyHttp(
  request: PluginProxyHttpRequest,
  deps: {
    origin?: string | null;
    fetcher?: typeof fetch;
    deskFetch?: typeof edgeFetch;
  } = {},
): Promise<PluginProxyHttpResponse> {
  const method = normalizeProxyMethod(request.method);
  if (!method) return problemResponse(405, "proxy_method_forbidden", "HTTP method not allowed");
  const normalizedPath = normalizePluginProxyPath(request.path);
  if (!normalizedPath) return problemResponse(403, "proxy_path_forbidden", "Path not allowed by plugin proxy");

  const headers = sanitizeProxyHeaders(request.headers, {
    method,
    workspaceId: request.workspaceId,
  });
  const origin = deps.origin !== undefined ? deps.origin : currentEdgeOrigin();

  if (origin) {
    // El contexto que da quien llama manda sobre el grupo activo global: tras un cambio rápido no se cruzan respuestas.
    if (typeof request.context === "string" && OPAQUE_ID_RE.test(request.context)) {
      headers["X-Danil-Session"] = request.context;
    }
    const fetcher = deps.fetcher ?? platformFetch;
    let serializedBody: BodyInit | undefined;
    if (request.body !== undefined && method !== "GET") {
      if (typeof request.body === "string") {
        serializedBody = request.body;
      } else {
        serializedBody = JSON.stringify(request.body);
        if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
          headers["Content-Type"] = "application/json";
        }
      }
    }
    const timeout = AbortSignal.timeout(30_000);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    const send = (csrf: string | null) =>
      fetcher(`${origin}${normalizedPath}`, {
        method,
        credentials: "include",
        cache: "no-store",
        redirect: "error",
        headers: csrf ? { ...headers, "X-CSRF-Token": csrf } : headers,
        body: serializedBody,
        signal,
      });
    const res =
      method === "GET"
        ? await send(null)
        : await csrfRequest<Response>({
            origin,
            load: () => readCsrfToken(origin, fetcher),
            signal: request.signal,
            optional: true,
            retryable: true,
            send,
            classify: async (o) => {
              if (!o.ok) return null;
              const status = o.value.status;
              if (status !== 403) return { status, code: null };
              const problem = (await o.value.clone().json().catch(() => null)) as { code?: unknown } | null;
              return { status, code: typeof problem?.code === "string" ? problem.code : null };
            },
          });
    const contentType = res.headers.get("content-type") ?? "";
    const parsedBody =
      res.status === 204
        ? null
        : contentType.includes("json")
          ? await res.json().catch(() => null)
          : await res.text().catch(() => "");
    const replyHeaders: Record<string, string> = {};
    for (const key of ["content-type", "x-request-id", "retry-after", "location"]) {
      const v = res.headers.get(key);
      if (v) replyHeaders[key] = v;
    }
    return { status: res.status, ok: res.ok, headers: replyHeaders, body: parsedBody };
  }

  const deskFetch = deps.deskFetch ?? edgeFetch;
  let normalizedBody: unknown;
  if (method === "GET" || method === "DELETE") {
    if (request.body !== undefined && request.body !== null && request.body !== "") {
      return problemResponse(400, "invalid_request", "Request body is not allowed for GET/DELETE");
    }
    normalizedBody = undefined;
  } else if (typeof request.body === "string") {
    if (request.body === "") {
      normalizedBody = undefined;
    } else {
      try {
        normalizedBody = JSON.parse(request.body);
      } catch {
        return problemResponse(400, "invalid_request", "Invalid JSON body");
      }
    }
  } else {
    normalizedBody = request.body;
  }

  const idempotencyKey = Object.entries(headers).find(
    ([k]) => k.toLowerCase() === "idempotency-key",
  )?.[1];
  const validContext =
    typeof request.context === "string" && OPAQUE_ID_RE.test(request.context)
      ? request.context
      : undefined;
  const validWorkspaceId =
    typeof request.workspaceId === "string" && NUMERIC_WORKSPACE_RE.test(request.workspaceId)
      ? request.workspaceId
      : undefined;

  let reply;
  try {
    reply = await deskFetch(
      method,
      normalizedPath,
      normalizedBody,
      idempotencyKey,
      validContext,
      validWorkspaceId,
    );
  } catch (err) {
    if (request.signal?.aborted) throw err;
    const errObj =
      err && typeof err === "object"
        ? (err as { detail?: unknown; retry_after_ms?: unknown })
        : null;
    const detail = typeof errObj?.detail === "string" ? errObj.detail : null;
    const mapped = detail ? DESK_ERROR_STATUS[detail] : undefined;
    if (!mapped) throw err;
    const res = problemResponse(mapped.status, detail!, mapped.title);
    if (
      typeof errObj?.retry_after_ms === "number" &&
      Number.isFinite(errObj.retry_after_ms) &&
      errObj.retry_after_ms >= 0
    ) {
      res.headers["retry-after"] = String(Math.ceil(errObj.retry_after_ms / 1000));
    }
    return res;
  }

  const replyHeaders: Record<string, string> = {};
  if (reply.body !== null && reply.body !== undefined) {
    replyHeaders["content-type"] = "application/json";
  }
  if (reply.location) replyHeaders.location = reply.location;
  if (
    typeof reply.retry_after_ms === "number" &&
    Number.isFinite(reply.retry_after_ms) &&
    reply.retry_after_ms >= 0
  ) {
    replyHeaders["retry-after"] = String(Math.ceil(reply.retry_after_ms / 1000));
  }
  return {
    status: reply.status,
    ok: reply.status >= 200 && reply.status < 300,
    headers: replyHeaders,
    body: reply.body,
  };
}

/** Una conversación, o `null` si no existe o no se puede ver; un fallo pasajero se lanza. */
export async function readConversation(id: string, scope: Pick<PluginProxyHttpRequest, "context" | "workspaceId">, deps: Parameters<typeof executePluginProxyHttp>[1] = {}): Promise<unknown> {
  const reply = await executePluginProxyHttp({ path: `/v1/messaging/conversations/${encodeURIComponent(id)}`, context: scope.context, workspaceId: scope.workspaceId }, deps);
  if (reply.status === 408 || reply.status === 429 || reply.status >= 500) throw new Error(`conversation_unavailable:${reply.status}`);
  return reply.ok ? reply.body : null;
}

/** Lee el estado actual de una sesión `cs_...` de conexión de canal. */
export async function readConnectSession(
  sessionId: string,
  options: { context?: string | null; workspaceId?: string | null; signal?: AbortSignal } = {},
): Promise<{ ok: boolean; status: number; session: ConnectSessionState | null; problem: Record<string, unknown> | null }> {
  const safeId = encodeURIComponent(sessionId.trim());
  const reply = await executePluginProxyHttp({
    method: "GET",
    path: `/v1/messaging/connect-sessions/${safeId}`,
    context: options.context,
    workspaceId: options.workspaceId,
    signal: options.signal,
  });
  const body = reply.body && typeof reply.body === "object" ? (reply.body as Record<string, unknown>) : null;
  return {
    ok: reply.ok,
    status: reply.status,
    session: reply.ok && body ? (body as unknown as ConnectSessionState) : null,
    problem: !reply.ok ? body : null,
  };
}

/** Completa una sesión `cs_...` (OAuth `code`+`state`, `page_id` de Messenger o config Web). */
export async function completeConnectSession(
  sessionId: string,
  payload: Record<string, unknown>,
  options: { context?: string | null; workspaceId?: string | null; idempotencyKey?: string; signal?: AbortSignal } = {},
): Promise<{ ok: boolean; status: number; session: ConnectSessionState | null; problem: Record<string, unknown> | null }> {
  const safeId = encodeURIComponent(sessionId.trim());
  const reply = await executePluginProxyHttp({
    method: "POST",
    path: `/v1/messaging/connect-sessions/${safeId}/complete`,
    headers: options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : undefined,
    body: payload,
    context: options.context,
    workspaceId: options.workspaceId,
    signal: options.signal,
  });
  const body = reply.body && typeof reply.body === "object" ? (reply.body as Record<string, unknown>) : null;
  const innerSession =
    body?.connect_session && typeof body.connect_session === "object"
      ? (body.connect_session as Record<string, unknown>)
      : body;
  const channel =
    body?.channel && typeof body.channel === "object" ? (body.channel as Record<string, unknown>) : null;
  const channelCfg =
    channel?.config && typeof channel.config === "object" ? (channel.config as Record<string, unknown>) : null;
  const session =
    reply.ok && innerSession
      ? ({
          ...innerSession,
          channel_name: innerSession.channel_name ?? channel?.name ?? null,
          publishable_key: innerSession.publishable_key ?? channelCfg?.publishable_key ?? null,
        } as unknown as ConnectSessionState)
      : null;
  return {
    ok: reply.ok,
    status: reply.status,
    session,
    problem: !reply.ok ? body : null,
  };
}

/** Parsea bloques SSE estándar (`id:`, `event:`, `data:`) desde un buffer incremental. */
export function parseSseChunk(
  buffer: string,
): { events: PluginSseEvent[]; rest: string } {
  const events: PluginSseEvent[] = [];
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const rest = blocks.pop() ?? "";
  for (const block of blocks) {
    if (!block.trim()) continue;
    let id: string | null = null;
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const sep = line.indexOf(":");
      const field = sep >= 0 ? line.slice(0, sep) : line;
      const rawValue = sep >= 0 ? line.slice(sep + 1) : "";
      const value = rawValue.startsWith(" ") ? rawValue.slice(1) : rawValue;
      if (field === "id") id = value;
      else if (field === "event") event = value || "message";
      else if (field === "data") dataLines.push(value);
    }
    if (dataLines.length === 0) continue;
    const raw = dataLines.join("\n");
    let data: unknown = raw;
    try {
      data = JSON.parse(raw);
    } catch {
      // Mantiene el texto crudo si no es JSON.
    }
    events.push({ id, event, data, raw });
  }
  return { events, rest };
}

/** Desenvuelve `PluginSseEvent` al `SignalEvent` plano que espera el iframe del conector. */
export function unwrapPluginSseEvent(event: PluginSseEvent): Record<string, unknown> {
  if (event.data && typeof event.data === "object" && !Array.isArray(event.data)) {
    return {
      ...(event.id ? { id: event.id } : {}),
      ...(event.data as Record<string, unknown>),
    };
  }
  return { id: event.id, type: event.event, data: event.data };
}

export type SseRetryPolicy = {
  /** Fallo de red, 5xx o stream cortado: primer espera y techo (ms). */
  baseMs: number;
  capMs: number;
  /** 404 o 501: el servicio aún no existe en este borde (regla 10). Más lento, se reintenta solo. */
  unavailableBaseMs: number;
  unavailableCapMs: number;
};

export const DEFAULT_SSE_RETRY: SseRetryPolicy = {
  baseMs: 1_000,
  capMs: 30_000,
  unavailableBaseMs: 5_000,
  unavailableCapMs: 120_000,
};

/** Por qué el stream se detuvo para siempre: solo la sesión (401) o el permiso (403). */
export type SseStopReason = { status: 401 | 403 };

/**
 * Backoff exponencial con jitter «igual» (AWS Builders' Library): la mitad fija y la otra mitad
 * al azar, con techo. Nunca menos de la mitad del escalón, nunca más que `capMs`.
 */
export function sseRetryDelayMs(attempt: number, baseMs: number, capMs: number, random: () => number = Math.random): number {
  const step = Math.min(capMs, baseMs * 2 ** Math.min(Math.max(0, attempt), 16));
  const half = step / 2;
  return Math.round(half + random() * half);
}

/**
 * Suscribe `GET /v1/messaging/events` con reconexión acotada (`Last-Event-ID`).
 *
 * - 401 o 403: se detiene y lo avisa por `onStop` (la sesión o el permiso los resuelve la persona).
 * - 404 o 501: «aún no» (regla 10): reintenta solo con backoff lento hasta que el endpoint aparece.
 * - Red, 5xx o stream cortado: reintenta con backoff exponencial y jitter; un stream que entrega eventos reinicia la cuenta.
 * - Se cancela con la función que devuelve o con `signal`; la espera pendiente se corta al instante.
 */
export function subscribeMessagingEvents(options: {
  onEvent: (event: PluginSseEvent) => void;
  context?: string | null;
  workspaceId?: string | null;
  channelId?: string | null;
  origin?: string | null;
  fetcher?: typeof fetch;
  deskListen?: (handler: (payload: unknown) => void) => Promise<() => void>;
  deskInvoke?: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
  signal?: AbortSignal;
  onStop?: (reason: SseStopReason) => void;
  retry?: Partial<SseRetryPolicy>;
  random?: () => number;
}): () => void {
  const origin = options.origin !== undefined ? options.origin : currentEdgeOrigin();
  if (options.signal?.aborted) return () => {};

  if (!origin) {
    if (!options.context || !OPAQUE_ID_RE.test(options.context) || !options.deskListen) {
      return () => {};
    }
    const deskListen = options.deskListen;
    const deskInvoke = options.deskInvoke ?? invoke;
    const validContext = options.context;
    let closed = false;
    let subscriptionId: string | null = null;
    let unlisten: (() => void) | null = null;
    const buffered: Array<Record<string, unknown>> = [];

    const cleanup = (sendClose: boolean) => {
      if (closed) return;
      closed = true;
      options.signal?.removeEventListener("abort", onAbort);
      buffered.length = 0;
      const detach = unlisten;
      unlisten = null;
      if (detach) {
        try {
          detach();
        } catch {
          // Limpieza mejor esfuerzo.
        }
      }
      if (sendClose && subscriptionId) {
        const id = subscriptionId;
        subscriptionId = null;
        void deskInvoke("danil_plugin_sse_close", { subscriptionId: id }).catch(() => {});
      } else {
        subscriptionId = null;
      }
    };

    const onAbort = () => cleanup(true);
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const handlePayload = (rawPayload: unknown) => {
      if (closed || !rawPayload || typeof rawPayload !== "object") return;
      const payload = rawPayload as Record<string, unknown>;
      if (subscriptionId === null) {
        if (buffered.length < 64) buffered.push(payload);
        return;
      }
      if (payload.subscriptionId !== subscriptionId) return;
      if (payload.kind === "event") {
        const id = typeof payload.id === "string" ? payload.id : null;
        const event = typeof payload.event === "string" && payload.event ? payload.event : "message";
        const raw =
          typeof payload.raw === "string"
            ? payload.raw
            : typeof payload.data === "string"
              ? payload.data
              : "";
        options.onEvent({ id, event, data: payload.data, raw });
        return;
      }
      if (payload.kind === "stopped") {
        const status = payload.status;
        cleanup(false);
        if (status === 401 || status === 403) {
          options.onStop?.({ status });
        }
      }
    };

    const start = async () => {
      let detach: (() => void) | null = null;
      try {
        detach = await deskListen(handlePayload);
      } catch {
        cleanup(false);
        return;
      }
      if (closed) {
        try {
          detach();
        } catch {
          // Limpieza mejor esfuerzo.
        }
        return;
      }
      unlisten = detach;

      const openArgs: Record<string, unknown> = { context: validContext };
      if (options.workspaceId && NUMERIC_WORKSPACE_RE.test(options.workspaceId)) {
        openArgs.workspaceId = options.workspaceId;
      }
      if (options.channelId && OPAQUE_ID_RE.test(options.channelId)) {
        openArgs.channelId = options.channelId;
      }

      let opened: { subscriptionId?: unknown } | null = null;
      try {
        opened = await deskInvoke<{ subscriptionId?: unknown }>("danil_plugin_sse_open", openArgs);
      } catch {
        // Incluye `not_available_yet` con motor anterior: degradación limpia sin bucle agresivo.
        cleanup(false);
        return;
      }

      const id =
        typeof opened?.subscriptionId === "string" && OPAQUE_ID_RE.test(opened.subscriptionId)
          ? opened.subscriptionId
          : null;

      if (closed) {
        if (id) {
          void deskInvoke("danil_plugin_sse_close", { subscriptionId: id }).catch(() => {});
        }
        return;
      }

      if (!id) {
        cleanup(false);
        return;
      }

      subscriptionId = id;
      const pending = buffered.splice(0, buffered.length);
      for (const item of pending) {
        if (closed) break;
        handlePayload(item);
      }
    };

    void start();
    return () => cleanup(true);
  }

  const fetcher = options.fetcher ?? platformFetch;
  const policy: SseRetryPolicy = { ...DEFAULT_SSE_RETRY, ...options.retry };
  const random = options.random ?? Math.random;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });
  let lastEventId: string | null = null;
  let attempt = 0;
  let unavailableAttempt = 0;
  const query = options.channelId ? `?channel_id=${encodeURIComponent(options.channelId)}` : "";
  const url = `${origin}/v1/messaging/events${query}`;

  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      if (controller.signal.aborted) return resolve();
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        controller.signal.removeEventListener("abort", done);
        resolve();
      }
      controller.signal.addEventListener("abort", done, { once: true });
    });

  const run = async () => {
    while (!controller.signal.aborted) {
      let delayMs: number;
      try {
        const headers: Record<string, string> = { Accept: "text/event-stream" };
        if (lastEventId) headers["Last-Event-ID"] = lastEventId;
        if (options.workspaceId && NUMERIC_WORKSPACE_RE.test(options.workspaceId)) headers["X-Danil-Workspace"] = options.workspaceId;
        const res = await fetcher(url, {
          method: "GET", credentials: "include", cache: "no-store", redirect: "error", headers, signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
          await res.body?.cancel().catch(() => {});
          if (!controller.signal.aborted) options.onStop?.({ status: res.status });
          return;
        }
        if (res.status === 404 || res.status === 501) {
          await res.body?.cancel().catch(() => {});
          attempt = 0;
          delayMs = sseRetryDelayMs(unavailableAttempt++, policy.unavailableBaseMs, policy.unavailableCapMs, random);
        } else if (!res.ok || !res.body) {
          await res.body?.cancel().catch(() => {});
          throw new Error(`SSE HTTP ${res.status}`);
        } else {
          unavailableAttempt = 0;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (!controller.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const { events, rest } = parseSseChunk(buffer);
            buffer = rest;
            // Solo un stream que entrega reinicia la cuenta: uno que abre y cierra sin eventos sigue escalando.
            if (events.length > 0) attempt = 0;
            for (const ev of events) {
              if (ev.id) lastEventId = ev.id;
              options.onEvent(ev);
            }
          }
          delayMs = sseRetryDelayMs(attempt++, policy.baseMs, policy.capMs, random);
        }
      } catch {
        if (controller.signal.aborted) return;
        delayMs = sseRetryDelayMs(attempt++, policy.baseMs, policy.capMs, random);
      }
      await wait(delayMs);
    }
  };

  void run().finally(() => options.signal?.removeEventListener("abort", onExternalAbort));
  return () => controller.abort();
}

export type InboxAgentDefinition = {
  id: string;
  name: string;
  description: string | null;
  status: "active" | "draft" | "archived";
};

function hasTauriHost(): boolean {
  return typeof window !== "undefined" && Boolean((window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

function normalizeInboxAgentStatus(raw: unknown): InboxAgentDefinition["status"] {
  if (raw === "active" || raw === "archived") return raw;
  return "draft";
}

/**
 * Lista las definiciones de Danil Agents del plugin de mensajería para el sidebar unificado.
 * Si el host o endpoint aún no está disponible (Regla 10), devuelve `[]` silenciosamente.
 */
export async function listInboxAgents(
  options: {
    context?: string | null;
    workspaceId?: string | null;
    signal?: AbortSignal;
  } = {},
  deps: {
    origin?: string | null;
    fetcher?: typeof fetch;
    deskFetch?: typeof edgeFetch;
  } = {},
): Promise<InboxAgentDefinition[]> {
  const origin = deps.origin !== undefined ? deps.origin : currentEdgeOrigin();
  if (!origin) {
    if (!options.context) return [];
    if (!deps.deskFetch && !hasTauriHost()) return [];
  }
  try {
    const reply = await executePluginProxyHttp(
      {
        method: "GET",
        path: "/v1/agents/definitions",
        context: options.context,
        workspaceId: options.workspaceId,
        signal: options.signal,
      },
      deps,
    );
    if (!reply.ok || !reply.body) return [];
    const listRaw = Array.isArray(reply.body)
      ? reply.body
      : typeof reply.body === "object" && Array.isArray((reply.body as { data?: unknown }).data)
        ? ((reply.body as { data: unknown[] }).data)
        : [];
    const out: InboxAgentDefinition[] = [];
    for (const entry of listRaw) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      const name = typeof item.name === "string" ? item.name.trim() : "";
      if (!id || !name) continue;
      const status = normalizeInboxAgentStatus(item.status);
      if (status === "archived") continue;
      out.push({
        id,
        name,
        description: typeof item.description === "string" && item.description.trim() ? item.description.trim() : null,
        status,
      });
    }
    return out;
  } catch {
    return [];
  }
}
