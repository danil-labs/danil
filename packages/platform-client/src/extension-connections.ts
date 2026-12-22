/**
 * Las conexiones de cuenta de un plugin (`connectors-v1`): `GET /v1/extensions/{extension_id}/connections`
 * da una entrada por conexión `oauth_account` del manifiesto, resuelta por el servidor (estado, cuenta,
 * scopes, `can_connect` y `can_disconnect`). Conectar es `POST` y desconectar `DELETE` sobre
 * `/v1/extensions/{extension_id}/connections/{connection_id}`: el Hub sabe a qué ruta de `credentials`
 * va cada proveedor; el front no. Al volver del proveedor, `return_to` trae el resultado
 * (`connection_status`, `connection_error`).
 *
 * También lee el `409 integration_needs_reconnect` (con su `reason` cerrado), que puede llegar de
 * cualquier llamada de un plugin.
 */

export type ExtensionConnectionStatus = "connected" | "needs_reconnect" | "not_connected" | "not_offered";

/**
 * Lo que alguien tiene que dejar listo en el proveedor antes de «Conectar» (`connections[].prerequisite` del
 * manifiesto, también en cada conexión resuelta): una frase, un valor que copiar y una guía.
 */
export type ExtensionConnectionPrerequisite = {
  summary: { es: string; en?: string };
  copy_value: string | null;
  guide_url: { es: string; en?: string } | null;
};

export type ExtensionConnection = {
  id: string;
  /** Ya localizado por el servidor o `{ es, en? }`; lo resuelve quien lo pinta. */
  title: string | { es: string; en?: string } | null;
  provider: string | null;
  status: ExtensionConnectionStatus;
  account_label: string | null;
  granted_scopes: string[];
  missing_scopes: string[];
  /** Se puede iniciar (o rehacer) la conexión con `POST …/connections/{id}`. */
  can_connect: boolean;
  /** Hay una conexión de quien consulta que se puede quitar con `DELETE …/connections/{id}`. */
  can_disconnect: boolean;
  prerequisite: ExtensionConnectionPrerequisite | null;
};

/** La respuesta de `POST /v1/extensions/{id}/connections/{connection_id}`: la página del proveedor. */
export type ExtensionConnectStart = { authorize_url: string; expires_at: string | null };

/** El resultado que trae `return_to` al volver del proveedor. */
export type ExtensionConnectionReturn = { status: "connected" | "cancelled" | "error"; error: string | null };

/** Motivos de `409 integration_needs_reconnect` (`connectors-v1`); con `scopes_missing` llega `missing_scopes`. */
export type ExtensionReconnectReason = "agent_connection_missing" | "not_connected" | "needs_reauth" | "scopes_missing";
const RECONNECT_REASONS = new Set<string>(["agent_connection_missing", "not_connected", "needs_reauth", "scopes_missing"]);

/** Un `409 integration_needs_reconnect`: hay que volver a conectar la cuenta de un plugin. */
export type ExtensionReconnectRequest = {
  code: "integration_needs_reconnect";
  /** Motivo cerrado del contrato; `null` si no viene o no se reconoce. */
  reason: ExtensionReconnectReason | null;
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

/** Texto del contrato: ASCII imprimible sin espacios, 1..256. */
const COPY_VALUE_RE = /^[\x21-\x7e]{1,256}$/;

/** Una página `https` sin credenciales en la dirección. */
function guideOf(v: unknown): string | null {
  const url = str(v);
  if (!url || !URL.canParse(url)) return null;
  const { protocol, username, password } = new URL(url);
  return protocol === "https:" && !username && !password ? url : null;
}

/** El requisito previo de una conexión (manifiesto o conexión resuelta); sin frase no hay aviso, y lo que no cumple el contrato no se pinta. */
export function connectionPrerequisiteOf(raw: unknown): ExtensionConnectionPrerequisite | null {
  if (!isObj(raw)) return null;
  const summary = titleOf(raw.summary);
  if (!summary || typeof summary === "string") return null;
  const guide = isObj(raw.guide_url) ? raw.guide_url : {};
  const es = guideOf(guide.es);
  const en = guideOf(guide.en);
  return {
    summary,
    copy_value: typeof raw.copy_value === "string" && COPY_VALUE_RE.test(raw.copy_value) ? raw.copy_value : null,
    guide_url: es ? { es, ...(en ? { en } : {}) } : null,
  };
}

/**
 * El cuerpo de `GET /v1/extensions/{id}/connections` (`{ connections: [...] }`). Una entrada sin `id`
 * válido se descarta (su `id` va en la ruta de conectar y desconectar).
 */
export function extensionConnectionsOf(raw: unknown): ExtensionConnection[] {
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
        can_connect: status !== "not_offered" && item.can_connect === true,
        can_disconnect: item.can_disconnect === true,
        prerequisite: connectionPrerequisiteOf(item.prerequisite),
      },
    ];
  });
}

/** La respuesta de conectar; solo una página `https`. */
export function extensionConnectStartOf(raw: unknown): ExtensionConnectStart {
  const url = isObj(raw) ? str(raw.authorize_url) : null;
  if (!url || !/^https:\/\//i.test(url)) throw new Error("bad_connect");
  return { authorize_url: url, expires_at: isObj(raw) ? str(raw.expires_at) : null };
}

const RETURN_STATUSES = new Set(["connected", "cancelled", "error"]);
const CODE_RE = /^[a-z0-9_.-]{1,64}$/;

/** El resultado de la conexión en la query de `return_to`, o `null` si no viene de una conexión de plugin. */
export function extensionConnectionReturnOf(search: string): ExtensionConnectionReturn | null {
  const query = new URLSearchParams(search);
  const status = query.get("connection_status");
  if (!status || !RETURN_STATUSES.has(status)) return null;
  const error = query.get("connection_error");
  return { status: status as ExtensionConnectionReturn["status"], error: error && CODE_RE.test(error) ? error : null };
}

/** El `409` de reconexión de un plugin en el cuerpo de un error (`problem`), o `null`. */
export function reconnectRequestOf(body: unknown): ExtensionReconnectRequest | null {
  if (!isObj(body)) return null;
  const nested = isObj(body.error) ? body.error : null;
  const code = str(body.code) ?? (nested ? str(nested.code) : null) ?? str(body.error);
  if (code !== "integration_needs_reconnect") return null;
  const src = nested && !str(body.code) ? { ...nested, ...body } : body;
  return {
    code,
    reason: RECONNECT_REASONS.has(str(src.reason) ?? "") ? (str(src.reason) as ExtensionReconnectReason) : null,
    provider: str(src.provider),
    extension_id: str(src.extension_id),
    missing_scopes: strings(src.missing_scopes),
  };
}
