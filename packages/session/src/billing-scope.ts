/**
 * De qué cuenta y de qué organización es `/billing`. La cookie puede tener varias cuentas, y otra pestaña puede cambiar
 * la organización por omisión: aquí es dinero, así que cada llamada dice su contexto (`X-Danil-Session`) y ninguna cae
 * en el de omisión.
 *
 * - Pedida (`?org=`, `?account=`): esa. Si ninguna cuenta de la cookie la tiene, `missing()`: hay que entrar con la correcta.
 * - Sin pedir: la que se estaba pagando en esta pestaña, la última abierta en este navegador o la que quedó activa.
 * - Una respuesta solo vale con el eco del contexto y de la organización que se mandaron.
 */
import { EdgeError, type EdgeDeployment, edgeTransport, type EdgeTransport } from "../../platform-client/src/edge.ts";
import type { BillingScope } from "../../platform-client/src/billing-route.ts";
import { startingContext } from "./starting-context.ts";

type Context = { id: string; org: string; personal: boolean; role: string | null };
type Account = { session: string; sub: string; contexts: Context[] };
type Set = { accounts: Account[]; primary: string | null; active: string | null };

export type BillingWanted = {
  org?: string;
  account?: string;
  /** Lo que esta pestaña estaba pagando: al volver de Stripe manda sobre la dirección. */
  paying?: BillingScope | null;
  returning?: boolean;
  /** El último workspace abierto en este navegador. */
  remembered?: { org: string; account: string } | null;
  /**
   * Sin saber cuál, la que pueda leer esto: el checkout del que se vuelve (solo lo ve su organización, `every`) o el
   * link de pago (lo ve la persona que administra su organización, con cualquier contexto suyo).
   */
  probe?: { path: string; every: boolean };
};

/** Rutas de la cookie entera, no de una organización. */
const UNSCOPED = new globalThis.Set(["/v1/identity/sessions", "/v1/identity/sessions/catalog", "/v1/identity/csrf", "/v1/capabilities"]);
const SESSION = "X-Danil-Session";
const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : []);

function setOf(body: unknown): Set {
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const accounts = list(raw.items).flatMap((item): Account[] => {
    const session = text(item.session_id), sub = text(item.sub);
    if (!session || !sub) return [];
    const contexts = list(item.contexts).flatMap((c): Context[] => {
      const id = text(c.context_id), org = text(c.org);
      return id && org ? [{ id, org, personal: c.personal === true, role: text(c.role) }] : [];
    });
    return [{ session, sub, contexts }];
  });
  return { accounts, primary: text(raw.primary), active: text(raw.default_context) };
}

