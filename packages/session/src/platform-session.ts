import { edgeIdentity, edgeTransport } from "../../platform-client/src/edge.ts";
import * as s from "../../platform-client/src/schema.ts";
import { danilCreditsState } from "../../ui/src/lib/tasks/credits-access.ts";
import { availableDanilCredits, creditsBalanceReads } from "../../platform-client/src/treasury.ts";
import { createDanilQueryClient, type QueryClient } from "../../platform-client/src/queries.ts";
import { shareCreditsBalance } from "../../platform-client/src/organization-access.ts";
import { webGroupAccount } from "./group-account.ts";
import { webRedeemPromo } from "./group-promo.ts";
import { listWorkspaces, workspaceId } from "./platform-workspaces.ts";
import { platformFetch } from "../../platform-client/src/client.ts";

const profile = s.object({ id: s.string({ startsWith: "user_" }), name: s.string(), email: s.optional(s.unknown()), workspace: s.nullable(workspaceId), organizations: s.array(s.object({ id: s.string(), name: s.string(), type: s.nullish(s.string()), name_state: s.optional(s.unknown()) })), active_organization_id: s.nullish(s.string({ minLength: 1 })) });
export type PlatformProfile = s.Infer<typeof profile>;

/** The edge's cookie transport and its error are shared with the phone on the web (`platform-client/src/edge.ts`). */
export { EdgeError as PlatformSessionError } from "../../platform-client/src/edge.ts";
export type { PlatformWorkspace } from "./platform-workspaces.ts";
export const platformTransport = edgeTransport;

export function platformSession(options: { origin: string; timeoutMs: number }, request: typeof fetch = platformFetch, orgOf?: (context: string) => string | null, queries: QueryClient = createDanilQueryClient()) {
  const transport = platformTransport(options, request);
  const { call } = transport;
  const identity = edgeIdentity(transport, options.origin);
  const credits = creditsBalanceReads(transport, queries, orgOf);
  // El aviso del plan (`readCreditsSplit`) lee el saldo por esta misma lectura: una por contexto en la ventana.
  shareCreditsBalance((context) => credits.read(context));
  return {
    loginUrl: identity.loginUrl,
    groupAccount: webGroupAccount(transport, credits, orgOf),
    async me() { return profile.parse(await (await call("identity/me")).json()); },
    async active() { return profile.parse(await (await call("identity/me")).json()).workspace; },
    async creditsBalance(organizationId: string | null | undefined, signal: AbortSignal, context?: string) {
      if (!organizationId || signal.aborted) return null;
      const body = context ? (await credits.read(context)).body : await (await call("credits/balance", { signal })).json();
      if (signal.aborted) return null;
      const available = availableDanilCredits(body, organizationId);
      // Una lectura sin saldo válido no se queda 30 s en la lectura compartida.
      if (available === null) credits.clear();
      return available === null ? null : { amount: available, state: danilCreditsState(body) };
    },
    clearCreditsCache: () => credits.clear(),
    workspaces: () => listWorkspaces(call),
    redeemPromo: async (code: string, key: string) => { const result = await webRedeemPromo(transport)(code, key); credits.clear(); return result; },
    logout: async () => { credits.clear(); return identity.logout(); },
  };
}

export { contextMachines } from "./context-machines.ts";
