/**
 * Puente HTTP y SSE acotado para el conector visual de Danil Socials / Messaging
 * (Modalidad 1 `proxy`: cero tokens en el `<iframe>`, #398 / #400 / #401).
 *
 * Es el único punto autorizado en el front para hablar con `/v1/messaging/*`,
 * `/v1/agents/*`, `/v1/inventory/*` y `/v1/connectors/{catalog,custom,installations}/*` a través
 * del borde `/v1` de Danil.
 */
import { currentEdgeOrigin, edgeFetch, platformFetch, type EdgeMethod } from "./client.ts";
import { newIdempotencyKey } from "./idempotency.ts";

const ALLOWED_METHODS = new Set<EdgeMethod>(["GET", "POST", "PATCH", "PUT", "DELETE"]);
const ALLOWED_PREFIXES = ["/v1/messaging/", "/v1/agents/", "/v1/inventory/"] as const;
/** Conectores: lista cerrada de recursos públicos del Hub; cualquier otro (`admin`, `internal`, `billing`…) queda fuera. */
const ALLOWED_CONNECTORS_RE = /^\/v1\/connectors\/(?:catalog|custom|installations)(?:\/.*)?$/;
const ALLOWED_EXACT = new Set(["/v1/messaging", "/v1/agents", "/v1/inventory"]);
// Segunda línea de defensa, sin distinguir mayúsculas: aunque la lista cerrada crezca, admin e internal nunca pasan.
const BLOCKED_CONNECTOR_PREFIXES = ["/v1/connectors/admin", "/v1/connectors/internal"] as const;
const FORWARDED_REQUEST_HEADERS = new Set([
  "accept",
  "content-type",
  "idempotency-key",
  "last-event-id",
  "x-request-id",
]);
const NUMERIC_WORKSPACE_RE = /^[1-9][0-9]{0,18}$/;

export type PluginProxyHttpRequest = {
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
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

export type ConnectSessionAsset = {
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

/** Normaliza y valida una ruta pedida por el `<iframe>` contra la allowlist estricta. */
export function normalizePluginProxyPath(raw: string): string | null {
  if (typeof raw !== "string") return null;
  let trimmed = raw.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;
  if (trimmed.startsWith("/api/v1/")) trimmed = trimmed.slice("/api".length);
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;

  const queryIndex = trimmed.indexOf("?");
  const pathname = queryIndex >= 0 ? trimmed.slice(0, queryIndex) : trimmed;
  const search = queryIndex >= 0 ? trimmed.slice(queryIndex) : "";
  if (/%(?:2e|2f|5c)/i.test(pathname) || pathname.includes("..") || pathname.includes("\\") || pathname.includes("#")) {
    return null;
  }
  const canonical = new URL(pathname, "https://edge.invalid").pathname;
  const lower = canonical.toLowerCase();
  if (
    BLOCKED_CONNECTOR_PREFIXES.some(
      (blocked) => lower === blocked || lower.startsWith(`${blocked}/`),
    )
  ) {
    return null;
  }

  const allowed =
    ALLOWED_EXACT.has(canonical) ||
    ALLOWED_PREFIXES.some((prefix) => canonical.startsWith(prefix)) ||
    ALLOWED_CONNECTORS_RE.test(canonical);
  if (!allowed) return null;

  return `${canonical}${search}`;
}

export function normalizeProxyMethod(raw: string | undefined): EdgeMethod | null {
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

async function readCsrfToken(
  origin: string,
  fetcher: typeof fetch,
  signal?: AbortSignal,
): Promise<string | null> {
  const res = await fetcher(`${origin}/v1/identity/csrf`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    signal,
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;
  const parsed = (await res.json().catch(() => null)) as { csrf_token?: unknown } | null;
  return typeof parsed?.csrf_token === "string" && parsed.csrf_token.length > 0 && parsed.csrf_token.length <= 128
    ? parsed.csrf_token
    : null;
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
    const fetcher = deps.fetcher ?? platformFetch;
    if (method !== "GET") {
      const csrf = await readCsrfToken(origin, fetcher, request.signal).catch(() => null);
      if (csrf) headers["X-CSRF-Token"] = csrf;
    }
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
    const res = await fetcher(`${origin}${normalizedPath}`, {
      method,
      credentials: "include",
      cache: "no-store",
      redirect: "error",
      headers,
      body: serializedBody,
      signal,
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
  const idempotencyKey = Object.entries(headers).find(
    ([k]) => k.toLowerCase() === "idempotency-key",
  )?.[1];
  const reply = await deskFetch(method, normalizedPath, request.body, idempotencyKey);
  return {
    status: reply.status,
    ok: reply.status >= 200 && reply.status < 300,
    headers: reply.location ? { location: reply.location } : {},
    body: reply.body,
  };
}

/** Lee el estado actual de una sesión `cs_...` de conexión de canal. */
export async function readConnectSession(
  sessionId: string,
  options: { workspaceId?: string | null; signal?: AbortSignal } = {},
): Promise<{ ok: boolean; status: number; session: ConnectSessionState | null; problem: Record<string, unknown> | null }> {
  const safeId = encodeURIComponent(sessionId.trim());
  const reply = await executePluginProxyHttp({
    method: "GET",
    path: `/v1/messaging/connect-sessions/${safeId}`,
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
  options: { workspaceId?: string | null; idempotencyKey?: string; signal?: AbortSignal } = {},
): Promise<{ ok: boolean; status: number; session: ConnectSessionState | null; problem: Record<string, unknown> | null }> {
  const safeId = encodeURIComponent(sessionId.trim());
  const reply = await executePluginProxyHttp({
    method: "POST",
    path: `/v1/messaging/connect-sessions/${safeId}/complete`,
    headers: options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : undefined,
    body: payload,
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
  workspaceId?: string | null;
  channelId?: string | null;
  origin?: string | null;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  onStop?: (reason: SseStopReason) => void;
  retry?: Partial<SseRetryPolicy>;
  random?: () => number;
}): () => void {
  const origin = options.origin !== undefined ? options.origin : currentEdgeOrigin();
  if (!origin || options.signal?.aborted) return () => {};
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
export async function listInboxAgents(options: {
  workspaceId?: string | null;
  signal?: AbortSignal;
} = {}): Promise<InboxAgentDefinition[]> {
  if (!currentEdgeOrigin() && !hasTauriHost()) return [];
  try {
    const reply = await executePluginProxyHttp({
      method: "GET",
      path: "/v1/agents/definitions",
      workspaceId: options.workspaceId,
      signal: options.signal,
    });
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
