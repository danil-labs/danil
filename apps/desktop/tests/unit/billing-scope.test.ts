import assert from "node:assert/strict";
import test from "node:test";
import { billingScope, type BillingWanted } from "../../../../packages/session/src/billing-scope.ts";
import { billingHref, createWorkspaceHref, planWelcomeHref, reactivateHref, setBillingScope } from "../../../../packages/platform-client/src/billing-route.ts";
import { edgeTransport } from "../../../../packages/platform-client/src/edge.ts";

const ORIGIN = "https://edge.example";
const account = (session: string, sub: string, contexts: [string, string, boolean?, string?][]) => ({ session_id: session, sub, email: `${sub}@acme.example`, contexts: contexts.map(([context_id, org, personal, role]) => ({ context_id, org, personal: !!personal, role: role ?? "owner" })) });
const ANA = account("fam_ana", "user_ana", [["ctx_ana", "org_ana", true], ["ctx_uno", "org_uno"], ["ctx_ana_dos", "org_dos", false, "member"]]);
const BEA = account("fam_bea", "user_bea", [["ctx_bea", "org_bea", true], ["ctx_tres", "org_tres"], ["ctx_bea_dos", "org_dos"]]);
type Seen = { method: string; path: string; context: string | null; body: string | null };

/** Un borde con las reglas del real: el contexto elige la organización; sin él, la de omisión de la primera cuenta. */
function edge(items = [ANA, BEA], more: { answer?: (seen: Seen) => Response | undefined; catalog?: unknown; expired?: string[]; interactive?: boolean } = {}) {
  const seen: Seen[] = [];
  const state = { items, primary: items[0]?.session_id ?? null, active: "ctx_uno" as string | null };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": status < 400 ? "application/json" : "application/problem+json", ...headers } });
  const request = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname.slice(4);
    const context = new Headers(init?.headers).get("X-Danil-Session");
    const call = { method: init?.method ?? "GET", path, context, body: typeof init?.body === "string" ? init.body : null };
    if (path === "identity/csrf") return state.items.length ? json(200, { csrf_token: "t" }) : json(401, { code: "session_not_in_set" });
    seen.push(call);
    const own = more.answer?.(call);
    if (own) return own;
    if (path === "identity/sessions") return json(200, { version: 1, items: state.items, primary: state.primary, default_context: state.active });
    if (path === "identity/sessions/catalog") return json(200, more.catalog ?? { items: [] });
    // Como identity: un contexto vencido nombrado es 401; `POST /contexts` lo cambia por otro (o pide otro login).
    if (path === "identity/contexts") {
      const { organization, session_id } = JSON.parse(call.body!) as { organization: string; session_id: string };
      if (more.interactive) return json(409, { code: "organization_auth_required" });
      state.items = state.items.map((a) => (a.session_id === session_id && !a.contexts.some((c) => c.org === organization) ? account(a.session_id, a.sub, [[`ctx_${organization}`, organization]]) : a));
      state.items = state.items.map((a) => (a.session_id === session_id && more.expired ? { ...a, contexts: a.contexts.map((c) => (c.org === organization ? { ...c, context_id: `${c.context_id}_2` } : c)) } : a));
      return json(201, {});
    }
    if (context && more.expired?.includes(context)) return json(401, { code: "session_expired" });
    // La primera llamada sin contexto de una persona nueva abre su organización personal.
    if (!context && state.items[0] && !state.items[0].contexts.length) { state.items = [account(state.items[0].session_id, state.items[0].sub, [["ctx_nuevo", "org_personal", true]])]; state.active = "ctx_nuevo"; }
    const used = context ?? state.active;
    const org = state.items.flatMap((a) => a.contexts).find((c) => c.context_id === used)?.org;
    if (!org) return json(401, { code: "session_not_in_set" });
    return json(200, { organization_id: org }, { "X-Danil-Session-Applied": used!, "X-Danil-Session-Applied-Org": org });
  }) as typeof fetch;
  const page = (wanted: BillingWanted) => {
    const scope = billingScope({ origin: ORIGIN, timeoutMs: 5_000 }, request, wanted);
    const transport = edgeTransport({ origin: ORIGIN, timeoutMs: 5_000 }, scope.request);
    const org = async (path = "billing/organization") => ((await (await transport.call(path)).json()) as { organization_id: string }).organization_id;
    return { scope, transport, org };
  };
  return { seen, state, page };
}
const failure = async (work: Promise<unknown>) => { try { await work; } catch (error) { const e = error as { status?: number; code?: string }; return [e.status, e.code]; } return null; };

