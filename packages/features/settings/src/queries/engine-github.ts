import { callEngine, type InvokeArgs, type InvokeOptions } from "../../../../engine-client/src/client.ts";
import { capabilities } from "../../../../host/src/platform";
export { githubAuthorizeOf, githubStatusOf } from "../../../../platform-client/src/github.ts";

export function githubAccountAuthorize<res = unknown>(args?: InvokeArgs, options?: InvokeOptions): Promise<res> {
  return callEngine<res>("github_account_authorize", args, options);
}

export function githubAccountDisconnect<res = unknown>(args?: InvokeArgs, options?: InvokeOptions): Promise<res> {
  return callEngine<res>("github_account_disconnect", args, options);
}

export function githubAccountStatus<res = unknown>(args?: InvokeArgs, options?: InvokeOptions): Promise<res> {
  return callEngine<res>("github_account_status", args, options);
}

/**
 * Desk: el motor tira su token de GitHub guardado y `git` y `gh` usan la cuenta nueva desde la siguiente orden.
 * Si el aviso falla, el cambio ya quedó guardado y el motor se entera por `credentials.changed`; la web solo tiene ese camino.
 */
export async function notifyGithubAccountChanged(workspace: string): Promise<void> {
  if (!capabilities().nativeWindow) return;
  await callEngine("github_account_changed", { id: workspace }).catch(() => {});
}
