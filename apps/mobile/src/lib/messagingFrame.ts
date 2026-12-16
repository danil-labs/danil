/**
 * El puente de Mensajería en `/m/chats` (Modalidad 1 `proxy`, cero tokens en el `<iframe>`),
 * igual que `PluginFrame` del escritorio y la web: el `<iframe>` de `messaging.danil.ai` pide
 * por `postMessage` (`danil/http`) y el teléfono llama al borde `/v1` con su cookie. La lista
 * de rutas (`/v1/messaging/*`, `/v1/agents/*`, `/v1/inventory/*` y `/v1/connectors/*`) la
 * decide `packages/platform-client/src/messaging-proxy.ts`, no esta pantalla.
 *
 * Aquí solo lo que no depende de React Native, para probarlo en Node: de qué origen viene el
 * `<iframe>`, a qué borde se llama, qué contexto recibe (organización, workspace, tema y que
 * es un teléfono) y cómo se lee cada mensaje que manda.
 */

import {
  isSafeHttpsUrl,
  parsePluginEntryTarget,
} from "../../../../packages/platform-client/src/extensions.ts";
import {
  ORG_SWITCHER_CAPABILITY,
  ORG_SWITCHER_OPEN_MESSAGE,
  type HostOrgKind,
  type HostPlanKey,
} from "../../../../packages/platform-client/src/plan-rules.ts";

export { ORG_SWITCHER_CAPABILITY, ORG_SWITCHER_OPEN_MESSAGE, type HostOrgKind, type HostPlanKey };

export const DEFAULT_MESSAGING_URL = "https://messaging.danil.ai";
export const MESSAGING_ORIGINS: ReadonlySet<string> = new Set([
  "https://messaging.danil.ai",
]);
export const DEFAULT_EDGE_ORIGIN = "https://edge.danil.ai";
/** Sin `danil:ready`, `ui/initialize` ni `load` en este tiempo, la pantalla ofrece reintentar. */
export const FRAME_TIMEOUT_MS = 20_000;
/** Lo mismo que `PluginFrame`: el conector abre el OAuth de Meta en una ventana y descarga archivos. */
export const FRAME_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads";

type Env = Record<string, string | undefined>;

/** La URL del `<iframe>`: `EXPO_PUBLIC_DANIL_MESSAGING_URL` solo si es uno de los orígenes de Danil. */
export function messagingUrl(env: Env): string {
  const raw = env.EXPO_PUBLIC_DANIL_MESSAGING_URL?.trim();
  if (!raw) return DEFAULT_MESSAGING_URL;
  try {
    const url = new URL(raw);
    if (MESSAGING_ORIGINS.has(url.origin)) return url.toString();
  } catch {
    // Una URL inválida vuelve al origen oficial.
  }
  return DEFAULT_MESSAGING_URL;
}

/** El borde al que va el proxy: el que fijó la compilación (`web-mobile.mjs`), solo `https`. */
export function messagingEdgeOrigin(env: Env): string {
  const raw = env.EXPO_PUBLIC_DANIL_EDGE_ORIGIN?.trim();
  if (!raw) return DEFAULT_EDGE_ORIGIN;
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" && !url.username && !url.password) return url.origin;
  } catch {
    // Una URL inválida vuelve al borde oficial.
  }
  return DEFAULT_EDGE_ORIGIN;
}

export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Indica si la URL solicita el módulo de inventario (insensible a mayúsculas y parámetros repetidos). */
export function requestsInventoryModule(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.searchParams.getAll("module").some((m) => m.trim().toLowerCase() === "inventory");
  } catch {
    return false;
  }
}

/**
 * Valida la URL `entry` recibida en `/m/chats?entry=...`:
 * - Solo HTTPS estándar sin credenciales, puerto no estándar ni IP literal (`isSafeHttpsUrl`).
 * - Acepta entradas declaradas en los manifiestos activos o en `MESSAGING_ORIGINS`.
 * - Bloquea `?module=inventory` (en cualquier capitalización o parámetro repetido) si `ai.danil.inventory` no está instalado.
 */