test("la organización pedida se lee con la cuenta que la tiene, no con la primera", async () => {
  const cases: [string, BillingWanted, string, string][] = [
    ["solo la tiene la segunda", { org: "org_tres" }, "org_tres", "ctx_tres"],
    ["la tienen las dos y la dirección dice cuál", { org: "org_dos", account: "user_ana" }, "org_dos", "ctx_ana_dos"],
    ["la tienen las dos: la última usada", { org: "org_dos", remembered: { org: "org_dos", account: "user_ana" } }, "org_dos", "ctx_ana_dos"],
    ["la tienen las dos: quien la administra", { org: "org_dos" }, "org_dos", "ctx_bea_dos"],
    ["solo la cuenta: su personal", { account: "user_bea" }, "org_bea", "ctx_bea"],
    ["sin pedir nada, la activa", {}, "org_uno", "ctx_uno"],
    ["sin pedir nada, la última cuenta usada", { remembered: { org: "org_tres", account: "user_bea" } }, "org_tres", "ctx_tres"],
  ];
  for (const [name, wanted, org, context] of cases) {
    const e = edge();
    assert.equal(await e.page(wanted).org(), org, name);
    assert.equal(e.seen.at(-1)?.context, context, name);
  }
});

test("si ninguna cuenta tiene la organización pedida, no sale ninguna llamada de cobro", async () => {
  for (const wanted of [{ org: "org_ajena" }, { org: "org_tres", account: "user_ana" }, { org: "org_uno", account: "user_otra" }, { org: "no válida" }, { account: "user_otra" }] as BillingWanted[]) {
    for (const items of [[ANA], [ANA, BEA]]) {
      if (items.length === 1 && wanted.org === "org_tres") continue;
      const e = edge(items);
      const { scope, transport, org } = e.page(wanted);
      assert.deepEqual(await failure(org()), [401, "other_account"], JSON.stringify(wanted));
      assert.deepEqual(await failure(transport.mutation("billing/portal-sessions")), [401, "other_account"]);
      assert.equal(scope.missing(), true);
      assert.equal(scope.current(), null);
      assert.deepEqual(e.seen.filter((s) => !s.path.startsWith("identity/sessions")), [], JSON.stringify(wanted));
    }
  }
});

test("otra pestaña cambia la organización por omisión: esta sigue cobrando a la que enseña", async () => {
  const e = edge([ANA]);
  const { scope, transport, org } = e.page({});
  assert.equal(await org(), "org_uno");
  e.state.active = "ctx_ana";
  const pay = scope.of(transport, "org_uno");
  for (const path of ["billing/checkout-sessions", "credits/purchases", "billing/portal-sessions", "billing/subscription/cancel"]) {
    assert.equal(((await (await pay.mutation(path, { body: "{}" })).json()) as { organization_id: string }).organization_id, "org_uno", path);
    assert.equal(e.seen.at(-1)?.context, "ctx_uno", path);
  }
});

test("una respuesta de otra organización no vale: no se llega a la página de pago", async () => {
  const e = edge([ANA], { answer: (s) => (s.path === "credits/purchases" ? new Response("{}", { status: 201, headers: { "X-Danil-Session-Applied": "ctx_ana", "X-Danil-Session-Applied-Org": "org_ana" } }) : undefined) });
  const { scope, transport } = e.page({ org: "org_uno" });
  assert.deepEqual(await failure(scope.of(transport, "org_uno").mutation("credits/purchases", { body: "{}" })), [502, "session_echo_mismatch"]);
});

test("cobrar a una organización que esta cuenta aún no abrió se rechaza; comprar una nueva, no", async () => {
  const e = edge([ANA]);
  const { scope, transport } = e.page({ org: "org_uno" });
  const other = scope.of(transport, "org_nueva");
  assert.deepEqual(await failure(other.mutation("billing/checkout-sessions", { body: JSON.stringify({ intent: "upgrade" }) })), [409, "organization_not_selected"]);
  assert.equal(await failure(other.mutation("billing/checkout-sessions", { body: JSON.stringify({ intent: "new_organization" }) })), null);
});

test("volver del pago usa lo que se estaba pagando; sin saberlo, la que puede leer ese checkout", async () => {
  const back = edge();
  assert.equal(await back.page({ returning: true, org: "org_uno", paying: { org: "org_tres", account: "user_bea" } }).org(), "org_tres");
  const path = "billing/checkout-sessions/bchk_x";
  const found = edge([ANA, BEA], { answer: (s) => (s.path === path && s.context !== "ctx_tres" ? new Response(null, { status: 404 }) : undefined) });
  assert.equal(await found.page({ returning: true, probe: { path, every: true } }).org(path), "org_tres");
  const none = edge([ANA, BEA], { answer: (s) => (s.path === path ? new Response(null, { status: 404 }) : undefined) });
  assert.deepEqual(await failure(none.page({ returning: true, probe: { path, every: true } }).org(path)), [404, null]);
});

