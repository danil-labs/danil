/**
 * Autenticación en memoria (PKCE + popup) exclusiva para el host embebido
 * (`embed.danil.ai`, iframe en Bitrix24 u otros hosts externos autorizados).
 *
 * En `app.danil.ai` y `beta.danil.ai` `isEmbedHost()` es `false` y este módulo
 * nunca se activa: el flujo estándar sigue siendo 100 % cookie HttpOnly + CSRF.
 *
 * En `embed.danil.ai`:
 * - Las cookies `SameSite=Strict` de `edge.danil.ai` no viajan en iframes
 *   cross-site (Firefox Total Cookie Protection).
 * - El inicio de sesión abre una ventana emergente a `/v1/identity/desk/authorize`
 *   con PKCE S256 y `redirect_uri=https://embed.danil.ai/auth/embed-callback`.
 * - Los tokens viven únicamente en RAM (nunca en `localStorage` ni `sessionStorage`).
 * - Los refresh tokens de `desk_bearer` son de un solo uso y rotatorios: toda
 *   renovación concurrente se serializa por una sola promesa en curso.
 */

const EMBED_HOST = "embed.danil.ai";
const EMBED_CLIENT_ID = "danil-desktop";
const CALLBACK_PATH = "/auth/embed-callback";
const MESSAGE_TYPE = "danil:embed-auth";
const POPUP_TIMEOUT_MS = 5 * 60 * 1000;
const REFRESH_MARGIN_MS = 90_000;
const MIN_REFRESH_DELAY_MS = 30_000;

export type EmbedTokens = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
};

let hostOverride: boolean | null = null;
let accessToken: string | null = null;
let refreshToken: string | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let refreshInFlight: Promise<string | null> | null = null;

/** Permite fijar el modo embebido exclusivamente en pruebas unitarias. */
export function setEmbedHostForTests(enabled: boolean | null): void {
  hostOverride = enabled;
}

/** Verdadero solo cuando la ventana corre en el host embebido `embed.danil.ai`. */
export function isEmbedHost(loc?: { hostname?: string } | null): boolean {
  if (hostOverride !== null) return hostOverride;
  const host = (loc ?? (typeof globalThis.location === "object" ? globalThis.location : null))?.hostname;
  return typeof host === "string" && host.toLowerCase() === EMBED_HOST;
}

export function getEmbedAccessToken(): string | null {
  return accessToken;
}

export function hasEmbedToken(): boolean {
  return accessToken !== null;
}

export function clearEmbedTokens(): void {
  accessToken = null;
  refreshToken = null;
  if (refreshTimer !== null) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
}

function scheduleProactiveRefresh(edgeOrigin: string, expiresInSec: number | undefined): void {
  if (refreshTimer !== null) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  if (!refreshToken) return;
  const lifetimeMs = typeof expiresInSec === "number" && Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec * 1000 : 15 * 60 * 1000;
  const delay = Math.max(MIN_REFRESH_DELAY_MS, lifetimeMs - REFRESH_MARGIN_MS);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void refreshEmbedToken(edgeOrigin);
  }, delay);
}

export function setEmbedTokens(tokens: EmbedTokens, edgeOrigin: string): void {
  accessToken = tokens.access_token;
  if (typeof tokens.refresh_token === "string" && tokens.refresh_token) {
    refreshToken = tokens.refresh_token;
  }
  scheduleProactiveRefresh(edgeOrigin, tokens.expires_in);
}

/**
 * Renueva el token `desk_bearer` de forma serializada: una sola petición en vuelo
 * para evitar revocar la familia por reutilización de refresh token de un solo uso.
 */
