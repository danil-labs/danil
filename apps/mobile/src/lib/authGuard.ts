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

export type TaskScreenFleet = "loading" | "ok" | "license" | "no_account" | "error" | "signed_out";
export type TaskScreenReachability = "loading" | "ready" | "missing_host";

/**
 * Classifies the body state of `/task/[host]/[workspace]/[folder]/[id]`:
 * only reports `missing_host` after machine enumeration (`contextReady` + settled
 * non-error fleet) confirms the machine is genuinely absent from the session.
 */
export function taskScreenReachability(state: {
  machinesReady: boolean;
  contextReady: boolean;
  fleet: TaskScreenFleet;
  hasHost: boolean;
  hasView: boolean;
}): TaskScreenReachability {
  if (state.hasView) return "ready";
  if (state.hasHost) return "loading";
  if (!state.machinesReady || !state.contextReady) return "loading";
  if (state.fleet === "loading" || state.fleet === "signed_out" || state.fleet === "error") return "loading";
  return "missing_host";
}
