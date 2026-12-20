import { type Query } from "../../../../ui/src/lib/limits";
import { accountPresentation } from "../../../../ui/src/lib/accounts.ts";

export { accountPresentation };

export function inferAuthenticated(limits?: Query): boolean | undefined {
  if (limits?.mode === "read") return true;
  if (limits?.mode === "no_account") return false;
  return undefined;
}
