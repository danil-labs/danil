import { accountOrgKey } from "../../../session/src/account-add-return.ts";
import { accountReturn } from "./account-return-state.ts";
import type { ContextGroup, ContextInvoke, SessionFamily } from "./session-context-types.ts";

export async function addSessionAccount(rpc: ContextInvoke, refresh: () => Promise<void>, groups: () => ContextGroup[] | null, families: () => readonly SessionFamily[] = () => []) {
  // Volver a entrar a una familia vencida trae sus organizaciones como nuevas.
  const current = (groups() ?? []).filter((g) => !g.expired);
  const had = new Set(families().map((f) => f.family));
  const attempt = accountReturn.begin(current.map((g) => g.context_id), current.map(accountOrgKey));
  try {
    let result: { error?: string | null };
    try { result = await rpc("danil_sign_in", { mode: "add" }); }
    catch (cause) {
      const refusal = cause as { detail?: string; status?: number } | null;
      if (refusal?.detail !== "not_available_yet" && refusal?.status !== 404 && refusal?.status !== 501) throw cause;
      result = await rpc("danil_sign_in");
    }
    await refresh();
    if (result?.error) throw { detail: result.error };
    accountReturn.returned(attempt, families().filter((f) => !had.has(f.family)).map((f) => f.email));
  } catch (cause) {
    accountReturn.failed(attempt, cause);
    throw cause;
  }
}
