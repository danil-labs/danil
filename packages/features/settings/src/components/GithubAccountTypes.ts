/**
 * GitHub en la cuenta de Danil: la conexión es de la persona y Danil refleja
 * dónde está instalada la App. La ventana habla con su motor (`github_account_*`);
 * la web, con el Worker (`web/github-account.ts`).
 */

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

export type WorkspaceAccountOf = { signed_in?: boolean };
