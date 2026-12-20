/**
 * Las conexiones de cuenta de un plugin (`GET /v1/extensions/{extension_id}/connections`, `connectors-v1`):
 * una entrada por conexión `oauth_account` del manifiesto, ya resuelta por el servidor con su estado,
 * la cuenta y cómo se conecta o desconecta (`connect` / `disconnect`). El front no sabe qué ruta de
 * `credentials` corresponde a cada proveedor: usa la ruta que trae cada entrada.
 *
 * También lee los `409` que piden volver a conectar (`integration_needs_reconnect` y
 * `google_scopes_missing`), que llegan de cualquier llamada de un plugin.
 */

export type ExtensionConnectionStatus = "connected" | "needs_reconnect" | "not_connected" | "not_offered";

/** `navigate`: abrir la URL (con `return_to`). `post_then_navigate`: `POST` a la URL y abrir su `authorize_url`. */
export type ExtensionConnectAction = { kind: "navigate" | "post_then_navigate"; url: string };
export type ExtensionDisconnectAction = { method: "DELETE"; url: string };

export type ExtensionConnection = {
  id: string;
  /** Ya localizado por el servidor o `{ es, en? }`; lo resuelve quien lo pinta. */
  title: string | { es: string; en?: string } | null;
  provider: string | null;
  status: ExtensionConnectionStatus;
  account_label: string | null;
  granted_scopes: string[];
  missing_scopes: string[];
  connect: ExtensionConnectAction | null;
  disconnect: ExtensionDisconnectAction | null;
};

/** Un `409` que pide volver a conectar la cuenta de un plugin. */
export type ExtensionReconnectRequest = {
  code: "integration_needs_reconnect" | "google_scopes_missing";
  reason: string | null;
  provider: string | null;
  extension_id: string | null;
  missing_scopes: string[];
};

const STATUSES = new Set<ExtensionConnectionStatus>(["connected", "needs_reconnect", "not_connected", "not_offered"]);
const ID_RE = /^[a-z][a-z0-9_-]{0,63}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((s): s is string => typeof s === "string" && s.trim().length > 0))] : [];

/**
 * Una ruta del borde tal como la da el contrato: relativa, bajo `/v1/`, sin `//`, sin segmentos `.`/`..`
 * (tampoco codificados) y sin caracteres de control. Una URL absoluta no se acepta.
 */
export function edgePathOf(raw: unknown): string | null {
  const url = str(raw);
  if (!url || !url.startsWith("/v1/") || url.length > 2048) return null;
  if (/[\u0000-\u0020\u007f\\#]/.test(url)) return null;
  const [path] = url.split("?", 1);
  if (path.includes("//")) return null;
  const segments = path.split("/").map((seg) => {
    try {
      return decodeURIComponent(seg);
    } catch {
      return "..";
    }
  });
  return segments.some((seg) => seg === "." || seg === ".." || seg.includes("/")) ? null : url;
}

/** La etiqueta de la cuenta; algo con forma de credencial (`Bearer …`) nunca se pinta. */
function labelOf(v: unknown): string | null {
  const label = str(v);
  return label && !/^bearer\s/i.test(label) && label.length <= 254 ? label : null;
}

function titleOf(v: unknown): ExtensionConnection["title"] {
  if (typeof v === "string") return str(v);
  if (isObj(v) && str(v.es)) return { es: str(v.es)!, ...(str(v.en) ? { en: str(v.en)! } : {}) };
  return null;
}

/** `connect` solo vale si su ruta nombra a este plugin (`extension_id`), como exige el contrato. */
function connectOf(v: unknown, extensionId: string | null): ExtensionConnectAction | null {
  if (!isObj(v)) return null;
  const url = edgePathOf(v.url);
  if (!url || (v.kind !== "navigate" && v.kind !== "post_then_navigate")) return null;
  if (extensionId && new URLSearchParams(url.split("?")[1] ?? "").get("extension_id") !== extensionId) return null;
  return { kind: v.kind, url };
}

function disconnectOf(v: unknown): ExtensionDisconnectAction | null {
  if (!isObj(v)) return null;
  const url = edgePathOf(v.url);
  return url && v.method === "DELETE" ? { method: "DELETE", url } : null;
}

/**
 * El cuerpo de `GET /v1/extensions/{id}/connections` (`{ connections: [...] }`). Una entrada sin `id`
 * válido se descarta; una acción con una ruta que no cumple el contrato queda en `null` (sin botón).
 */
export function extensionConnectionsOf(raw: unknown, extensionId: string | null = null): ExtensionConnection[] {
  const items = isObj(raw) && Array.isArray(raw.connections) ? raw.connections : null;
  if (!items) throw new Error("bad_connections");
  return items.flatMap((item): ExtensionConnection[] => {
    if (!isObj(item)) return [];
    const id = str(item.id);
    if (!id || !ID_RE.test(id)) return [];
    const status = STATUSES.has(item.status as ExtensionConnectionStatus) ? (item.status as ExtensionConnectionStatus) : "not_connected";
    return [
      {
        id,
        title: titleOf(item.title),
        provider: str(item.provider),
        status,
        account_label: status === "connected" || status === "needs_reconnect" ? labelOf(item.account_label) : null,
        granted_scopes: strings(item.granted_scopes),
        missing_scopes: strings(item.missing_scopes),
        connect: status === "not_offered" ? null : connectOf(item.connect, extensionId),
        disconnect: disconnectOf(item.disconnect),
      },
    ];
  });
}

/** La ruta con `return_to` en la query (reemplaza uno previo). */
export function withReturnTo(path: string, returnTo: string | undefined): string {
  if (!returnTo) return path;
  const parsed = new URL(path, "https://edge.invalid");
  parsed.searchParams.set("return_to", returnTo);
  return `${parsed.pathname}${parsed.search}`;
}

/** El `409` de reconexión de un plugin en el cuerpo de un error (`problem`), o `null`. */
export function reconnectRequestOf(body: unknown): ExtensionReconnectRequest | null {
  if (!isObj(body)) return null;
  const nested = isObj(body.error) ? body.error : null;
  const code = str(body.code) ?? (nested ? str(nested.code) : null) ?? str(body.error);
  if (code !== "integration_needs_reconnect" && code !== "google_scopes_missing") return null;
  const src = nested && !str(body.code) ? { ...nested, ...body } : body;
  return {
    code,
    reason: str(src.reason),
    provider: str(src.provider),
    extension_id: str(src.extension_id),
    missing_scopes: strings(src.missing_scopes),
  };
}
