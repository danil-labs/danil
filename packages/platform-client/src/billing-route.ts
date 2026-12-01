export const BILLING_LOGIN_KEY = "danil.billing.login";
export const BILLING_PAYMENT_KEY = "danil.billing.payment";
const BILLING_MAX_AGE_MS = 60 * 60_000;
const billingPath = () => `${import.meta.env.BASE_URL}billing`;

export function billingHref() {
  return billingPath();
}

/** «Crear workspace»: `/billing?create=1` elige Pro o Team. Desk la abre en el navegador con `return=desk`. */
export function createWorkspaceHref(origin?: string) {
  const query = origin ? "?create=1&return=desk" : "?create=1";
  return origin ? new URL(`/billing${query}`, origin).href : `${billingPath()}${query}`;
}

/** «Crear nueva organización» (Administrar tu cuenta personal): el mismo `/billing?create=1`, directo al camino Team. */
export function createOrganizationHref(origin?: string) {
  const href = createWorkspaceHref(origin);
  return `${href}&plan=team`;
}

export function rememberBillingLogin() {
  const url = new URL(location.href);
  url.searchParams.delete("error");
  sessionStorage.setItem(BILLING_LOGIN_KEY, JSON.stringify({ href: url.href, expires: Date.now() + BILLING_MAX_AGE_MS }));
}

export function rememberBillingReturn(checkoutId?: string) {
  if (location.pathname !== billingPath()) return;
  const url = new URL(location.href);
  url.searchParams.delete("promo");
  url.searchParams.delete("create");
  sessionStorage.setItem(BILLING_PAYMENT_KEY, JSON.stringify({ href: url.href, checkoutId, expires: Date.now() + BILLING_MAX_AGE_MS }));
}