test("el link de pago se abre con la cuenta que lo administra", async () => {
  const path = "billing/payment-links/plnk_x";
  const e = edge([ANA, BEA], { answer: (s) => (s.path === path && s.context !== "ctx_bea" ? new Response(null, { status: 404 }) : undefined) });
  const { transport, org } = e.page({ probe: { path, every: false } });
  assert.equal(await org(path), "org_bea");
  await transport.mutation(`${path}/checkout`);
  assert.equal(e.seen.at(-1)?.context, "ctx_bea");
});

test("un código se busca por POST con la cuenta que puede verlo, y la recién añadida manda", async () => {
  const path = "billing/agreement-codes/lookup";
  const answer = (s: Seen) => (s.path === path && s.context !== "ctx_bea" ? new Response(null, { status: 404 }) : undefined);
  const probe = { path, every: false, body: { code: "DANIL-AB12-CD34" } };
  const bound = edge([ANA, BEA], { answer });
  assert.equal(await bound.page({ probe }).org(), "org_bea");
  assert.ok(bound.seen.filter((s) => s.path === path).every((s) => s.method === "POST" && s.body === JSON.stringify(probe.body)));
  const open = edge([ANA, BEA]);
  assert.equal(await open.page({ probe, before: ["user_ana"] }).org(), "org_bea");
  assert.equal(await open.page({ probe, before: ["user_ana", "user_bea"] }).org(), "org_uno");
});

test("elegir una organización recién comprada relee el conjunto y pasa a ella", async () => {
  const e = edge([ANA]);
  const { scope, transport, org } = e.page({});
  await org();
  const select = () => transport.mutation("identity/organizations/select", { body: JSON.stringify({ organization_id: "org_nueva" }) });
  assert.deepEqual(await failure(select()), [503, "organization_context_pending"]);
  assert.deepEqual(scope.current(), { org: "org_uno", account: "user_ana" }, "sin su contexto no se cambia");
  e.state.items = [{ ...ANA, contexts: [...ANA.contexts, { context_id: "ctx_nueva", org: "org_nueva", personal: false, role: "owner" }] }];
  await select();
  assert.equal(await org(), "org_nueva");
  assert.deepEqual(scope.current(), { org: "org_nueva", account: "user_ana" });
});

test("una organización de la persona que la cookie aún no abrió: se entra con su cuenta y la abre `select`", async () => {
  const catalog = { items: [{ session_id: "fam_bea", sub: "user_bea", contexts: [{ context_id: null, org: "org_cuatro" }] }] };
  const e = edge([ANA, BEA], { catalog });
  const { scope, org } = e.page({ org: "org_cuatro" });
  await org("identity/organizations");
  assert.deepEqual([scope.missing(), scope.current()?.account], [false, "user_bea"]);
});

test("una organización vencida se renueva sola y la misma llamada se repite con su contexto nuevo", async () => {
  const e = edge([ANA], { expired: ["ctx_uno"] });
  const { scope, transport } = e.page({ org: "org_uno" });
  const pay = scope.of(transport, "org_uno");
  const [a, b] = await Promise.all([pay.mutation("credits/purchases", { body: "{}", headers: { "Idempotency-Key": "k" } }), transport.call("billing/organization")]);
  assert.deepEqual([(await a.json() as { organization_id: string }).organization_id, (await b.json() as { organization_id: string }).organization_id], ["org_uno", "org_uno"]);
  assert.equal(e.seen.filter((s) => s.path === "identity/contexts").length, 1, "una renovación para las dos llamadas");
  assert.deepEqual(e.seen.filter((s) => s.path === "credits/purchases").map((s) => s.context), ["ctx_uno", "ctx_uno_2"]);
  await pay.mutation("billing/portal-sessions");
  assert.equal(e.seen.at(-1)?.context, "ctx_uno_2");
});

test("si la organización pide otro login se dice cuál; con uno ya abierto se usa ese", async () => {
  const locked = edge([ANA], { expired: ["ctx_uno"], interactive: true });
  const one = locked.page({ org: "org_uno" });
  assert.deepEqual(await failure(one.org()), [401, "organization_auth_required"]);
  assert.equal(one.scope.authOrg(), "org_uno");
  // Volver de entrar añade otra sesión de la misma persona y la vencida sigue en el conjunto.
  const again = account("fam_ana_2", "user_ana", [["ctx_uno_nuevo", "org_uno"]]);
  const back = edge([ANA, again], { expired: ["ctx_uno"], interactive: true });
  assert.equal(await back.page({ org: "org_uno" }).org(), "org_uno");
  assert.equal(back.seen.at(-1)?.context, "ctx_uno_nuevo");
});

