import type { edgeTransport } from "../../platform-client/src/edge.ts";
import * as s from "../../platform-client/src/schema.ts";

const redeemReply = s.object({ machine: s.optional(s.object({ state: s.optional(s.string()) })) });

export function webRedeemPromo(transport: ReturnType<typeof edgeTransport>) {
  return async (code: string, idempotencyKey: string) => {
    const response = await transport.mutation("workspaces/promo/redeem", {
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ code }),
    });
    return redeemReply.parse(await response.json());
  };
}
