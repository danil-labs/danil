export const PREVIEW_AUTH_RETURN_KEY = "danil.preview_auth_return";

const MACHINE_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TUNNEL_RE = /^tun_[a-z0-9]{4,58}$/;
const CONTROL_OR_SLASH_RE = /[\x00-\x1f\x7f\\]/;
const RETURN_TTL_MS = 10 * 60_000;

export type PreviewAuthParams = {
  machine: string;
  tunnel: string;
  next: string;
};

export function sanitizePreviewNext(raw: string | null | undefined): string {
  if (typeof raw !== "string" || !raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || CONTROL_OR_SLASH_RE.test(raw)) return "/";
  return raw.slice(0, 2048);
}

export function isPreviewAuthPath(pathname: string): boolean {
  const clean = pathname.replace(/\/+$/, "");
  return clean === "/preview-auth" || clean.endsWith("/preview-auth");
}

export function parsePreviewAuth(pathname: string, search: string): PreviewAuthParams | null {
  if (!isPreviewAuthPath(pathname)) return null;
  const query = new URLSearchParams(search);
  const machine = query.get("machine") ?? "";
  const tunnel = query.get("tunnel") ?? "";
  if (!MACHINE_RE.test(machine) || !TUNNEL_RE.test(tunnel)) return null;
  return {
    machine,
    tunnel,
    next: sanitizePreviewNext(query.get("next")),
  };
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function rememberPreviewAuthLogin(
  href: string,
  store: StorageLike | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
  now = Date.now,
) {
  if (!store) return;
  try {
    store.setItem(PREVIEW_AUTH_RETURN_KEY, JSON.stringify({ href, expires: now() + RETURN_TTL_MS }));
  } catch {
    // Ignora fallo de cuota en navegación privada.
  }
}

export function previewAuthEntry(
  loc: Pick<Location, "href" | "origin" | "pathname" | "search">,
  store: StorageLike | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
  now = Date.now,
): URL | null {
  if (isPreviewAuthPath(loc.pathname)) {
    try {
      return new URL(loc.href);
    } catch {
      return null;
    }
  }
  if (!store) return null;
  const raw = store.getItem(PREVIEW_AUTH_RETURN_KEY);
  if (!raw) return null;
  store.removeItem(PREVIEW_AUTH_RETURN_KEY);
  try {
    const parsed = JSON.parse(raw) as { href?: unknown; expires?: unknown };
    if (typeof parsed.href !== "string" || typeof parsed.expires !== "number" || parsed.expires <= now()) return null;
    const url = new URL(parsed.href, loc.origin);
    if (url.origin !== loc.origin || !isPreviewAuthPath(url.pathname)) return null;
    return url;
  } catch {
    return null;
  }
}
