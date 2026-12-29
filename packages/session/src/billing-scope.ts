/**
 * De qué cuenta y de qué organización es `/billing`. La cookie puede tener varias cuentas, y otra pestaña puede cambiar
 * la organización por omisión: aquí es dinero, así que cada llamada dice su contexto (`X-Danil-Session`) y ninguna cae
 * en el de omisión.
 *
 * - Pedida (`?org=`, `?account=`): esa. Si ninguna cuenta de la cookie la tiene, `missing()`: hay que entrar con la correcta.
 * - Sin pedir: la que se estaba pagando en esta pestaña, la última abierta en este navegador o la que quedó activa.
 * - Una respuesta solo vale con el eco del contexto y de la organización que se mandaron.
 * - Un contexto vencido se renueva y la llamada se repite: identity solo renueva por su cuenta el de omisión y sin
 *   encabezado. Si la organización pide otro login (SSO, MFA), `authOrg()` dice cuál.
 */
import { EdgeError, type EdgeDeployment, edgeTransport, type EdgeTransport } from "../../platform-client/src/edge.ts";
import type { BillingScope } from "../../platform-client/src/billing-route.ts";
import { startingContext } from "./starting-context.ts";

type Context = { id: string; org: string; personal: boolean; role: string | null };
type Account = { session: string; sub: string; email: string | null; home: string | null; contexts: Context[] };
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
   * link de pago (lo ve la persona que administra su organización, con cualquier contexto suyo). Con `body`, por POST.
   */
  probe?: { path: string; every: boolean; body?: unknown };
  /** Las cuentas que había al pedir «Usar otra cuenta»: manda la que se acaba de añadir. */
  before?: string[];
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
    return [{ session, sub, email: text(item.email), home: text(item.default_organization), contexts }];
  });
  return { accounts, primary: text(raw.primary), active: text(raw.default_context) };
}