export function resolveAllowedMobileFrameUrl(input: {
  requestedEntry: string;
  fallbackUrl: string;
  manifestEntries: readonly string[];
  inventoryInstalled: boolean;
}): string {
  const raw = input.requestedEntry;
  if (!raw || !isSafeHttpsUrl(raw)) return input.fallbackUrl;
  if (requestsInventoryModule(raw) && !input.inventoryInstalled) return input.fallbackUrl;
  if (input.manifestEntries.includes(raw)) return raw;
  const target = parsePluginEntryTarget(raw);
  if (target.origin && MESSAGING_ORIGINS.has(target.origin)) return raw;
  return input.fallbackUrl;
}

/**
 * Envía un mensaje solo si la operación no se abortó y el `<iframe>` vigente sigue siendo
 * exactamente la misma ventana y el mismo origen que iniciaron la petición/suscripción.
 */
export function postIfFrameMatches(
  target: { window: { postMessage: (payload: unknown, origin: string) => void } | null; origin: string | null },
  current: { window: unknown; origin: string | null },
  signal: { aborted: boolean },
  payload: unknown,
): boolean {
  if (signal.aborted) return false;
  if (!target.window || !target.origin || target.origin === "null") return false;
  if (current.window !== target.window || current.origin !== target.origin) return false;
  target.window.postMessage(payload, target.origin);
  return true;
}

export type HostContext = {
  orgId: string | null;
  workspaceId: string | null;
  dark: boolean;
  /** Lo que mide el `<iframe>` en px; sin medir, null. */
  viewport: { width: number; height: number } | null;
  touch: boolean;
  /** Campos aditivos del contrato del puente (G4/G5): opcionales y compatibles con hosts previos. */
  orgName?: string | null;
  orgKind?: HostOrgKind | null;
  planKey?: HostPlanKey | null;
  planLabel?: string | null;
  capabilities?: readonly string[];
};

function orgContextOf(context: HostContext) {
  const orgName = context.orgName?.trim();
  const planLabel = context.planLabel?.trim();
  return {
    ...(orgName ? { orgName } : {}),
    ...(context.orgKind ? { orgKind: context.orgKind } : {}),
    ...(context.planKey ? { planKey: context.planKey } : {}),
    ...(planLabel ? { planLabel } : {}),
    ...(context.capabilities && context.capabilities.length > 0
      ? { capabilities: [...context.capabilities] }
      : {}),
  };
}

/**
 * El contexto en la forma de MCP Apps (`hostContext`): `platform: "mobile"` y `viewport` le
 * dicen al `<iframe>` que use su diseño de teléfono. Todo campo nuevo es opcional para él.
 */
/** Lo que describe al teléfono; igual en `danil:context` y en `hostContext`, para que nunca parpadee. */
function deviceOf(context: HostContext) {
  return {
    platform: "mobile" as const,
    ...(context.viewport ? { viewport: context.viewport } : {}),
    // El `<iframe>` no recibe `env(safe-area-inset-*)`: el teléfono ya reserva arriba y abajo.
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    deviceCapabilities: { touch: context.touch, hover: !context.touch },
  };
}

export function hostContextOf(context: HostContext) {
  return {
    theme: context.dark ? "dark" : "light",
    orgId: context.orgId,
    workspaceId: context.workspaceId,
    displayMode: "fullscreen" as const,
    ...orgContextOf(context),
    ...deviceOf(context),
  };
}

/** `danil:context` de Modalidad 1, con las mismas claves que manda `PluginFrame` y la señal de teléfono. */
export function contextMessage(context: HostContext) {
  return {
    type: "danil:context",
    mode: "proxy",
    orgId: context.orgId,
    workspaceId: context.workspaceId,
    theme: context.dark ? "dark" : "light",
    ...orgContextOf(context),
    ...deviceOf(context),
  };
}

export function hostContextChanged(context: HostContext) {
  return { jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params: hostContextOf(context) };
}

