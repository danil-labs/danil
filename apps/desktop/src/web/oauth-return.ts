import {
  extensionConnectionReturnOf,
  type ExtensionConnectionReturn,
} from "../../../../packages/platform-client/src/extension-connections.ts";

export const OAUTH_PENDING_CONTEXT_KEY = "danil.oauth.pending_context";

const CONTEXT_RE = /^[A-Za-z0-9_-]{1,128}$/;

export type OAuthReturnParams = {
  state: string | null;
  connectCode: string | null;
  error: string | null;
  errorDescription: string | null;
  /** La vuelta de la conexión de un plugin, que el servidor ya cerró (`connection_status`); `null` si no lo es. */
  connection: ExtensionConnectionReturn | null;
};

type StorageLike = Pick<Storage, "getItem" | "removeItem">;

export function isOAuthReturnPath(pathname: string): boolean {
  const clean = pathname.replace(/\/+$/, "");
  return clean === "/oauth/return" || clean.endsWith("/oauth/return");
}

export function parseOAuthReturn(pathname: string, search: string): OAuthReturnParams | null {
  if (!isOAuthReturnPath(pathname)) return null;
  const query = new URLSearchParams(search);
  const str = (key: string) => {
    const value = query.get(key)?.trim();
    return value ? value : null;
  };
  return {
    state: str("state"),
    connectCode: str("connect_code"),
    error: str("error"),
    errorDescription: str("error_description"),
    connection: extensionConnectionReturnOf(search),
  };
}

function defaultStorage(): StorageLike | undefined {
  return typeof localStorage === "undefined" ? undefined : localStorage;
}

export function readPendingOAuthContext(
  store: StorageLike | undefined = defaultStorage(),
  now: () => number = Date.now,
): string | null {
  if (!store) return null;
  let raw: string | null = null;
  try {
    raw = store.getItem(OAUTH_PENDING_CONTEXT_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { context?: unknown; expires?: unknown };
    if (
      typeof parsed.context !== "string" ||
      !CONTEXT_RE.test(parsed.context) ||
      typeof parsed.expires !== "number" ||
      parsed.expires <= now()
    ) {
      return null;
    }
    return parsed.context;
  } catch {
    return null;
  }
}

export function clearPendingOAuthContext(store: StorageLike | undefined = defaultStorage()): void {
  if (!store) return;
  try {
    store.removeItem(OAUTH_PENDING_CONTEXT_KEY);
  } catch {
    // Ignora error de almacenamiento.
  }
}
