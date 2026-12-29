export const BILLING_LOGIN_KEY = "danil.billing.login";
export const BILLING_PAYMENT_KEY = "danil.billing.payment";
const RETURN_MAX_AGE_MS = 60 * 60_000;
/** El origen de la app web donde Desk abre el cobro (la compra es web). */
export const WEB_APP_ORIGIN: string = import.meta.env?.VITE_DANIL_WEB_ORIGIN || "https://app.danil.ai";
export const billingPath = () => `${import.meta.env?.BASE_URL ?? "/"}billing`;
const BILLING_ORG_ID_RE = /^org_[A-Za-z0-9]{1,64}$/;

/**
 * La organización y la cuenta que la persona está viendo. Los enlaces a `/billing` las llevan: con dos cuentas en el
 * navegador, sin ellas la página cobraría a la primera. Desk no lo pone (la web resuelve con sus propias cuentas).
 */
export type BillingScope = { org: string | null; account: string | null };
const BILLING_SCOPE_KEY = "danil.billing.scope";
let seen: () => BillingScope | null = () => null;
export function setBillingScope(read: (() => BillingScope | null) | null) { seen = read ?? (() => null); }

function scopedQuery(org?: string | null) {
  const query = new URLSearchParams();
  const at = seen();
  const id = org ?? at?.org;
  if (id && BILLING_ORG_ID_RE.test(id)) query.set("org", id);
  if (at?.account && (!org || org === at.org)) query.set("account", at.account);
  return query;
}

/** Lo que esta pestaña estaba pagando, para volver de Stripe a la misma organización con la misma cuenta. */
export function payingScope(): BillingScope | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(BILLING_SCOPE_KEY) ?? "null") as Partial<BillingScope & { expires: number }> | null;
    return typeof value?.org === "string" && typeof value.account === "string" && Number(value.expires) > Date.now() ? { org: value.org, account: value.account } : null;
  } catch { return null; }
}

/**
 * El portal de Stripe vuelve a `/billing` a secas: lo que se estaba viendo vale una vez y, si es lo que se abrió, pasa a
 * la dirección. Así una recarga sigue en la misma y otra visita a `/billing` abre la activa.
 */
export function settlePayingScope(opened: BillingScope | null): void {
  const url = new URL(location.href);
  const at = payingScope();
  if (!at || [...url.searchParams.keys()].length) return;
  sessionStorage.removeItem(BILLING_SCOPE_KEY);
  if (opened?.org !== at.org || opened?.account !== at.account) return;
  url.searchParams.set("org", at.org!);
  url.searchParams.set("account", at.account!);
  history.replaceState(history.state, "", url.href);
}

/** Ruta de cobro `/billing`, opcionalmente enfocada en una organización válida (`?org=<orgId>`) y con `return=desk` en Desk. */
export function billingHref(orgId?: string | null, origin?: string) {
  const query = scopedQuery(typeof orgId === "string" && BILLING_ORG_ID_RE.test(orgId) ? orgId : null);
  if (origin) query.set("return", "desk");
  const suffix = query.toString() ? `?${query}` : "";
  return origin ? new URL(`/billing${suffix}`, origin).href : `${billingPath()}${suffix}`;
}

/** «Crear workspace»: `/billing?create=1` elige Pro o Team. Desk la abre en el navegador con `return=desk` y su cuenta. */
export function createWorkspaceHref(origin?: string, account = seen()?.account, org?: string | null) {
  if (origin) return new URL(`/billing?${new URLSearchParams({ create: "1", return: "desk", ...(account ? { account } : {}), ...(org ? { org } : {}) })}`, origin).href;
  return `${billingPath()}?${new URLSearchParams({ create: "1", ...(account ? { account } : {}) })}`;
}

/** «Crear nueva organización» (Administrar tu cuenta personal): el mismo `/billing?create=1`, directo al camino Team. `org`: la que ve Desk, que dice con qué cuenta. */
export function createOrganizationHref(origin?: string, org?: string | null) {
  const href = createWorkspaceHref(origin, undefined, org);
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
  const query = scopedQuery(organizationId);
  query.set("org", organizationId);
  query.set("welcome", step);
  return `${billingPath()}?${query}`;
}

/**
 * «Reactivar plan» / «Reactivar Pro» del aviso junto al composer: `/billing` de esa organización, con Pro ya
 * elegido cuando es Pro. Desk la abre en el navegador (`origin`) con `return=desk`, como `deskBillingUrl`.
 */
export function reactivateHref(org: string, plan?: "pro", origin?: string) {
  const query = scopedQuery(org);
  query.set("org", org);
  if (plan) query.set("plan", plan);
  if (origin) query.set("return", "desk");
  return origin ? new URL(`/billing?${query}`, origin).href : `${billingPath()}?${query}`;
}

/** La página de un código de Enterprise. El código nunca va en la dirección: se escribe ahí o lo guarda `rememberAgreement`. */
export const agreementHref = () => `${billingPath()}?agreement=1`;

export function rememberBillingLogin() {
  const url = new URL(location.href);
  url.searchParams.delete("error");
  rememberLogin(url);
}

function rememberLogin(url: URL) {
  sessionStorage.setItem(BILLING_LOGIN_KEY, JSON.stringify({ href: url.href, expires: Date.now() + RETURN_MAX_AGE_MS }));
}

const BILLING_BEFORE_KEY = "danil.billing.before";
/** «Usar otra cuenta»: se vuelve a la misma página sin fijar la de ahora, y se anota cuáles había para usar la nueva. */
export function rememberOtherAccount(accounts: string[]) {
  const url = new URL(location.href);
  url.searchParams.delete("account");
  sessionStorage.setItem(BILLING_BEFORE_KEY, JSON.stringify({ accounts, expires: Date.now() + RETURN_MAX_AGE_MS }));
  rememberLogin(url);
}

export function accountsBefore(): string[] | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(BILLING_BEFORE_KEY) ?? "null") as { accounts?: unknown; expires?: unknown } | null;
    return Array.isArray(value?.accounts) && Number(value.expires) > Date.now() ? value.accounts.filter((id): id is string => typeof id === "string") : undefined;
  } catch { return undefined; }
}

/** La cuenta añadida vale una vez y pasa a la dirección: una recarga sigue en ella. */
export function settleOtherAccount(opened: BillingScope | null, before: string[] | undefined) {
  sessionStorage.removeItem(BILLING_BEFORE_KEY);
  if (!before || !opened?.account || before.includes(opened.account)) return;
  const url = new URL(location.href);
  url.searchParams.set("account", opened.account);
  history.replaceState(history.state, "", url.href);
}

export function rememberBillingReturn(checkoutId?: string) {
  const at = seen();
  if (at?.org && at.account) sessionStorage.setItem(BILLING_SCOPE_KEY, JSON.stringify({ ...at, expires: Date.now() + RETURN_MAX_AGE_MS }));
  if (location.pathname !== billingPath()) return;
  const url = new URL(location.href);
  url.searchParams.delete("promo");
  url.searchParams.delete("create");
  sessionStorage.setItem(BILLING_PAYMENT_KEY, JSON.stringify({ href: url.href, checkoutId, expires: Date.now() + RETURN_MAX_AGE_MS }));
}