export function initializeResult(id: unknown, context: HostContext, options: { proxyHttp?: boolean } = {}) {
  return {
    jsonrpc: "2.0",
    id,
    result: {
      protocolVersion: "2025-11-25",
      hostInfo: { name: "Danil Mobile Web", version: "1.0.0" },
      hostCapabilities: { openLinks: {}, downloadFile: {}, proxyHttp: options.proxyHttp ?? true },
      hostContext: hostContextOf(context),
    },
  };
}

export type ProxyParams = {
  method: string;
  path: string;
  headers: Record<string, string> | undefined;
  body: unknown;
};

export type FrameMessage =
  | { kind: "ready" }
  | { kind: "initialize"; id: unknown }
  | { kind: "http"; id: unknown; params: ProxyParams }
  | { kind: "open"; url: string }
  | { kind: "open_org_switcher"; id?: unknown }
  | { kind: "ignored" };

function proxyParamsOf(raw: unknown): ProxyParams {
  const params = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const headers =
    params.headers && typeof params.headers === "object" && !Array.isArray(params.headers)
      ? Object.fromEntries(
          Object.entries(params.headers as Record<string, unknown>).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )
      : undefined;
  return {
    method: typeof params.method === "string" ? params.method : "GET",
    path: typeof params.path === "string" ? params.path : "",
    headers,
    body: params.body,
  };
}

/** Solo `https`: un enlace o una descarga del `<iframe>` nunca abre `javascript:`, `data:` ni `http:`. */
export function safeLink(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Lee un mensaje del `<iframe>`. Lo que no viene de su ventana y de su origen exacto se ignora,
 * igual que lo que no es del protocolo.
 */
export function readFrameMessage(
  event: { origin: string; source: unknown; data: unknown },
  frame: { origin: string | null; window: unknown },
): FrameMessage {
  if (!frame.origin || frame.origin === "null" || !frame.window || event.origin !== frame.origin || event.source !== frame.window) {
    return { kind: "ignored" };
  }
  const msg = event.data;
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return { kind: "ignored" };
  const data = msg as Record<string, unknown>;
  if (data.type === "danil:ready") return { kind: "ready" };
  if (data.method === "ui/initialize") return { kind: "initialize", id: data.id };
  if (data.method === "danil/http" && data.id !== undefined) {
    return { kind: "http", id: data.id, params: proxyParamsOf(data.params) };
  }
  if (data.method === "ui/open-link" || data.method === "ui/download") {
    const url = safeLink((data.params as { url?: unknown } | undefined)?.url);
    return url ? { kind: "open", url } : { kind: "ignored" };
  }
  if (data.jsonrpc === "2.0" && data.method === ORG_SWITCHER_OPEN_MESSAGE) {
    return data.id !== undefined
      ? { kind: "open_org_switcher", id: data.id }
      : { kind: "open_org_switcher" };
  }
  return { kind: "ignored" };
}

/** La respuesta a un `danil/http` que no llegó al borde: el `<iframe>` nunca se queda esperando. */
export function proxyError(id: unknown, error: unknown, cancelled: boolean) {
  return {
    jsonrpc: "2.0",
    id,
    error: {
      code: cancelled ? -32001 : -32000,
      message: cancelled ? "request_cancelled" : error instanceof Error && error.message ? error.message : "proxy_request_failed",
    },
  };
}

export type FrameState = "choose_workspace" | "offline" | "loading" | "ready" | "timeout";

/**
 * Qué enseña la pantalla. Sin workspace (y ya sin cargar la lista) no hay a quién preguntar: se
 * pide elegir uno. Sin red, se dice y se reintenta sola al volver.
 */
export function frameState(input: {
  orgId: string | null;
  workspaceId: string | null;
  workspacesLoading: boolean;
  online: boolean;
  loaded: boolean;
  timedOut: boolean;
}): FrameState {
  // Nunca se abre el `<iframe>` con `workspaceId: null`: sin workspace (y ya sin cargar) se pide elegir uno.
  if (!input.workspaceId) return input.workspacesLoading ? "loading" : "choose_workspace";
  if (!input.online) return "offline";
  if (input.loaded) return "ready";
  if (input.timedOut) return "timeout";
  return "loading";
}
