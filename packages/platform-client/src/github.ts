/**
 * GitHub de la persona por organización en Danil (servicio `credentials`, contrato
 * `platform/credentials-v1`, rutas `/v1/credentials/github*` del borde): una conexión
 * con la GitHub App de Danil por `(persona, organización)`, sin workspace. El alcance
 * de repositorios lo dan las instalaciones de la App en GitHub. La web y el teléfono
 * llaman aquí directo; la ventana pasa por los comandos del motor (`github_account_*`),
 * que devuelven el JSON de credentials tal cual.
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

/** `GET /v1/credentials/github`: plano; sin conexión, todo `null` salvo `install_url`. */
export type GithubStatus = {
  connected: boolean;
  status: "active" | "reauthorize" | null;
  login: string | null;
  avatar: string | null;
  /** La misma foto ya como `data:image/…`: la ventana no pinta imágenes remotas. */
  avatar_data: string | null;
  version: number | null;
  install_url: string | null;
  organization_id?: string;
  scope?: "organization";
  github_user_connections?: GithubUserConnections;
};

export type GithubInstallation = {
  key: string;
  installation_id: number;
  account: { login: string; type: string | null; avatar: string | null; avatar_data: string | null };
  repository_selection: "all" | "selected" | null;
  /** La página de esa instalación en GitHub. */
  html_url: string | null;
};

export type GithubInstallations = { installations: GithubInstallation[]; install_url: string | null };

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

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
/** Solo una imagen incrustada (`data:image/…`); cualquier otra cosa no se pinta. */
const imageData = (v: unknown): string | null => (typeof v === "string" && v.startsWith("data:image/") ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** El `code` de `application/problem+json`; `{ error: { code } }` si viene del transporte del borde. */
function problemCodeOf(body: unknown): string | null {
  if (isObj(body) && str(body.code)) return body.code as string;
  return errorCodeOf(body) ?? null;
}

async function call<T>(source: GithubSource, method: string, path: string, read: (body: unknown) => T, body?: unknown): Promise<GithubAnswer<T>> {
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

/** Solo una página de GitHub se abre: lo demás se lee como ausente. */
const githubUrl = (v: unknown): string | null => {
  const url = str(v);
  return url && url.startsWith("https://github.com/") ? url : null;
};

function githubUserConnectionsOf(raw: unknown): GithubUserConnections | undefined {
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
    install_url: githubUrl(raw.install_url),
    ...(organizationId ? { organization_id: organizationId } : {}),
    ...(scope ? { scope } : {}),
    ...(githubUserConnections ? { github_user_connections: githubUserConnections } : {}),
  };
}

export function githubInstallationsOf(raw: unknown): GithubInstallations {
  if (!isObj(raw) || !Array.isArray(raw.installations)) throw new Error("bad_github_installations");
  const installations = raw.installations.flatMap((i): GithubInstallation[] => {
    if (!isObj(i) || !str(i.key) || num(i.installation_id) === null) return [];
    const account = isObj(i.account) ? i.account : {};
    const selection = i.repository_selection === "all" || i.repository_selection === "selected" ? i.repository_selection : null;
    return [
      {
        key: i.key as string,
        installation_id: i.installation_id as number,
        account: {
          login: str(account.login) ?? (i.key as string),
          type: str(account.type),
          avatar: str(account.avatar),
          avatar_data: imageData(account.avatar_data_url ?? account.avatar_data),
        },
        repository_selection: selection,
        html_url: githubUrl(i.html_url),
      },
    ];
  });
  return { installations, install_url: githubUrl(raw.install_url) };
}

export function githubAuthorizeOf(raw: unknown): GithubAuthorize {
  if (!isObj(raw) || !str(raw.url)) throw new Error("bad_github_authorize");
  return { url: raw.url as string, expires_at: str(raw.expires_at), opened: raw.opened === true };
}

const ROUTE = "/v1/credentials/github";

/** Si la persona tiene GitHub conectado, con qué cuenta. */
export function githubStatus(source: GithubSource) {
  return call(source, "GET", ROUTE, githubStatusOf);
}

/**
 * La URL de GitHub donde la persona aprueba. `returnTo` es a dónde vuelve el
 * navegador (un origen permitido por credentials); sin él, la página «ya puedes
 * cerrar esta pestaña».
 */
export function githubAuthorize(source: GithubSource, returnTo?: string) {
  return call(source, "POST", `${ROUTE}/authorize`, githubAuthorizeOf, returnTo ? { return_to: returnTo } : {});
}

/** Las cuentas y organizaciones donde está instalada la App, y dónde instalarla en otra. */
export function githubInstallations(source: GithubSource) {
  return call(source, "GET", `${ROUTE}/installations`, githubInstallationsOf);
}

/** La única baja: revoca los tokens emitidos y borra la conexión. */
export function disconnectGithub(source: GithubSource) {
  return call(source, "DELETE", ROUTE, () => null);
}
