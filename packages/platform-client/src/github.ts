/**
 * GitHub de la persona por organización en Danil (servicio `credentials`, contrato
 * `platform/credentials-v1`, rutas `/v1/credentials/github*` del borde): un pool de
 * cuentas por `(persona, organización)` con una predeterminada, y la cuenta de cada
 * workspace (`default`, una cuenta o `none`). Las instalaciones solo existen en las
 * cuentas legadas de la GitHub App (`app_kind: "github_app"`). La web y el teléfono
 * llaman aquí directo; la ventana pasa por los comandos del motor (`github_account_*`),
 * que devuelven el JSON de credentials tal cual, y el pool por `danil_edge_fetch`
 * (`deskGithubSource`).
 *
 * Sin APIs del DOM: `fetch` se inyecta (navegador, React Native, Node).
 */
import { bearerCall, errorCodeOf } from "./api.ts";
import type { GithubAccount, GithubAccountList, GithubWorkspaceBinding, PutGithubWorkspaceBinding } from "./generated/types.ts";
import { newIdempotencyKey } from "./idempotency.ts";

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

// ── Pool de cuentas por organización y cuenta por workspace (credentials-v1, ola 1, D1–D6) ──

export type { GithubAccount, GithubAccountList, GithubWorkspaceBinding, PutGithubWorkspaceBinding };

/** `403`: el workspace tiene `mode: "none"` (falla cerrado, D3). */
export const GITHUB_WORKSPACE_BLOCKED = "github_workspace_blocked" as const;
/** `409`: hay varias cuentas y ninguna predeterminada ni asignada al workspace. */
export const GITHUB_ACCOUNT_REQUIRED = "github_account_required" as const;

const CREDENTIAL_ID = /^crd_[a-z2-7]{26}$/;
const appKindOf = (v: unknown): GithubAccount["app_kind"] => (v === "oauth_app" ? "oauth_app" : "github_app");

function githubAccountOf(raw: unknown): GithubAccount | null {
  if (!isObj(raw)) return null;
  const id = str(raw.credential_id);
  const login = str(raw.login);
  if (!id || !CREDENTIAL_ID.test(id) || !login) return null;
  return {
    ...raw,
    credential_id: id,
    login,
    github_user_id: num(raw.github_user_id) ?? 0,
    avatar: str(raw.avatar),
    avatar_data_url: imageData(raw.avatar_data_url),
    status: str(raw.status) ?? "active",
    is_default: raw.is_default === true,
    app_kind: appKindOf(raw.app_kind),
    version: num(raw.version) ?? 0,
    created_at: str(raw.created_at) ?? "",
    updated_at: str(raw.updated_at) ?? "",
  };
}

/** `GET /v1/credentials/github/accounts`: las filas sin id o sin login se descartan; como mucho una predeterminada. */
export function githubAccountsOf(raw: unknown): GithubAccountList {
  if (!isObj(raw) || !Array.isArray(raw.accounts)) throw new Error("bad_github_accounts");
  let seenDefault = false;
  const accounts = raw.accounts.flatMap((a) => {
    const account = githubAccountOf(a);
    if (!account) return [];
    if (account.is_default && seenDefault) account.is_default = false;
    seenDefault ||= account.is_default;
    return [account];
  });
  return { accounts, github_user_connections: githubUserConnectionsOf(raw.github_user_connections) ?? null };
}

/** `GET|PUT /v1/credentials/workspaces/{ws}/github`. Un modo desconocido se lee como `none`: falla cerrado. */
export function githubWorkspaceBindingOf(raw: unknown): GithubWorkspaceBinding {
  if (!isObj(raw)) throw new Error("bad_github_workspace_binding");
  const mode = raw.mode === "default" || raw.mode === "account" ? raw.mode : "none";
  const id = str(raw.credential_id);
  const e = isObj(raw.effective) ? raw.effective : null;
  const effectiveId = e ? str(e.credential_id) : null;
  const effectiveLogin = e ? str(e.login) : null;
  return {
    mode,
    credential_id: mode === "account" && id && CREDENTIAL_ID.test(id) ? id : null,
    effective:
      e && effectiveId && effectiveLogin && mode !== "none"
        ? { ...e, credential_id: effectiveId, login: effectiveLogin, avatar_data_url: imageData(e.avatar_data_url), status: str(e.status) ?? "active", app_kind: appKindOf(e.app_kind) }
        : null,
  };
}

const ACCOUNTS = `${ROUTE}/accounts`;
const idempotent = (key: string) => ({ "Idempotency-Key": key });
const segment = (id: string) => encodeURIComponent(id);

async function keyedCall<T>(source: GithubSource, method: string, path: string, read: (body: unknown) => T, key: string, body?: unknown): Promise<GithubAnswer<T>> {
  const response = await bearerCall(source, method, path, body, idempotent(key));
  if (!response) return { kind: "failed", status: null, code: null };
  if (response.status === 401) return { kind: "unauthorized" };
  if (!response.ok) return { kind: "failed", status: response.status, code: problemCodeOf(response.json) };
  try {
    return { kind: "ok", value: read(response.json) };
  } catch {
    return { kind: "failed", status: response.status, code: "bad_response" };
  }
}

