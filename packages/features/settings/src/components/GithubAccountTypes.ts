/**
 * GitHub en la cuenta de Danil: la conexión es de la persona y Danil refleja
 * dónde está instalada la App. La ventana habla con su motor (`github_account_*`);
 * la web, con el Worker (`web/github-account.ts`).
 */

import type { GithubInstallations } from "../../../../platform-client/src/github.ts";
import type { GithubAccountCacheScope } from "../model/github-account-cache.ts";

/** `unknown`: aún comprobando; `account`: listo para pintarse en modo cuenta. */
export type GithubAccountMode = "unknown" | "account";

/** `session`: esta máquina tiene sesión de Danil para el workspace (`null` mientras se pregunta). */
export type GithubAccountState = {
  mode: GithubAccountMode;
  connected: boolean;
  reauthorize: boolean;
  session: boolean | null;
  /** Para la insignia de la cabecera: sin licencia, GitHub sin responder o esperando al navegador. */
  license?: boolean;
  unavailable?: boolean;
  waiting?: boolean;
};

/** Cada cuánto se pregunta tras abrir GitHub, y hasta cuándo. */
export const POLL_MS = 3_000;

export const POLL_FOR_MS = 10 * 60_000;

export const PLANS_URL = "https://danil.ai/planes";

export type FetchResult<T> = { ok: true; value: T; skipped?: boolean } | { ok: false; error: unknown };

export const MISSING_SESSION_CODES = new Set([
  "not_linked",
  "workspace_not_linked",
  "no_session",
  "unauthorized",
  "session_not_in_set",
]);

export function resolveScope(
  personId: string | null | undefined,
  organizationId: string | null | undefined,
): GithubAccountCacheScope | null {
  const p = personId?.trim();
  const o = organizationId?.trim();
  return p && o ? { personId: p, organizationId: o } : null;
}

export const NO_INSTALLATIONS: GithubInstallations = { installations: [], install_url: null };

export type GithubConnectionOptions = {
  /** Si la cuenta de `login` tiene instalaciones de la GitHub App (solo las legadas `github_app`). */
  wantsInstallations?: (login: string | null) => Promise<boolean>;
};