test("una organización que se cerró en otra pestaña no pasa a otra", async () => {
  const e = edge([ANA]);
  const { transport, org } = e.page({ org: "org_uno" });
  await org();
  e.state.items = [{ ...ANA, contexts: ANA.contexts.filter((c) => c.org !== "org_uno") }];
  e.state.active = "ctx_ana";
  assert.deepEqual(await failure(org()), [401, "session_not_in_set"]);
  assert.deepEqual(await failure(transport.mutation("billing/portal-sessions")), [401, "other_account"]);
  assert.ok(!e.seen.some((s) => s.path === "billing/portal-sessions"));
});

test("un link de pago se abre aunque la sesión de quien lo administra haya vencido", async () => {
  const path = "billing/payment-links/plnk_x";
  const e = edge([ANA, BEA], { expired: ["ctx_bea"], answer: (s) => (s.path === path && !s.context?.startsWith("ctx_bea") ? new Response(null, { status: 404 }) : undefined) });
  assert.equal(await e.page({ probe: { path, every: false } }).org(path), "org_bea");
});

test("una persona nueva puede comprar sin recargar", async () => {
  const e = edge([account("fam_nueva", "user_nueva", [])]);
  const { scope, transport, org } = e.page({});
  assert.equal(await org("identity/me"), "org_personal");
  await scope.of(transport, "org_personal").mutation("billing/checkout-sessions", { body: JSON.stringify({ intent: "upgrade" }) });
  assert.equal(e.seen.at(-1)?.context, "ctx_nuevo");
});

test("la cuenta correcta que entró sin organizaciones abiertas no vuelve a pedir entrar", async () => {
  const empty = { ...account("fam_bea", "user_bea", []), default_organization: "org_bea" };
  const catalog = { items: [{ session_id: "fam_bea", sub: "user_bea", contexts: [{ context_id: null, org: "org_tres" }] }] };
  assert.equal(await edge([ANA, empty], { catalog }).page({ org: "org_tres" }).org(), "org_tres");
  assert.equal(await edge([ANA, empty]).page({ account: "user_bea" }).org(), "org_bea");
});

test("una llamada fijada al contexto viejo sigue a su reemplazo", async () => {
  const e = edge([ANA], { expired: ["ctx_uno"] });
  const { transport, org } = e.page({ org: "org_uno" });
  await org();
  await transport.mutation("billing/portal-sessions", { headers: { "X-Danil-Session": "ctx_uno" } });
  assert.equal(e.seen.at(-1)?.context, "ctx_uno_2");
});

test("con la cookie muerta, entrar es un login completo aunque lo diga el CSRF", async () => {
  const e = edge();
  const { scope, org } = e.page({ org: "org_tres" });
  await org();
  assert.equal(scope.several(), true);
  e.state.items = [];
  await scope.request("https://edge.example/v1/identity/csrf");
  assert.equal(scope.several(), false);
});

test("con varias cuentas se dice con cuál se está viendo", async () => {
  const two = edge().page({ org: "org_tres" });
  await two.org();
  assert.equal(two.scope.email(), "user_bea@acme.example");
  const one = edge([ANA]).page({});
  await one.org();
  assert.equal(one.scope.email(), null);
});

test("sin sesión es 401; una caída no pide otra cuenta y la siguiente llamada lo repite", async () => {
  assert.deepEqual(await failure(edge([]).page({ org: "org_uno" }).org()), [401, "session_not_in_set"]);
  let down = true;
  const e = edge([ANA], { answer: (s) => (down && s.path === "identity/sessions" ? new Response(null, { status: 503 }) : undefined) });
  const { scope, org } = e.page({ org: "org_uno" });
  assert.deepEqual(await failure(org()), [503, null]);
  assert.equal(scope.missing(), false);
  down = false;
  assert.equal(await org(), "org_uno");
});

test("los enlaces a /billing llevan la organización y la cuenta que se están viendo", () => {
  setBillingScope(() => ({ org: "org_tres", account: "user_bea" }));
  try {
    assert.equal(billingHref(), "/billing?org=org_tres&account=user_bea");
    assert.equal(reactivateHref("org_tres", "pro"), "/billing?org=org_tres&account=user_bea&plan=pro");
    assert.equal(billingHref("org_otra"), "/billing?org=org_otra", "de otra organización no se supone la cuenta");
    assert.equal(createWorkspaceHref(), "/billing?create=1&account=user_bea");
    assert.equal(planWelcomeHref("org_tres", "name"), "/billing?org=org_tres&account=user_bea&welcome=name");
  } finally { setBillingScope(null); }
  assert.equal(billingHref(), "/billing");
  assert.equal(createWorkspaceHref("https://app.example"), "https://app.example/billing?create=1&return=desk");
  assert.equal(createWorkspaceHref("https://app.example", "user_bea"), "https://app.example/billing?create=1&return=desk&account=user_bea");
});