/** Las cuentas GitHub de la persona en la organización activa. */
export function listGithubAccounts(source: GithubSource) {
  return call(source, "GET", ACCOUNTS, githubAccountsOf);
}

/** Marca la predeterminada; la misma `key` en cada reintento de la misma intención. */
export function setDefaultGithubAccount(source: GithubSource, credentialId: string, key: string = newIdempotencyKey()) {
  return keyedCall(source, "PUT", `${ACCOUNTS}/${segment(credentialId)}/default`, (raw) => {
    const account = isObj(raw) ? githubAccountOf(raw.account) : null;
    if (!account) throw new Error("bad_github_account");
    return account;
  }, key);
}

/** Desconecta una cuenta del pool; sus workspaces quedan en `none` (D3). */
export function disconnectGithubAccount(source: GithubSource, credentialId: string, key: string = newIdempotencyKey()) {
  return keyedCall(source, "DELETE", `${ACCOUNTS}/${segment(credentialId)}`, () => null, key);
}

const bindingPath = (workspaceId: string) => `/v1/credentials/workspaces/${segment(workspaceId)}/github`;

export function getWorkspaceGithubBinding(source: GithubSource, workspaceId: string) {
  return call(source, "GET", bindingPath(workspaceId), githubWorkspaceBindingOf);
}

export function setWorkspaceGithubBinding(source: GithubSource, workspaceId: string, body: PutGithubWorkspaceBinding, key: string = newIdempotencyKey()) {
  return keyedCall(source, "PUT", bindingPath(workspaceId), githubWorkspaceBindingOf, key, body);
}

/** El valor del selector de un workspace: `default`, `none` o el `credential_id` de la cuenta asignada. */
export function githubWorkspaceChoice(binding: GithubWorkspaceBinding): string {
  return binding.mode === "account" ? (binding.credential_id ?? "none") : binding.mode;
}

/** El cuerpo de `PUT /v1/credentials/workspaces/{ws}/github` para un valor del selector. */
export function githubWorkspaceBody(choice: string): PutGithubWorkspaceBinding {
  return choice === "default" || choice === "none" ? { mode: choice } : { mode: "account", credential_id: choice };
}

/**
 * Si la cuenta de `login` (o la predeterminada) es de la GitHub App legada: solo entonces hay instalaciones
 * e `install_url`. Sin pool (`null`) se conserva el comportamiento anterior.
 */
export function githubHasInstallations(list: GithubAccountList | null, login: string | null): boolean {
  if (!list || list.accounts.length === 0) return true;
  const owner = list.accounts.find((a) => a.login === login) ?? list.accounts.find((a) => a.is_default);
  return owner?.app_kind !== "oauth_app";
}

/** Si en `after` apareció una cuenta que no estaba en `before`, o una dejó de pedir reconexión. */
export function githubAccountArrived(before: GithubAccount[], after: GithubAccount[]): boolean {
  const seen = new Map(before.map((a) => [a.credential_id, a.status]));
  return after.some((a) => !seen.has(a.credential_id) || (seen.get(a.credential_id) === "reauthorize" && a.status !== "reauthorize"));
}

/** El envío de Desk al borde (`edgeFetch`): el token lo pone Rust y la ruta debe estar en su lista cerrada. */
export type DeskEdgeSend = (method: DeskEdgeMethod, path: string, body?: unknown, idempotencyKey?: string, context?: string) => Promise<{ status: number; body: unknown }>;
/** `EdgeMethod` de `client.ts`, repetido aquí para que el teléfono no cargue el cliente del motor. */
type DeskEdgeMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Un origen que nunca se resuelve: en Desk la URL solo lleva la ruta hasta `danil_edge_fetch`. */
const DESK_EDGE_ENDPOINT = "https://desk-edge.invalid";

/** Desk: las rutas de GitHub por `danil_edge_fetch`. Una ruta fuera de su lista llega como `route_unavailable`. */
export function deskGithubSource(send: DeskEdgeSend, context?: () => string | null): GithubSource {
  return {
    endpoint: DESK_EDGE_ENDPOINT,
    getToken: async () => "",
    fetch: async (url, init) => {
      const { pathname, search } = new URL(url);
      const headers = init?.headers ?? {};
      const key = Object.entries(headers).find(([name]) => name.toLowerCase() === "idempotency-key")?.[1];
      try {
        const reply = await send((init?.method ?? "GET") as DeskEdgeMethod, pathname + search, init?.body === undefined ? undefined : JSON.parse(init.body), key, context?.() ?? undefined);
        return { status: reply.status, ok: reply.status >= 200 && reply.status < 300, json: async () => reply.body ?? null };
      } catch (e) {
        const code = isObj(e) && str(e.code) ? (e.code as string) : null;
        return { status: 0, ok: false, json: async () => ({ code: code === "invalid_request" ? "route_unavailable" : (code ?? "offline") }) };
      }
    },
  };
}