export function billingScope(options: EdgeDeployment, request: typeof fetch, wanted: BillingWanted) {
  const plain = edgeTransport(options, request);
  let accounts: Account[] = [];
  let picked: Account | null = null;
  let current: Context | null = null;
  let missing = false;
  let resolving: Promise<void> | null = null;

  const readSet = async () => {
    const body = await (await plain.call("identity/sessions")).json().catch(() => null) as { items?: unknown } | null;
    if (!Array.isArray(body?.items)) throw new EdgeError(503, null, "unavailable");
    const set = setOf(body);
    if (!set.accounts.length) throw new EdgeError(401, null, "session_not_in_set");
    return set;
  };
  const inOrg = (account: Account, org: string | null | undefined) => account.contexts.find((c) => c.org === org);

  /** Una organización de la persona que esta cookie aún no abrió: solo la dice el catálogo. La abre `select` después. */
  async function memberOf(org: string, account?: string): Promise<Account | null> {
    const body = await (await plain.call("identity/sessions/catalog")).json().catch(() => null) as { items?: unknown } | null;
    if (!Array.isArray(body?.items)) throw new EdgeError(503, null, "unavailable");
    const found = list(body.items).find((item) => (!account || item.sub === account) && list(item.contexts).some((c) => c.org === org));
    return accounts.find((a) => a.session === found?.session_id && a.contexts.length > 0) ?? null;
  }
  async function readable(path: string, tries: { account: Account; context: Context }[]) {
    for (const at of tries) {
      try {
        await (await plain.call(path, { headers: { [SESSION]: at.context.id } })).body?.cancel();
        return at;
      } catch (error) {
        if (!(error instanceof EdgeError) || ![401, 403, 404].includes(error.status)) throw error;
      }
    }
    return null;
  }

  async function resolve() {
    const set = await readSet();
    accounts = set.accounts;
    missing = false;
    const starting = (account: Account, org?: string | null) => startingContext(account.contexts, {
      server: inOrg(account, org) ?? account.contexts.find((c) => c.id === set.active), remembered: inOrg(account, wanted.remembered?.org),
    });
    const take = (account: Account, context: Context | null) => { picked = account; current = context; };
    const paying = wanted.paying?.org && wanted.paying.account ? wanted.paying : null;
    const paid = paying && accounts.find((a) => a.sub === paying.account && inOrg(a, paying.org));
    if (wanted.returning && paid) return take(paid, inOrg(paid, paying.org)!);

    const { org, account } = wanted;
    if (org) {
      const able = accounts.filter((a) => (!account || a.sub === account) && inOrg(a, org));
      // Dos cuentas en la misma organización y la dirección no dice cuál: la última usada y, si no, la que la administra.
      const one = able.find((a) => wanted.remembered?.org === org && a.sub === wanted.remembered.account)
        ?? able.find((a) => ["owner", "admin"].includes(inOrg(a, org)!.role ?? "")) ?? able[0];
      if (one) return take(one, inOrg(one, org)!);
      const member = await memberOf(org, account);
      if (member) return take(member, starting(member));
    } else if (account) {
      const one = accounts.find((a) => a.sub === account);
      if (one) return take(one, starting(one));
    } else {
      const { probe } = wanted;
      const tries = probe ? accounts.flatMap((a) => {
        const first = starting(a);
        return first ? [first, ...(probe.every ? a.contexts.filter((c) => c !== first) : [])].map((context) => ({ account: a, context })) : [];
      }) : [];
      const found = probe && tries.length > 1 ? await readable(probe.path, tries) : null;
      if (found) return take(found.account, found.context);
      if (paid) return take(paid, inOrg(paid, paying.org)!);
      const last = wanted.remembered;
      const one = (last && accounts.find((a) => a.sub === last.account && inOrg(a, last.org)))
        ?? accounts.find((a) => a.session === set.primary) ?? accounts[0];
      return take(one, starting(one));
    }
    picked = current = null;
    missing = true;
  }
  /** Una sola resolución; si falla (red, 5xx), la siguiente llamada la repite. */
  const ready = () => (resolving ??= resolve().catch((error: unknown) => { resolving = null; throw error; }));

  /** La organización elegida pasa a ser la de la página. Recién comprada, su contexto solo sale al releer el conjunto. */
  async function selected(org: string) {
    if (!picked) return;
    if (!inOrg(picked, org)) {
      const session = picked.session;
      accounts = (await readSet()).accounts;
      picked = accounts.find((a) => a.session === session) ?? picked;
    }
    const context = inOrg(picked, org);
    if (!context) throw new EdgeError(503, null, "organization_context_pending");
    current = context;
  }

  /** El `fetch` de la página: pone el contexto y comprueba el eco. Sin cuenta que corresponda no sale nada. */
  const scoped: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (UNSCOPED.has(path)) return request(input, init);
    await ready();
    if (missing) throw new EdgeError(401, null, "other_account");
    const headers = new Headers(init?.headers);
    const own = headers.get(SESSION);
    const context = own ? picked?.contexts.find((c) => c.id === own) : current;
    // Una cuenta sin ninguna organización solo se puede nombrar si es la única de la cookie.
    if (!context && (own || accounts.length > 1)) throw new EdgeError(401, null, "other_account");
    if (context) headers.set(SESSION, context.id);
    const response = await request(input, { ...init, headers });
    if (context && response.ok && (response.headers.get("X-Danil-Session-Applied") !== context.id || response.headers.get("X-Danil-Session-Applied-Org") !== context.org)) {
      await response.body?.cancel();
      throw new EdgeError(502, null, "session_echo_mismatch");
    }
    if (response.ok && path === "/v1/identity/organizations/select") await selected((JSON.parse(String(init?.body)) as { organization_id: string }).organization_id);
    return response;
  };

  /** Las llamadas de la organización `org` que se está viendo: su contexto, aunque la página elija otra a medias. */
  function of(transport: EdgeTransport, org: string): EdgeTransport {
    const pin = (init?: RequestInit) => {
      const context = picked && inOrg(picked, org);
      return context ? { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), [SESSION]: context.id } } : null;
    };
    return {
      call: async (path, init) => { await ready(); return transport.call(path, pin(init) ?? init); },
      mutation: async (path, init) => {
        await ready();
        const at = pin(init);
        // Comprar una organización nueva no es de ninguna; todo lo demás es de `org` o no sale.
        const fresh = path === "billing/checkout-sessions" && (JSON.parse(String(init?.body ?? "{}")) as { intent?: unknown }).intent === "new_organization";
        if (!at && !fresh) throw new EdgeError(409, null, "organization_not_selected");
        return transport.mutation(path, at ?? init);
      },
    };
  }

  return {
    request: scoped,
    of,
    ready,
    /** Ninguna cuenta de la cookie tiene la organización pedida. */
    missing: () => missing,
    /** Entrar no puede sacar a las otras cuentas de la cookie. */
    several: () => accounts.length > 1 || missing,
    current: (): BillingScope | null => (picked ? { org: current?.org ?? null, account: picked.sub } : null),
  };
}
