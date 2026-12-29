const PUBLIC_PATHS = new Set(["/signin", "/pair"]);

/** Routes reachable without an active Danil account session. */
export function isPublicMobileRoute(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return PUBLIC_PATHS.has(normalized);
}

/**
 * Decides whether the root mobile layout must redirect away from a protected route
 * (such as `/task/mch_...` after session expiration or sign-out) to `/signin`.
 */
export function authRedirectTarget(state: {
  pathname: string;
  accountReady: boolean;
  machinesReady: boolean;
  hasSession: boolean;
  bridgeOnly: boolean;
  demo: boolean;
}): "/signin" | null {
  if (state.demo || state.bridgeOnly) return null;
  if (!state.accountReady || !state.machinesReady) return null;
  if (state.hasSession) return null;
  if (isPublicMobileRoute(state.pathname)) return null;
  return "/signin";
}

/** Volver de WorkOS sin sesión antes de esto es un bucle: la entrada espera a que la persona toque. */
const AUTO_LOGIN_GAP_MS = 60_000;

/** Si la entrada abre WorkOS sin preguntar: no tras salir a propósito, ni si identity no contesta, ni dos veces seguidas. */
export function opensLoginAlone(state: { hasSession: boolean; signedOut: boolean; unavailable: boolean; lastAuto: string | null; now: number }): boolean {
  if (state.hasSession || state.signedOut || state.unavailable) return false;
  const last = Number(state.lastAuto ?? Number.NaN);
  return !(state.now - last < AUTO_LOGIN_GAP_MS);
}

export type TaskScreenFleet = "loading" | "ok" | "license" | "no_account" | "error" | "signed_out";
export type TaskScreenReachability = "loading" | "ready" | "missing_host" | "error";

/**
 * Decides whether `MachinesProvider`'s periodic read must retry.
 * Retries transient `/v1/machines` errors and—when the control plane requires the
 * `/v1/workspaces` registry (`limitToRegistry` or `taskMachine`)—also retries when
 * `/v1/workspaces` fails transiently so `registry` never stays `null` forever.
 */
export function shouldRetryMachinesRead(
  read: {
    answer: { kind: string };
    workspaces: { kind: string } | null;
    access: "organization" | "workspace" | null;
  } | null,
  requiresRegistry: boolean,
): boolean {
  if (!read || read.access !== null) return false;
  if (read.answer.kind === "unauthorized" || read.answer.kind === "license" || read.answer.kind === "no_account") return false;
  if (read.answer.kind === "error") return true;
  if (!requiresRegistry) return false;
  return read.workspaces === null || read.workspaces.kind === "error";
}

/**
 * Decides whether machine enumeration and workspace registry context are settled enough
 * for task screens and empty-fleet checks. Keeps `contextReady === false` while a
 * registry-backed plane still has `registry === null && access === null`, preventing
 * false `missing_host` flashes before active-org workspace ownership is known (SEC-3).
 */
export function isMachinesContextReady(state: {
  signedIn: boolean;
  fleet: TaskScreenFleet;
  hasFleet: boolean;
  allHostsMounted: boolean;
  requiresRegistry: boolean;
  registryLoaded: boolean;
  access: "organization" | "workspace" | null;
}): boolean {
  if (!state.signedIn) return true;
  if (state.fleet === "loading" || state.fleet === "signed_out") return false;
  if (!state.hasFleet || !state.allHostsMounted) return false;
  if (state.requiresRegistry && !state.registryLoaded && state.access === null) {
    return state.fleet === "license" || state.fleet === "no_account";
  }
  return true;
}

/**
 * Classifies the body state of `/task/[host]/[workspace]/[folder]/[id]`:
 * - `ready` once a task view is loaded (even if a subsequent send shows an error note).
 * - `error` when a resolved host failed its initial load (`hasError`) and no view exists yet.
 * - `missing_host` only after machine enumeration (`contextReady` + settled non-error fleet)
 *   confirms the machine is genuinely absent from the session.
 */
export function taskScreenReachability(state: {
  machinesReady: boolean;
  contextReady: boolean;
  fleet: TaskScreenFleet;
  hasHost: boolean;
  hasView: boolean;
  hasError?: boolean;
}): TaskScreenReachability {
  if (state.hasView) return "ready";
  if (state.hasHost) return state.hasError ? "error" : "loading";
  if (!state.machinesReady || !state.contextReady) return "loading";
  if (state.fleet === "loading" || state.fleet === "signed_out" || state.fleet === "error") return "loading";
  return "missing_host";
}

const ORIGIN_GUARD = "https://danil.invalid";

function normalizePrefix(base?: string): string {
  if (!base) return "";
  const trimmed = base.replace(/\/+$/, "");
  return trimmed === "/" ? "" : trimmed;
}

/**
 * Validates and normalizes an internal mobile deep link from `?to=` or `danil.web.return`.
 * Strips any `<base>/m` prefix, unwraps nested `?to=`, rejects external/protocol-relative
 * URLs, root `/`, and public routes (`/signin`, `/pair`).
 */
export function sanitizeMobileDeepLink(raw: string | null | undefined, mobileBase?: string, depth = 0): string | null {
  if (!raw || depth > 1) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw, ORIGIN_GUARD);
  } catch {
    return null;
  }
  if (parsed.origin !== ORIGIN_GUARD) return null;
  const nested = parsed.searchParams.get("to");
  if (nested !== null) return sanitizeMobileDeepLink(nested, mobileBase, depth + 1);
  const prefix = normalizePrefix(mobileBase);
  let innerPath = parsed.pathname;
  if (prefix && (innerPath === prefix || innerPath.startsWith(`${prefix}/`))) {
    innerPath = innerPath.slice(prefix.length) || "/";
  }
  const normalized = innerPath.replace(/\/+$/, "") || "/";
  if (normalized === "/" || isPublicMobileRoute(normalized)) return null;
  return `${innerPath}${parsed.search}${parsed.hash}`;
}

export type MobileDeepLinkAction =
  | { kind: "save"; target: string }
  | { kind: "navigate"; target: string; clearSaved: boolean };

/**
 * Coordinates `?to=` deep-link navigation and post-sign-in return restoration with `AuthGate`,
 * avoiding races with `/signin` and preserving `?to=` across WorkOS login redirects.
 */
export function resolveMobileDeepLink(state: {
  pathname: string;
  search: string;
  savedReturn: string | null;
  mobileBase?: string;
  accountReady: boolean;
  machinesReady: boolean;
  hasSession: boolean;
  bridgeOnly: boolean;
  demo: boolean;
}): MobileDeepLinkAction | null {
  const queryTarget = sanitizeMobileDeepLink(new URLSearchParams(state.search).get("to"), state.mobileBase);
  const canEnter = state.demo || state.bridgeOnly || (state.accountReady && state.machinesReady && state.hasSession);
  if (!canEnter) {
    return queryTarget ? { kind: "save", target: queryTarget } : null;
  }
  if (queryTarget) {
    return { kind: "navigate", target: queryTarget, clearSaved: true };
  }
  const normalizedPath = state.pathname.replace(/\/+$/, "") || "/";
  if (normalizedPath === "/") {
    const savedTarget = sanitizeMobileDeepLink(state.savedReturn, state.mobileBase);
    if (savedTarget) return { kind: "navigate", target: savedTarget, clearSaved: true };
  }
  return null;
}
