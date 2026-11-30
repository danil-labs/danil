import type { billingV2 } from "../../platform-client/src/treasury.ts";
import { billingFingerprint, bindCreationCheckout, creationKey } from "./billing-v2-idempotency.ts";
import { waitForPaymentUrl } from "./billing-v2-return.ts";
import { rememberOrganizationNaming } from "./organization-naming.ts";

type Api = Pick<ReturnType<typeof billingV2>, "checkout" | "createOrganization" | "checkoutStatus">;
type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Lo que eligió la persona en «Crear workspace». Pro es su workspace personal: se contrata sobre su organización
 * personal (`intent: "upgrade"`). Team es una organización de equipo nueva (D-P15, `intent: "new_organization"`)
 * que se compra con un nombre provisional: el real se pide después de pagar (regla 5). `variant: "business"` solo
 * si eligió Business en «Elige tu tipo».
 */
export type WorkspacePlan = { plan: "pro" } | { plan: "team"; variant?: string };

export type WorkspaceCheckoutInput = {
  choice: WorkspacePlan;
  version: number;
  /** Código promocional tal cual lo escribió la persona; vacío no se manda. */
  promotion?: string;
  /** La de `BillingPlan` (`${perfil}:${organización}`): Pro reutiliza su llave de idempotencia si la compra viene de `/billing`. */
  context: string;
  storage: Storage;
  signal: AbortSignal;
  preparing: () => void;
  /** Por defecto `rememberOrganizationNaming` (localStorage); las pruebas lo sustituyen. */
  naming?: (checkoutId: string) => void;
};

/**
 * Crea el checkout de Stripe del plan elegido y espera su URL de pago. Mismas llamadas, llaves y espera que
 * `BillingPlan` (`upgrade` y `create`) y `NewOrganizationCheckout`; el error se propaga tal cual para que la
 * vista lo traduzca con `billingErrorMessage`.
 */
export async function startWorkspaceCheckout(api: Api, input: WorkspaceCheckoutInput): Promise<{ url: string; checkoutId: string }> {
  const { choice, version, storage, signal } = input;
  const code = input.promotion?.trim() || undefined;
  signal.throwIfAborted();
  if (choice.plan === "pro") {
    // La misma llave que `BillingPlan.upgrade`: `danil.billing.<contexto>.key.checkout:upgrade:<versión>:pro[:<huella del código>]`.
    const action = `checkout:upgrade:${version}:pro${code ? `:${await billingFingerprint(code)}` : ""}`;
    const storageKey = `danil.billing.${input.context}.key.${action}`;
    const key = storage.getItem(storageKey) ?? crypto.randomUUID();
    storage.setItem(storageKey, key);
    signal.throwIfAborted();
    const created = await api.checkout("pro", version, key, undefined, code);
    const url = await waitForPaymentUrl(created, () => api.checkoutStatus(created.checkout_id, signal), signal, input.preparing);
    storage.removeItem(storageKey);
    return { url, checkoutId: created.checkout_id };
  }
  // Sin nombre: treasury pone el provisional (regla 5). La llave de creación no depende de él.
  const key = await creationKey(storage, choice.variant ?? "team", version, "", code);
  signal.throwIfAborted();
  const created = await api.createOrganization("team", version, undefined, key, choice.variant, code);
  bindCreationCheckout(storage, key, created.checkout_id);
  (input.naming ?? rememberOrganizationNaming)(created.checkout_id);
  const url = await waitForPaymentUrl(created, () => api.checkoutStatus(created.checkout_id, signal), signal, input.preparing);
  return { url, checkoutId: created.checkout_id };
}