export function billingScope(options: EdgeDeployment, request: typeof fetch, wanted: BillingWanted) {
  const plain = edgeTransport(options, request);
  let accounts: Account[] = [];
  let picked: Account | null = null;
  let current: Context | null = null;
  let missing = false;
  let authOrg: string | null = null;
  /** Contextos que identity ya no acepta: el conjunto los sigue listando y no se vuelven a elegir. */
  const dead = new globalThis.Set<string>();
  const reviving = new Map<string, Promise<{ account: Account; context: Context } | null>>();
  /** El contexto que quedó en lugar de otro: una llamada fijada al viejo (o su reintento) sigue siendo de la misma organización. */
  const replaced = new Map<string, string>();
  let resolving: Promise<void> | null = null;

  const readSet = async () => {
    const body = await (await plain.call("identity/sessions")).json().catch(() => null) as { items?: unknown } | null;
    if (!Array.isArray(body?.items)) throw new EdgeError(503, null, "unavailable");
    const set = setOf(body);
    for (const a of set.accounts) a.contexts = a.contexts.filter((c) => !dead.has(c.id));
    if (!set.accounts.length) throw new EdgeError(401, null, "session_not_in_set");
    return set;
  };
  const inOrg = (account: Account, org: string | null | undefined) => account.contexts.find((c) => c.org === org);

  /** Una organización de la persona que esta cookie aún no abrió: solo la dice el catálogo. La abre `select` después. */
  async function memberOf(org: string, account?: string): Promise<Account | null> {
    const body = await (await plain.call("identity/sessions/catalog")).json().catch(() => null) as { items?: unknown } | null;
    if (!Array.isArray(body?.items)) throw new EdgeError(503, null, "unavailable");
    const found = list(body.items).find((item) => (!account || item.sub === account) && list(item.contexts).some((c) => c.org === org));
    return accounts.find((a) => a.session === found?.session_id) ?? null;
  }
  async function readable({ path, body }: NonNullable<BillingWanted["probe"]>, tries: { account: Account; context: Context }[]) {
    for (let at of tries) {
      for (let renewed = false; ; renewed = true) {
        try {
          const headers = { [SESSION]: at.context.id };
          await (await (body === undefined ? plain.call(path, { headers })
            : plain.mutation(path, { headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) }))).body?.cancel();
          return at;
        } catch (error) {
          if (!(error instanceof EdgeError) || ![401, 403, 404].includes(error.status)) throw error;
          const again = error.status === 401 && !renewed ? await revive(at.account, at.context, error.code).catch(() => null) : null;
          if (!again) break;
          at = again;
        }
      }
    }
    // Un link que ninguna cuenta puede leer no es motivo para pedir el login de una organización.
    authOrg = null;
    return null;
  }

  /** Abre (o renueva) la organización en esa sesión; `authOrg()` si pide otro login. El contexto sale al releer el conjunto. */
  async function admit(account: Account, org: string) {
    try {
      await (await plain.mutation("identity/contexts", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ organization: org, session_id: account.session }) })).body?.cancel();
    } catch (error) {
      if (!(error instanceof EdgeError) || error.code !== "organization_auth_required") throw error;
      authOrg = org;
      throw new EdgeError(401, null, "organization_auth_required");
    }
  }
  async function admitted(account: Account, org: string) {
    await admit(account, org);
    accounts = (await readSet()).accounts;
    const next = accounts.find((a) => a.session === account.session);
    const context = next && inOrg(next, org);
    if (!context) throw new EdgeError(503, null, "organization_context_pending");
    return { account: next, context };
  }

  /**
   * Otro contexto de la misma persona y la misma organización en lugar de uno que identity ya no acepta: el que otra
   * pestaña o un login nuevo hayan abierto y, si venció y no hay otro, uno renovado. `null`: no lo hay.
   */
  function revive(account: Account, context: Context, code: string | null) {
    const running = reviving.get(context.id);
    if (running) return running;
    const work = (async () => {
      dead.add(context.id);
      const reread = async () => {
        accounts = (await readSet().catch((error: unknown) => { if (error instanceof EdgeError && error.status === 401) { accounts = []; picked = current = null; } throw error; })).accounts;
        const own = accounts.filter((a) => a.sub === account.sub && inOrg(a, context.org)).sort((a, b) => Number(b.session === account.session) - Number(a.session === account.session))[0];
        return own ? { account: own, context: inOrg(own, context.org)! } : null;
      };
      let next = await reread();
      if (!next && code === "session_expired" && accounts.some((a) => a.session === account.session)) {
        await admit(account, context.org);
        next = await reread();
        if (!next) throw new EdgeError(503, null, "organization_context_pending");
      }
      if (next) replaced.set(context.id, next.context.id);
      if (picked?.sub === account.sub) {
        if (current?.id === context.id) { picked = next?.account ?? null; current = next?.context ?? null; }
        else picked = accounts.find((a) => a.session === picked?.session) ?? next?.account ?? picked;
      }
      return next;
    })();
    reviving.set(context.id, work);
    // Un fallo pasajero no condena el contexto: la siguiente llamada lo intenta otra vez.
    work.catch(() => { reviving.delete(context.id); dead.delete(context.id); });
    return work;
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

    const { org, before } = wanted;
    const account = wanted.account ?? (before?.length ? accounts.find((a) => !before.includes(a.sub))?.sub : undefined);
    if (org) {
      const able = accounts.filter((a) => (!account || a.sub === account) && inOrg(a, org));
      // Dos cuentas en la misma organización y la dirección no dice cuál: la última usada y, si no, la que la administra.
      const one = able.find((a) => wanted.remembered?.org === org && a.sub === wanted.remembered.account)
        ?? able.find((a) => ["owner", "admin"].includes(inOrg(a, org)!.role ?? "")) ?? able[0];
      if (one) return take(one, inOrg(one, org)!);
      const member = await memberOf(org, account);
      if (member?.contexts.length) return take(member, starting(member));
      // Entró pero su sesión no tiene ninguna organización abierta: no hay contexto desde el que elegirla.
      if (member) { const opened = await admitted(member, org); return take(opened.account, opened.context); }
    } else if (account) {
      const one = accounts.find((a) => a.sub === account && a.contexts.length) ?? accounts.find((a) => a.sub === account);
      if (one && !one.contexts.length && one.home && accounts.length > 1) { const opened = await admitted(one, one.home); return take(opened.account, opened.context); }
      if (one) return take(one, starting(one));
    } else {
      const { probe } = wanted;
      const tries = probe ? accounts.flatMap((a) => {
        const first = starting(a);
        return first ? [first, ...(probe.every ? a.contexts.filter((c) => c !== first) : [])].map((context) => ({ account: a, context })) : [];
      }) : [];
      const found = probe && tries.length > 1 ? await readable(probe, tries) : null;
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
    if (UNSCOPED.has(path)) {
      const response = await request(input, init);
      // La cookie entera ya no vale: entrar es un login completo, no añadir una cuenta.
      if (response.status === 401) { accounts = []; picked = current = null; }
      return response;
    }
    await ready();
    if (missing) throw new EdgeError(401, null, "other_account");
    const headers = new Headers(init?.headers);
    let own = headers.get(SESSION);
    while (own && replaced.has(own)) own = replaced.get(own)!;
    let context = own ? picked?.contexts.find((c) => c.id === own) : current;
    // Sin contexto contesta el de omisión: solo vale para la única cuenta de la cookie y si aún no tiene ninguno.
    if (!context && (own || accounts.length !== 1 || accounts[0].contexts.length)) throw new EdgeError(401, null, accounts.length ? "other_account" : "session_not_in_set");
    const account = picked;
    if (context) headers.set(SESSION, context.id);
    let response = await request(input, { ...init, headers });
    // Un 401 es de antes de llegar al servicio: repetir la misma llamada (y su `Idempotency-Key`) no cobra dos veces.
    if (response.status === 401 && context && account) {
      const { code } = await response.clone().json().catch(() => ({})) as { code?: unknown };
      const next = await revive(account, context, text(code));
      if (next) {
        context = next.context;
        headers.set(SESSION, context.id);
        await response.body?.cancel();
        response = await request(input, { ...init, headers });
      }
    }
    if (context && response.ok && (response.headers.get("X-Danil-Session-Applied") !== context.id || response.headers.get("X-Danil-Session-Applied-Org") !== context.org)) {
      await response.body?.cancel();
      throw new EdgeError(502, null, "session_echo_mismatch");
    }
    // La primera visita de una persona: identity abre su organización personal al contestar sin contexto.
    const applied = context || !response.ok ? null : response.headers.get("X-Danil-Session-Applied");
    if (applied && picked && !picked.contexts.length) {
      accounts = (await readSet()).accounts;
      picked = accounts.find((a) => a.session === account?.session) ?? picked;
      current ??= picked.contexts.find((c) => c.id === applied) ?? null;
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
    /** La organización que pide otro login (SSO, MFA) para renovar su sesión. */
    authOrg: () => authOrg,
    /** Entrar no puede sacar a las otras cuentas de la cookie. */
    several: () => accounts.length > 1 || missing,
    /** La cuenta con la que se ve, solo si hay varias: el nombre de la organización no basta para saber quién paga. */
    email: () => (accounts.length > 1 ? picked?.email ?? null : null),
    /** Las personas con sesión en este navegador, para elegir con cuál se acepta algo que no es de ninguna organización. */
    accounts: () => [...new Map(accounts.map((a) => [a.sub, { id: a.sub, email: a.email ?? a.sub }])).values()],
    current: (): BillingScope | null => (picked ? { org: current?.org ?? null, account: picked.sub } : null),
  };
}
