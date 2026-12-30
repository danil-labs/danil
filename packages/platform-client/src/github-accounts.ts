/**
 * El pool de cuentas GitHub de la organización y la cuenta de cada workspace (`credentials-v1`,
 * `/v1/credentials/github/accounts*` y `/v1/credentials/workspaces/{ws}/github`). Lo cargan
 * Configuración y el teléfono; la conexión y el estado están en `github.ts`.
 */
import { bearerCall } from "./api.ts";
import type { GithubAccount as GithubAccountWire, GithubAccountList as GithubAccountListWire, GithubWorkspaceBinding, PutGithubWorkspaceBinding } from "./generated/types.ts";
import { call, GITHUB_ROUTE, type GithubAnswer, type GithubSource, githubUserConnectionsOf, imageData, isObj, num, problemCodeOf, str } from "./github.ts";
import { newIdempotencyKey } from "./idempotency.ts";

export type { GithubWorkspaceBinding, PutGithubWorkspaceBinding };

/** Campos aditivos de `accounts`; un borde que aún no los manda se lee como `null`. */
export type GithubAccount = GithubAccountWire & {
  /** La página de GitHub donde la persona da acceso a otra organización. */
  permissions_url?: string | null;
  /** Los `login` de las organizaciones que ya dieron acceso; `[]` es «ninguna», `null` es «no se sabe». */
  organizations?: string[] | null;
};
export type GithubAccountList = GithubAccountListWire & { accounts: GithubAccount[] };

/** `403`: el workspace tiene `mode: "none"` (falla cerrado, D3). */
export const GITHUB_WORKSPACE_BLOCKED = "github_workspace_blocked" as const;
/** `409`: hay varias cuentas y ninguna predeterminada ni asignada al workspace. */
export const GITHUB_ACCOUNT_REQUIRED = "github_account_required" as const;

const CREDENTIAL_ID = /^crd_[a-z2-7]{26}$/;

/** Se abre fuera de Danil, así que solo pasa una página `https` de github.com. */
function githubPageOf(v: unknown): string | null {
  const url = str(v);
  if (!url || !URL.canParse(url)) return null;
  const { protocol, host, username, password } = new URL(url);
  return protocol === "https:" && host === "github.com" && !username && !password ? url : null;
}

const organizationsOf = (v: unknown): string[] | null =>
  Array.isArray(v) ? [...new Set(v.flatMap((login) => str(login) ?? []))] : null;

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
    permissions_url: githubPageOf(raw.permissions_url),
    organizations: organizationsOf(raw.organizations),
  };
}

/** Dónde aprobar organizaciones: una sola página por OAuth App, la de la primera cuenta activa que la traiga. */
export function githubPermissionsUrl(accounts: GithubAccount[]): string | null {
  return accounts.find((a) => a.app_kind === "oauth_app" && a.status === "active" && a.permissions_url)?.permissions_url ?? null;
}

/** Las organizaciones autorizadas de una cuenta OAuth; `null` si no aplica o no se sabe. */
export function githubAuthorizedOrganizations(account: GithubAccount): string[] | null {
  return account.app_kind === "oauth_app" ? (account.organizations ?? null) : null;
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

const ACCOUNTS = `${GITHUB_ROUTE}/accounts`;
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
