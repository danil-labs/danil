/**
 * El pool de cuentas GitHub de la organización y la cuenta del workspace
 * (`/v1/credentials/github/accounts*`, `/v1/credentials/workspaces/{ws}/github`).
 * La web usa la cookie de la sesión (`capabilities().accountCredentials`); la
 * ventana, `danil_edge_fetch` con el contexto de la organización.
 */
import { edgeFetch, platformFetch } from "../../../../platform-client/src/client.ts";
import { webCredentialSource } from "../../../../platform-client/src/credentials.ts";
import { edgeTransport } from "../../../../platform-client/src/edge.ts";
import { type GithubAnswer, type GithubSource } from "../../../../platform-client/src/github.ts";
import {
  deskGithubSource,
  disconnectGithubAccount,
  getWorkspaceGithubBinding,
  listGithubAccounts,
  type PutGithubWorkspaceBinding,
  setDefaultGithubAccount,
  setWorkspaceGithubBinding,
} from "../../../../platform-client/src/github-accounts.ts";
import { capabilities } from "../../../../host/src/platform";
import { githubAccountFailure } from "../../../../ui/src/lib/github-account-failures.ts";

export type { GithubAccount, GithubAccountList, GithubWorkspaceBinding, PutGithubWorkspaceBinding } from "../../../../platform-client/src/github-accounts.ts";

declare const __DANIL_WEB_API__: { origin: string; timeoutMs: number } | undefined;

function sourceFor(context: string | null): GithubSource | null {
  if (capabilities().nativeWindow) return deskGithubSource(edgeFetch, () => context);
  const account = capabilities().accountCredentials;
  if (account) return account;
  if (typeof __DANIL_WEB_API__ !== "undefined" && __DANIL_WEB_API__) {
    return webCredentialSource(__DANIL_WEB_API__.origin, edgeTransport(__DANIL_WEB_API__, (input, init) => platformFetch(input, init)));
  }
  return null;
}

/** El valor, o un `Failure` con `detail: credentials.error.<código>` como los del motor. */
async function value<T>(context: string | null, run: (source: GithubSource) => Promise<GithubAnswer<T>>): Promise<T> {
  const source = sourceFor(context);
  if (!source) throw githubAccountFailure("route_unavailable");
  const a = await run(source);
  if (a.kind === "ok") return a.value;
  if (a.kind === "unauthorized") throw githubAccountFailure("unauthorized");
  throw githubAccountFailure(a.code ?? (a.status === null || a.status === 0 ? "offline" : `http_${a.status}`));
}

export const readGithubAccounts = (context: string | null) => value(context, listGithubAccounts);

export const makeGithubAccountDefault = (context: string | null, credentialId: string) =>
  value(context, (s) => setDefaultGithubAccount(s, credentialId));

export const removeGithubAccount = (context: string | null, credentialId: string) =>
  value(context, (s) => disconnectGithubAccount(s, credentialId));

export const readWorkspaceGithub = (context: string | null, workspaceId: string) =>
  value(context, (s) => getWorkspaceGithubBinding(s, workspaceId));

export const writeWorkspaceGithub = (context: string | null, workspaceId: string, body: PutGithubWorkspaceBinding) =>
  value(context, (s) => setWorkspaceGithubBinding(s, workspaceId, body));