export function refreshEmbedToken(edgeOrigin: string, request: typeof fetch = fetch): Promise<string | null> {
  if (!refreshToken) return Promise.resolve(null);
  if (refreshInFlight) return refreshInFlight;
  const tokenToUse = refreshToken;
  refreshInFlight = (async () => {
    try {
      const response = await request(`${edgeOrigin}/v1/identity/desk/refresh`, {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          grant_type: "refresh_token",
          client_id: EMBED_CLIENT_ID,
          refresh_token: tokenToUse,
        }),
      });
      if (!response.ok) {
        if (response.status === 400 || response.status === 401) clearEmbedTokens();
        return null;
      }
      const data = (await response.json().catch(() => null)) as {
        access_token?: unknown;
        refresh_token?: unknown;
        expires_in?: unknown;
      } | null;
      if (typeof data?.access_token !== "string" || !data.access_token) {
        clearEmbedTokens();
        return null;
      }
      setEmbedTokens(
        {
          access_token: data.access_token,
          refresh_token: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
          expires_in: typeof data.expires_in === "number" ? data.expires_in : undefined,
        },
        edgeOrigin,
      );
      return accessToken;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/** Cierra la sesión `desk_bearer` en `identity` y limpia los tokens en memoria. */
export async function embedLogout(edgeOrigin: string, request: typeof fetch = fetch): Promise<void> {
  const token = accessToken;
  clearEmbedTokens();
  if (!token) return;
  try {
    await request(`${edgeOrigin}/v1/identity/desk/logout`, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });
  } catch {
    // Tokens ya borrados en RAM; un fallo de red al salir no mantiene la sesión local.
  }
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64Url(buf);
}

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return base64Url(new Uint8Array(digest));
}

/**
 * Abre la ventana emergente de login PKCE S256 (debe invocarse dentro de un gesto de clic)
 * y canjea el código de autorización por el par de tokens `desk_bearer` en memoria.
 */
export async function startEmbedPopupLogin(
  edgeOrigin: string,
  options: { organizationId?: string; prompt?: "login" | "select_account" } = {},
  request: typeof fetch = fetch,
): Promise<void> {
  if (typeof window === "undefined") throw new Error("embed_window_unavailable");
  // Abrimos el popup de forma síncrona dentro del clic para que Firefox/Chrome no lo bloqueen.
  const width = 520;
  const height = 680;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const popup = window.open(
    "about:blank",
    "danil_embed_auth",
    `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
  );
  if (!popup) throw new Error("popup_blocked");

  const state = randomToken(32);
  const verifier = randomToken(48);
  const challenge = await sha256Base64Url(verifier);
  const redirectUri = `${window.location.origin}${CALLBACK_PATH}`;

  const authUrl = new URL(`${edgeOrigin}/v1/identity/desk/authorize`);
  authUrl.searchParams.set("client_id", EMBED_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  if (options.organizationId) authUrl.searchParams.set("organization_id", options.organizationId);
  if (options.prompt) authUrl.searchParams.set("prompt", options.prompt);

  popup.location.href = authUrl.href;

  const code = await new Promise<string>((resolve, reject) => {
    let settled = false;
    let closedAt: number | null = null;
    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      clearInterval(poll);
      clearTimeout(timeout);
    };
    const finish = (ok: boolean, value: string | Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        if (!popup.closed) popup.close();
      } catch {
        // Ignora errores de cierre cross-origin.
      }
      if (ok) resolve(value as string);
      else reject(value as Error);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: unknown; state?: unknown; code?: unknown; error?: unknown } | null;
      if (!data || data.type !== MESSAGE_TYPE || data.state !== state) return;
      if (typeof data.error === "string" && data.error) {
        finish(false, new Error(data.error));
        return;
      }
      if (typeof data.code === "string" && data.code) {
        finish(true, data.code);
        return;
      }
      finish(false, new Error("callback_failed"));
    };
    window.addEventListener("message", onMessage);
    const poll = setInterval(() => {
      if (popup.closed) {
        if (closedAt === null) closedAt = Date.now();
        else if (Date.now() - closedAt > 600) finish(false, new Error("login_cancelled"));
      }
    }, 300);
    const timeout = setTimeout(() => finish(false, new Error("login_timeout")), POPUP_TIMEOUT_MS);
  });

  const exchange = await request(`${edgeOrigin}/v1/identity/desk/token`, {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: EMBED_CLIENT_ID,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    }),
  });
  if (!exchange.ok) throw new Error(`token_exchange_${exchange.status}`);
  const tokens = (await exchange.json().catch(() => null)) as {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_in?: unknown;
  } | null;
  if (typeof tokens?.access_token !== "string" || !tokens.access_token) {
    throw new Error("invalid_token_response");
  }
  setEmbedTokens(
    {
      access_token: tokens.access_token,
      refresh_token: typeof tokens.refresh_token === "string" ? tokens.refresh_token : undefined,
      expires_in: typeof tokens.expires_in === "number" ? tokens.expires_in : undefined,
    },
    edgeOrigin,
  );
}
