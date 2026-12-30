import assert from "node:assert/strict";
import { test } from "node:test";
import { EdgeError, type EdgePerson } from "../../../packages/platform-client/src/edge.ts";
import { edgeSession } from "../src/lib/edgeSession.ts";
import { opensLoginAlone } from "../src/lib/authGuard.ts";
import { callContext, chosenOrgOf, chosenOrgText, contextFor, type EdgeContext, type EdgeSessionSet, NO_SESSIONS, readSessionSet, reloadsAfterChoosing, sessionSetOf } from "../src/lib/edge-sessions.ts";
import { startingContext } from "../../../packages/session/src/starting-context.ts";
import { catalogPage, placeWorkspaces, workspaceRead } from "../src/lib/edge-workspaces.ts";
import type { Computer } from "../../../packages/platform-client/src/api.ts";

{
/**
 * La sesión del teléfono en la web (`edgeSession.ts`): solo un 401 es «sin sesión»; un fallo de
 * identity se reintenta solo sin abrir otro login, y salir solo es salir cuando el borde lo confirma.
 *
 *   node --test apps/mobile/scripts/edge-session.test.ts
 */

const ANA: EdgePerson = { id: "user_A", name: "Ana", email: null, workspace: "11", organizations: [] };

/** Un reloj a mano: `tick()` corre lo programado y dice cuánto se esperó. */
function clock() {
  const queue: { run: () => void; ms: number }[] = [];
  return {
    schedule: (run: () => void, ms: number) => {
      const item = { run, ms };
      queue.push(item);
      return () => void queue.splice(queue.indexOf(item), 1);
    },
    pending: () => queue.map((q) => q.ms),
    async tick() {
      const item = queue.shift();
      item?.run();
      await new Promise((r) => setTimeout(r, 0));
      return item?.ms;
    },
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));
/** Un conjunto con esas personas y sin contextos; `null`, identity no contestó. */
const of = (people: string[] | null): EdgeSessionSet | null => people && { ...NO_SESSIONS, people };

test("un 503, un timeout o la red caída no abren otro login: se reintenta solo hasta que identity contesta", async () => {
  const c = clock();
  const answers: (() => EdgePerson)[] = [
    () => { throw new EdgeError(503, null); },
    () => { throw new DOMException("timeout", "TimeoutError"); },
    () => ANA,
  ];
  const s = edgeSession({ me: async () => answers.shift()!(), logout: async () => {}, signedIn: async () => NO_SESSIONS }, { schedule: c.schedule });
  await s.load();
  assert.equal(s.state().kind, "unavailable");
  assert.equal(await c.tick(), 2_000);
  assert.equal(s.state().kind, "unavailable");
  assert.equal(await c.tick(), 4_000, "la espera crece");
  assert.deepEqual(s.state(), { kind: "signed_in", person: ANA });
  assert.deepEqual(c.pending(), [], "con la persona ya no se reintenta");
});

test("un 401 de me no basta: antes de publicar «sin sesión» se sabe quién sigue en la cookie", async () => {
  // [me, conjunto] por pregunta; `null` es un 503.
  const cases: [string, (EdgePerson | 401)[], (string[] | null)[], string, string[] | null][] = [
    ["terminó", [401], [[], []], "signed_out", []],
    ["tropiezo", [401, ANA], [["user_A"]], "signed_in", null],
    ["la organización por omisión se cerró y queda otra cuenta", [401, 401], [["user_B"]], "signed_out", ["user_B"]],
    ["no se sabe", [401], [null], "unavailable", null],
    ["401 y luego un 503", [401], [[], null], "unavailable", null],
  ];
  for (const [name, answers, sets, kind, people] of cases) {
    const c = clock();
    const s = edgeSession({ me: async () => { const next = answers.shift()!; if (next === 401) throw new EdgeError(401, null); return next; }, logout: async () => {}, signedIn: async () => of(sets.shift()!) }, { schedule: c.schedule, copies: () => true });
    const loading = s.load();
    await settle();
    if (s.state().kind === "loading") await c.tick();
    await loading;
    const state = s.state();
    assert.equal(state.kind, kind, name);
    assert.deepEqual(state.kind === "signed_out" ? state.people : null, people, name);
  }
  // Con la ventana abierta, el 401 de una organización conserva a la persona que sigue en la cookie.
  let closed = false;
  const s = edgeSession({ me: async () => { if (closed) throw new EdgeError(401, null); return ANA; }, logout: async () => {}, signedIn: async () => of(["user_A"]) });
  await s.load();
  closed = true;
  assert.equal(await s.recheck(), true);
  assert.equal(s.state().kind, "signed_in");
});

test("volver a la página o el aviso de otra pestaña: decide el conjunto de la cookie, no la respuesta de me", async () => {
  const BETO: EdgePerson = { ...ANA, id: "user_B" };
  const cases: [string, (string[] | null)[], EdgePerson, string, string | null][] = [
    ["terminó", [[], []], ANA, "signed_out", null],
    ["401 pasajero", [[], ["user_A"]], ANA, "signed_in", "user_A"],
    ["401 y luego un 503", [[], null], ANA, "signed_in", "user_A"],
    ["503", [null], ANA, "signed_in", "user_A"],
    ["me contesta otra cuenta, pero la persona sigue", [["user_A", "user_B"]], BETO, "signed_in", "user_A"],
    ["la persona salió y queda otra", [["user_B"]], BETO, "signed_in", "user_B"],
  ];
  for (const [name, sets, later, kind, id] of cases) {
    const c = clock();
    let me = ANA;
    const s = edgeSession({ me: async () => me, logout: async () => {}, signedIn: async () => of(sets.shift()!) }, { schedule: c.schedule, copies: () => true });
    await s.load();
    me = later;
    const checked = s.check();
    await settle();
    await c.tick();
    await checked;
    const state = s.state();
    assert.equal(state.kind, kind, name);
    assert.equal(state.kind === "signed_in" ? state.person.id : null, id, name);
  }
});

test("un logout que el borde no confirma no se presenta como hecho: la persona sigue dentro y puede reintentar", async () => {
  let fail = true;
  const s = edgeSession({ me: async () => ANA, logout: async () => { if (fail) throw new EdgeError(503, null); }, signedIn: async () => NO_SESSIONS }, { schedule: clock().schedule });
  await s.load();
  assert.equal(await s.signOut(), false);
  assert.deepEqual(s.state(), { kind: "signed_in", person: ANA });
  fail = false;
  assert.equal(await s.signOut(), true);
  assert.equal(s.state().kind, "signed_out");
});

test("ya sin sesión, otra confirmación no vuelve a avisar", async () => {
  const s = edgeSession({ me: async () => { throw new EdgeError(401, null); }, logout: async () => {}, signedIn: async () => NO_SESSIONS }, { schedule: clock().schedule });
  let changes = 0;
  s.subscribe(() => changes++);
  await s.load();
  await s.recheck();
  await s.recheck();
  assert.equal(changes, 1);
});

const PERSONAL: EdgeContext = { id: "ctx_p", org: "org_p", personal: true };
const ACME: EdgeContext = { id: "ctx_a", org: "org_a", personal: false };
const BETA: EdgeContext = { id: "ctx_b", org: "org_b", personal: false };
/** Un identity con ese conjunto; `answer(contexto)` contesta `me` (`null`, sin encabezado) con la persona o un código. */
function identity(set: () => EdgeSessionSet | null, answer: (context: string | null) => number | string) {
  const asked: (string | null)[] = [];
  return {
    asked,
    me: async (context?: EdgeContext | null) => {
      asked.push(context?.id ?? null);
      const status = answer(context?.id ?? null);
      if (typeof status === "string") throw new EdgeError(status === "organization_access_denied" ? 403 : 401, null, status);
      if (status !== 200) throw new EdgeError(status, null);
      return ANA;
    },
    logout: async () => {},
    signedIn: async () => set(),
  };
}

test("con el contexto por omisión cerrado y otro vigente, entra con el otro en el orden de la web y salta los que no sirven", async () => {
  const set = (contexts: EdgeContext[]): EdgeSessionSet => ({ defaultContext: null, contexts, people: ["user_A"] });
  const cases: [string, EdgeContext[], (context: string | null) => number | string, string, (string | null)[]][] = [
    ["la personal antes que la primera", [ACME, PERSONAL], (c) => (c ? 200 : 401), "ctx_p", [null, "ctx_p"]],
    ["la personal venció: la siguiente", [ACME, PERSONAL, BETA], (c) => (c === "ctx_a" ? 200 : 401), "ctx_a", [null, "ctx_p", "ctx_a"]],
    ["la sacaron de la de omisión (403)", [ACME], (c) => (c ? 200 : "organization_access_denied"), "ctx_a", [null, "ctx_a"]],
  ];
  for (const [name, contexts, answer, context, asked] of cases) {
    const c = clock();
    const who = identity(() => set(contexts), answer);
    const s = edgeSession(who, { schedule: c.schedule });
    await s.load();
    assert.deepEqual(s.state(), { kind: "signed_in", person: ANA }, name);
    assert.equal(s.context()?.id, context, name);
    assert.deepEqual(who.asked, asked, name);
    assert.deepEqual(c.pending(), [], `${name}: sin reintentos`);
    // Lo que se pregunte después va con ese contexto, no con el cerrado.
    assert.equal(await s.recheck(), true);
    assert.equal(who.asked.at(-1), context, name);
  }
});

test("si el de omisión sirve, no se manda contexto ni se lee el conjunto", async () => {
  let reads = 0;
  const who = identity(() => { reads++; return null; }, () => 200);
  const s = edgeSession(who, { schedule: clock().schedule });
  await s.load();
  assert.equal(s.context(), null);
  assert.deepEqual([who.asked, reads], [[null], 0]);
});

test("sin ningún contexto vigente se va a iniciar sesión, sin reintentar: el conjunto vacío y todos vencidos", async () => {
  const cases: [string, EdgeSessionSet | null, string[]][] = [
    ["identity cerró todas las sesiones del conjunto", readSessionSet({ version: 1, items: [], primary: null, default_context: null }), []],
    ["quedan contextos, todos vencidos", { defaultContext: null, contexts: [PERSONAL, ACME], people: ["user_A"] }, ["user_A"]],
    ["ninguna organización abierta", { defaultContext: null, contexts: [], people: ["user_A"] }, ["user_A"]],
  ];
  for (const [name, set, people] of cases) {
    const c = clock();
    const s = edgeSession(identity(() => set, () => 401), { schedule: c.schedule });
    await s.load();
    assert.deepEqual(s.state(), { kind: "signed_out", people }, name);
    assert.deepEqual(c.pending(), [], name);
  }
});

test("la organización por omisión pide otro login (SSO): va al login, no entra en otra en silencio", async () => {
  const c = clock();
  const who = identity(() => ({ defaultContext: "ctx_a", contexts: [ACME, PERSONAL], people: ["user_A"] }), (context) => (context ? 200 : "session_expired"));
  const s = edgeSession(who, { schedule: c.schedule });
  await s.load();
  assert.deepEqual(s.state(), { kind: "signed_out", people: ["user_A"] });
  assert.deepEqual(who.asked, [null, null]);
});

test("elegir otra organización con la de omisión cerrada vuelve a esa tras recargar, no a la personal", async () => {
  // Dos cuentas comparten la organización: vuelve la que la eligió.
  const [mine, shared] = [{ ...BETA, id: "ctx_b2", sub: "user_B" }, { ...BETA, sub: "user_A" }];
  const chosen = chosenOrgOf(chosenOrgText({ org: "org_b", sub: "user_B" }));
  const s = edgeSession(identity(() => ({ defaultContext: null, contexts: [PERSONAL, shared, mine], people: ["user_A", "user_B"] }), (c) => (c ? 200 : 401)), { schedule: clock().schedule, remembered: () => chosen });
  await s.load();
  assert.equal(s.context()?.id, "ctx_b2");
  for (const text of [null, "", "org_b", "{}", "[1,2]", "null"]) assert.equal(chosenOrgOf(text), null, String(text));
});

test("la única organización, elegida sola otra vez, no recarga sin fin", () => {
  const chosen = { org: "org_a", sub: "user_A" };
  assert.equal(reloadsAfterChoosing(chosen, null, 1), true);
  assert.equal(reloadsAfterChoosing(chosen, chosen, 1), false);
  assert.equal(reloadsAfterChoosing(chosen, { ...chosen, sub: "user_B" }, 1), true);
  assert.equal(reloadsAfterChoosing(chosen, chosen, 2), true, "con varias elige la persona");
});

test("un 403 en un contexto no impide entrar con otro vigente", async () => {
  const c = clock();
  const s = edgeSession(identity(() => ({ defaultContext: null, contexts: [PERSONAL, ACME], people: ["user_A"] }), (context) => (context === "ctx_a" ? 200 : context ? 403 : 401)), { schedule: c.schedule });
  await s.load();
  assert.equal(s.context()?.id, "ctx_a");
  assert.deepEqual(c.pending(), []);
});

test("ya dentro, las llamadas llevan el contexto con el que se entró y nunca el de otra cuenta de la cookie", () => {
  const set = sessionSetOf({ default_context: null, items: [
    { sub: "user_A", contexts: [{ context_id: "ctx_a", org: "org_a" }] },
    { sub: "user_B", contexts: [{ context_id: "ctx_b", org: "org_b" }, { context_id: "ctx_p", org: "org_p", personal: true }] },
  ] });
  const at = { person: "user_A", activeOrg: null, entered: null };
  assert.equal(callContext(set, at), "ctx_a");
  assert.equal(callContext(set, { ...at, person: "user_sin_organizacion" }), null);
  assert.equal(callContext(set, { ...at, person: "user_B", entered: BETA }), "ctx_b");
  assert.equal(callContext(set, { ...at, person: "user_B", entered: BETA, activeOrg: "org_p" }), "ctx_p");
  assert.equal(callContext(null, { ...at, entered: ACME }), "ctx_a", "sin poder leer el conjunto se conserva");
  assert.equal(callContext(null, at), null);
});

test("una caída no es «sin sesión», tampoco a medias: sigue reintentando y entra cuando vuelve", async () => {
  const set: EdgeSessionSet = { defaultContext: null, contexts: [PERSONAL], people: ["user_A"] };
  const cases: [string, () => EdgeSessionSet | null, (context: string | null) => number][] = [
    ["cae el conjunto", () => null, () => 401],
    ["cae `me` del otro contexto", () => set, (c) => (c ? 503 : 401)],
    ["un 403 en el único que queda", () => set, (c) => (c ? 403 : 401)],
    ["un 403 sin otra organización: la cuenta se está preparando", () => of(["user_A"]), () => 403],
  ];
  for (const [name, read, answer] of cases) {
    const c = clock();
    let up = false;
    const s = edgeSession(identity(() => read(), (context) => (up ? 200 : answer(context))), { schedule: c.schedule });
    await s.load();
    assert.equal(s.state().kind, "unavailable", name);
    assert.equal(await c.tick(), 2_000, name);
    up = true;
    assert.equal(await c.tick(), 4_000, `${name}: la espera crece`);
    assert.equal(s.state().kind, "signed_in", name);
  }
});

test("el conjunto: vacío es «terminó»; lo que no se entiende, «no se sabe»", () => {
  assert.equal(readSessionSet({ items: [] }), NO_SESSIONS);
  for (const body of [null, {}, { items: null }, { items: [{ session_id: "ses" }] }]) assert.equal(readSessionSet(body), null, JSON.stringify(body));
  assert.deepEqual(readSessionSet({ items: [{ sub: "user_A", contexts: [] }] })?.people, ["user_A"]);
});

test("la entrada abre WorkOS sola una vez; si se vuelve sin sesión, espera a la persona", () => {
  const base = { hasSession: false, signedOut: false, unavailable: false, lastAuto: null, now: 1_000_000 };
  assert.equal(opensLoginAlone(base), true);
  assert.equal(opensLoginAlone({ ...base, lastAuto: "990000" }), false);
  assert.equal(opensLoginAlone({ ...base, lastAuto: "900000" }), true);
  assert.equal(opensLoginAlone({ ...base, lastAuto: "roto" }), true);
  for (const off of [{ hasSession: true }, { signedOut: true }, { unavailable: true }]) assert.equal(opensLoginAlone({ ...base, ...off }), false);
});

test("la regla de arranque que comparten la web y /m/", () => {
  const all = [ACME, PERSONAL, BETA];
  assert.equal(startingContext(all, { linked: BETA, server: ACME, remembered: PERSONAL }), BETA);
  assert.equal(startingContext(all, { server: ACME, remembered: BETA }), ACME);
  assert.equal(startingContext(all, { remembered: BETA }), BETA);
  assert.equal(startingContext(all), PERSONAL);
  assert.equal(startingContext([ACME, BETA]), ACME);
  assert.equal(startingContext([]), null);
});

test("initialAttempts absorbe fallos breves al despertar la PWA antes de mostrar unavailable", async () => {
  const c = clock();
  let calls = 0;
  const s = edgeSession(
    {
      async me() {
        calls++;
        if (calls < 3) throw new TypeError("Failed to fetch");
        return ANA;
      },
      async logout() {},
      async signedIn() {
        return null;
      },
    },
    { schedule: c.schedule, initialAttempts: 3, initialRetryMs: 500 },
  );
  await s.load();
  assert.equal(s.state().kind, "loading");
  assert.equal(await c.tick(), 500);
  assert.equal(s.state().kind, "loading");
  assert.equal(await c.tick(), 500);
  assert.equal(s.state().kind, "signed_in");
});

test("retry cancela una solicitud colgada y resume reintenta cuando está unavailable", async () => {
  const c = clock();
  let abortedFirst = false;
  let calls = 0;
  const s = edgeSession(
    {
      me(_context, signal) {
        calls++;
        if (calls === 1) {
          return new Promise<EdgePerson>((_resolve, reject) => {
            signal?.addEventListener("abort", () => {
              abortedFirst = true;
              reject(new DOMException("aborted", "AbortError"));
            });
          });
        }
        if (calls === 2) return Promise.reject(new EdgeError(503, null));
        return Promise.resolve(ANA);
      },
      async logout() {},
      async signedIn() {
        return null;
      },
    },
    { schedule: c.schedule },
  );
  const firstLoad = s.load();
  await s.retry();
  await firstLoad;
  assert.equal(abortedFirst, true);
  assert.equal(s.state().kind, "unavailable");
  await s.resume();
  assert.equal(s.state().kind, "signed_in");
});

}

