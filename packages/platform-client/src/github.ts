/**
 * GitHub de la persona por organización en Danil (servicio `credentials`, contrato
 * `platform/credentials-v1`, rutas `/v1/credentials/github*` del borde): un pool de
 * cuentas por `(persona, organización)` con una predeterminada, y la cuenta de cada
 * workspace (`default`, una cuenta o `none`). La web y el teléfono
 * llaman aquí directo; la ventana pasa por los comandos del motor (`github_account_*`),
 * que devuelven el JSON de credentials tal cual. El pool vive en `github-accounts.ts`:
 * este módulo va en la carga inicial de la web y aquel no.
 *
 * Sin APIs del DOM: `fetch` se inyecta (navegador, React Native, Node).
 */
import { bearerCall, errorCodeOf } from "./api.ts";

/** Código de error `409` cuando la cuenta GitHub alcanzó el tope de 10 conexiones activas en Danil (D4-A). */
export const GITHUB_TOKEN_QUOTA_REACHED = "github_token_quota_reached" as const;

export type GithubUserConnections = {
  active: number;
  limit: number;
  warning: boolean;
};

/** `GET /v1/credentials/github`: plano; sin conexión, todo `null`. */
export type GithubStatus = {
  connected: boolean;
  status: "active" | "reauthorize" | null;
  login: string | null;
  avatar: string | null;
  /** La misma foto ya como `data:image/…`: la ventana no pinta imágenes remotas. */
  avatar_data: string | null;
  version: number | null;
  organization_id?: string;
  scope?: "organization";
  github_user_connections?: GithubUserConnections;
};

/** `opened`: el motor ya abrió el navegador (escritorio); el borde nunca lo dice. */
export type GithubAuthorize = { url: string; expires_at: string | null; opened: boolean };

/** La respuesta de una ruta de GitHub; `failed` conserva el `code` del problema (`github_not_connected`, `github_reauthorize`…). */
export type GithubAnswer<T> =
  | { kind: "ok"; value: T }
  | { kind: "unauthorized" }
  | { kind: "failed"; status: number | null; code: string | null };

export type GithubFetch = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>;

/** A dónde hablar y con qué token: el JWT en el teléfono; en la web, la cookie (`webCredentialSource`). */
export type GithubSource = { endpoint: string; getToken: () => Promise<string>; fetch?: GithubFetch };

export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
/** Solo una imagen incrustada (`data:image/…`); cualquier otra cosa no se pinta. */
export const imageData = (v: unknown): string | null => (typeof v === "string" && v.startsWith("data:image/") ? v : null);
export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** El `code` de `application/problem+json`; `{ error: { code } }` si viene del transporte del borde. */
export function problemCodeOf(body: unknown): string | null {
  if (isObj(body) && str(body.code)) return body.code as string;
  return errorCodeOf(body) ?? null;
}

export async function call<T>(source: GithubSource, method: string, path: string, read: (body: unknown) => T, body?: unknown): Promise<GithubAnswer<T>> {
  const response = await bearerCall(source, method, path, body);
  if (!response) return { kind: "failed", status: null, code: null };
  const { json } = response;
  const code = problemCodeOf(json);
  if (response.status === 401) return { kind: "unauthorized" };
  if (!response.ok) return { kind: "failed", status: response.status, code };
  try {
    return { kind: "ok", value: read(json) };
  } catch {
    return { kind: "failed", status: response.status, code: "bad_response" };
  }
}

export function githubUserConnectionsOf(raw: unknown): GithubUserConnections | undefined {
  if (!isObj(raw)) return undefined;
  const active = num(raw.active);
  const limit = num(raw.limit);
  if (active === null || limit === null || typeof raw.warning !== "boolean") return undefined;
  if (!Number.isInteger(active) || active < 0 || !Number.isInteger(limit) || limit < 1) return undefined;
  return { active, limit, warning: raw.warning };
}

/** `GET /v1/credentials/github` o `github_account_status`. Sin `login` no hay cuenta, diga lo que diga `connected`. */
export function githubStatusOf(raw: unknown): GithubStatus {
  if (!isObj(raw)) throw new Error("bad_github_status");
  const login = str(raw.login);
  const connected = raw.connected === true && login !== null;
  const status = raw.status === "active" || raw.status === "reauthorize" ? raw.status : null;
  const organizationId = str(raw.organization_id);
  const scope = raw.scope === "organization" ? "organization" : undefined;
  const githubUserConnections = githubUserConnectionsOf(raw.github_user_connections);
  return {
    connected,
    status: connected ? status : null,
    login,
    avatar: str(raw.avatar),
    avatar_data: connected ? imageData(raw.avatar_data_url ?? raw.avatar_data) : null,
    version: num(raw.version),
    ...(organizationId ? { organization_id: organizationId } : {}),
    ...(scope ? { scope } : {}),
    ...(githubUserConnections ? { github_user_connections: githubUserConnections } : {}),
  };
}

export function githubAuthorizeOf(raw: unknown): GithubAuthorize {
  if (!isObj(raw) || !str(raw.url)) throw new Error("bad_github_authorize");
  return { url: raw.url as string, expires_at: str(raw.expires_at), opened: raw.opened === true };
}

export const GITHUB_ROUTE = "/v1/credentials/github";

/** Si la persona tiene GitHub conectado, con qué cuenta. */
export function githubStatus(source: GithubSource) {
  return call(source, "GET", GITHUB_ROUTE, githubStatusOf);
}

/**
 * La URL de GitHub donde la persona aprueba. `returnTo` es a dónde vuelve el
 * navegador (un origen permitido por credentials); sin él, la página «ya puedes
 * cerrar esta pestaña».
 */
export function githubAuthorize(source: GithubSource, returnTo?: string) {
  return call(source, "POST", `${GITHUB_ROUTE}/authorize`, githubAuthorizeOf, returnTo ? { return_to: returnTo } : {});
}

/** La única baja: revoca los tokens emitidos y borra la conexión. */
export function disconnectGithub(source: GithubSource) {
  return call(source, "DELETE", GITHUB_ROUTE, () => null);
}
