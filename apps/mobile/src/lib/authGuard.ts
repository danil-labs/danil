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

export type TaskScreenReachability = "loading" | "ready" | "missing_host";

/**
 * Classifies the body state of `/task/[host]/[workspace]/[folder]/[id]` so an
 * unreachable or stale machine never leaves the screen trapped in an empty void.
 */
export function taskScreenReachability(state: {
  machinesReady: boolean;
  hasHost: boolean;
  hasView: boolean;
}): TaskScreenReachability {
  if (state.hasView) return "ready";
  if (!state.machinesReady) return "loading";
  return state.hasHost ? "loading" : "missing_host";
}