// Merged from edge-workspaces.test.ts
{
/**
 * El catálogo del borde y el contexto de la sesión, antes de pintar.
 *
 *   node --test apps/mobile/scripts/edge-workspaces.test.ts
 */

const SET = {
  default_context: "ctx_p",
  items: [
    {
      session_id: "ses_a",
      contexts: [
        { context_id: "ctx_p", org: "org_p", personal: true },
        { context_id: "ctx_x", org: "org_x", role: "member" },
        { context_id: "", org: "org_drop" },
      ],
    },
  ],
};

test("el contexto activo es el de la organización elegida; si no, el de omisión", () => {
  const set = sessionSetOf(SET);
  assert.deepEqual(set.contexts.map((context) => context.id), ["ctx_p", "ctx_x"]);
  assert.equal(contextFor(set, "org_x"), "ctx_x");
  assert.equal(contextFor(set, null), "ctx_p");
  assert.equal(contextFor(sessionSetOf({ items: [{ contexts: [{ context_id: "ctx_a", org: "org_a" }, { context_id: "ctx_b", org: "org_b" }] }] }), null), "ctx_a", "sin personal, la primera, como la web");
  assert.equal(contextFor(sessionSetOf({ items: [{ contexts: [{ context_id: "solo", org: "org_solo" }] }] }), null), "solo");
});

test("el catálogo usa el id del motor y deja fuera lo archivado y lo que no está en el motor", () => {
  const page = catalogPage({
    items: [
      { id: "12", name: "Nube", role: "member", engine_workspace_id: "ws_cloud", runs_on: ["cloud"] },
      { id: "13", name: "Mía", engine_workspace_id: "ws_mine", placement: { kind: "member_computer" } },
      { id: "14", name: "Viejo", engine_workspace_id: "ws_old", state: "archived", archived: true },
      { id: "15", name: "Ajeno", role: "member" },
    ],
    next_cursor: null,
  });
  assert.deepEqual(page.rows.map((row) => row.id), ["ws_cloud", "ws_mine"]);
  assert.deepEqual(page.rows.map((row) => row.account_id), ["12", "13"]);
  assert.deepEqual(page.rows[1].runs_on, ["personal"]);
  assert.equal(workspaceRead([{ rows: [], empty: "no_workspace_access" }]).kind, "workspace");
  assert.equal(workspaceRead([{ rows: [], empty: "no_organization" }]).kind, "organization");
  assert.equal(workspaceRead([page]).kind, "ok");
});

test("una máquina personal no recibe un workspace que solo corre en la nube", () => {
  const cloud = { computer_id: "mch_cloud", name: "Nube", state: "stopped", kind: "organization" } as Computer;
  const own = { computer_id: "mch_own", name: "Mac", state: "online", kind: "personal" } as Computer;
  const rows = catalogPage({
    items: [
      { id: "12", name: "Nube", engine_workspace_id: "ws_cloud", runs_on: ["cloud"] },
      { id: "13", name: "Mía", engine_workspace_id: "ws_mine", runs_on: ["personal"] },
    ],
  }).rows;
  const placed = placeWorkspaces(rows, [cloud, own]);
  assert.deepEqual(placed.machines.find((machine) => machine.computer_id === "mch_cloud")?.workspaces, ["ws_cloud"]);
  assert.deepEqual(placed.machines.find((machine) => machine.computer_id === "mch_own")?.workspaces, ["ws_mine"]);
  assert.deepEqual(placed.registry.find((workspace) => workspace.id === "ws_cloud")?.computers, ["mch_cloud"]);
  assert.equal((placed.registry.find((workspace) => workspace.id === "ws_cloud") as { account_id?: string } | undefined)?.account_id, "12");
});

test("el catálogo conserva logo_url solo cuando apunta a /v1/workspaces/", () => {
  const page = catalogPage({
    items: [
      { id: "12", name: "Danil", engine_workspace_id: "ws_1", logo_url: "/v1/workspaces/12/logo?v=3" },
      { id: "13", name: "Otro", engine_workspace_id: "ws_2", logo_url: "https://evil.example/logo.png" },
      { id: "14", name: "Sin logo", engine_workspace_id: "ws_3" },
    ],
  });
  assert.equal(page.rows[0].logo_url, "/v1/workspaces/12/logo?v=3");
  assert.equal(page.rows[1].logo_url, null);
  assert.equal(page.rows[2].logo_url, null);
});
}
