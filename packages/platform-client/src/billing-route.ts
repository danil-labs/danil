export const BILLING_LOGIN_KEY = "danil.billing.login";
export const BILLING_PAYMENT_KEY = "danil.billing.payment";
const BILLING_MAX_AGE_MS = 60 * 60_000;
/** El origen de la app web donde Desk abre el cobro (la compra es web). */
export const WEB_APP_ORIGIN: string = import.meta.env?.VITE_DANIL_WEB_ORIGIN || "https://app.danil.ai";
const billingPath = () => `${import.meta.env?.BASE_URL ?? "/"}billing`;
const BILLING_ORG_ID_RE = /^org_[A-Za-z0-9]{1,64}$/;

/** Ruta de cobro `/billing`, opcionalmente enfocada en una organización válida (`?org=<orgId>`) y con `return=desk` en Desk. */
export function billingHref(orgId?: string | null, origin?: string) {
  const validOrg = typeof orgId === "string" && BILLING_ORG_ID_RE.test(orgId) ? orgId : null;
  const query = new URLSearchParams();
  if (validOrg) query.set("org", validOrg);
  if (origin) query.set("return", "desk");
  const suffix = query.toString() ? `?${query}` : "";
  return origin ? new URL(`/billing${suffix}`, origin).href : `${billingPath()}${suffix}`;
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

/** «Elegir Pro» o «Elegir Team» en los planes de Free en la web (F3): el mismo `/billing?create=1`, directo a ese plan. */
export function createPlanHref(plan: "pro" | "team") {
  return `${createWorkspaceHref()}&plan=${plan}`;
}

/**
 * Retomar el alta de una organización ya pagada (F7): `/billing?org=…&welcome=name|workspace` selecciona esa organización y
 * abre la bienvenida en el paso que falte, sin depender del retorno de Stripe de esta pestaña.
 */
export function planWelcomeHref(organizationId: string, step: "name" | "workspace") {
  return `${billingPath()}?org=${encodeURIComponent(organizationId)}&welcome=${step}`;
}

/**
 * «Reactivar plan» / «Reactivar Pro» del aviso junto al composer: `/billing` de esa organización, con Pro ya
 * elegido cuando es Pro. Desk la abre en el navegador (`origin`) con `return=desk`, como `deskBillingUrl`.
 */
export function reactivateHref(org: string, plan?: "pro", origin?: string) {
  const query = new URLSearchParams({ org });
  if (plan) query.set("plan", plan);
  if (origin) query.set("return", "desk");
  return origin ? new URL(`/billing?${query}`, origin).href : `${billingPath()}?${query}`;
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
