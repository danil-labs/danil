import { edgeIdentity, edgeTransport } from "../../platform-client/src/edge.ts";
import { z } from "zod";
import { availableDanilCredits, creditsBalanceReads } from "../../platform-client/src/treasury.ts";
import { createDanilQueryClient, type QueryClient } from "../../platform-client/src/queries.ts";
import { shareCreditsBalance } from "../../platform-client/src/organization-access.ts";
import { webGroupAccount } from "./group-account.ts";
import { webRedeemPromo } from "./group-promo.ts";
import { listWorkspaces, workspaceId } from "./platform-workspaces.ts";
import { platformFetch } from "../../platform-client/src/client.ts";

const profile = z.object({ id: z.string().startsWith("user_"), name: z.string(), email: z.unknown().optional(), workspace: workspaceId.nullable(), organizations: z.array(z.object({ id: z.string(), name: z.string(), type: z.string().nullish(), name_state: z.unknown().optional() })), active_organization_id: z.string().min(1).nullish() });
export type PlatformProfile = z.infer<typeof profile>;

/** The edge's cookie transport and its error are shared with the phone on the web (`@terminus/computers`). */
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
      return available;
    },
    clearCreditsCache: () => credits.clear(),
    workspaces: () => listWorkspaces(call),
    redeemPromo: async (code: string, key: string) => { const result = await webRedeemPromo(transport)(code, key); credits.clear(); return result; },
    logout: async () => { credits.clear(); return identity.logout(); },
  };
}

export { contextMachines } from "./context-machines.ts";
