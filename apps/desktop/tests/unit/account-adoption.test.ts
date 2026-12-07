import assert from "node:assert/strict";
import { test } from "node:test";
import { adoptionTargetOf, adoptLocals, prefsAdoptionMemory } from "../../../../packages/shell/src/shell/account-adoption.ts";
import { prefsPendingUnions } from "../../../../packages/shell/src/shell/account-transfers.ts";
import { createAccountWorkspaces } from "../../../../packages/shell/src/shell/session-account-workspaces.ts";
import { createAccountReturn } from "../../src/lib/account-add-return.ts";
import { createAccountRequests, listOrgs } from "../../../../packages/shell/src/shell/account-requests.ts";
import type { ContextGroup } from "../../../../packages/shell/src/shell/session-context-types.ts";
import { applyMoves, movesFor, type PendingUnion, retryUnions } from "../../../../packages/shell/src/shell/account-transfers.ts";
import { ACCOUNT_WELCOME_KEY, accountWelcomeAnswered, offerAccountWelcome, rememberAccountWelcome } from "../../../../packages/features/onboarding/src/model/account-welcome.ts";
import { DESKTOP_DOWNLOADS, downloadsFor, platformOf } from "../../../../packages/host/src/downloads.ts";
import { createPersonalOpener, openPersonal } from "../../../../packages/shell/src/shell/personal-open.ts";
import { isBusy, retryBusy } from "../../../../packages/shell/src/shell/select-busy.ts";

{
/**
 * Adopción de los locales al iniciar sesión (plan de cuentas § 7.2 y A17 § 10.1):
 * el reto del servidor, la prueba que firma el motor, la adopción con esa prueba y,
 * solo si el servidor repite el `jkt` de este motor, el sello aquí con la cuenta
 * que devolvió. Un servidor sin la ruta o con la adopción apagada no toca nada.
 */

function prefs() {
  const store = new Map<string, unknown>();
  const read = <T>(key: string, fallback: T): T => (store.has(key) ? structuredClone(store.get(key)) : fallback) as T;
  const write = (key: string, value: unknown) => void store.set(key, value);
  let n = 0;
  return { memory: prefsAdoptionMemory(read, write, () => `key-${++n}`), pending: prefsPendingUnions(read, write) };
}

const free = { context_id: "c-free", org: "org_free" };
const SUB = "user_01A";
const JKT = "jkt_of_this_engine_aaaaaaaaaaaaaaaaaaaaaaaa".slice(0, 43);
const JWK = { kty: "EC", crv: "P-256", x: "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", y: "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy" };
const candidates = [
  { id: "qlocal01", name: "Uno", adoptable: true },
  { id: "old.ws1", name: "Viejo", adoptable: false, reason: "id_format" },
  { id: "qlocal02", name: "Dos", adoptable: true },
];

/** El motor: candidatos, una prueba por reto y el sello. */
function engine(list = candidates, proof: unknown = undefined) {
  const calls: [string, Record<string, unknown> | undefined][] = [];
  const invoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    calls.push([command, args]);
    if (command === "adoption_candidates") return list as T;
    if (command === "adoption_proof") return (proof ?? { jwk: JWK, jkt: JKT, sig: `sig-${args?.nonce}` }) as T;
    return undefined as T;
  };
  return { invoke, calls, sealed: () => calls.filter(([c]) => c === "adopt_account_workspace").map(([, a]) => a) };
}

type Reply = { status: number; body?: unknown };
/** El servidor: un reto nuevo por petición y la respuesta de `adopt` que se le pida. */
function server(adopt: (body: Record<string, unknown>) => Reply, challenge: () => Reply = () => ({ status: 200 }), platform: unknown[] = []) {
  let n = 0;
  const posts: { path: string; body: Record<string, unknown>; key?: string }[] = [];
  const send = async (_c: string, method: string, path: string, body?: unknown, key?: string) => {
    if (method === "GET" && path === "/v1/identity/me") return { status: 200, body: { id: SUB } };
    // La plataforma ya tiene estos workspaces (GET /v1/workspaces`.
    if (method === "GET" && path.startsWith("/v1/workspaces")) return { status: 200, body: { items: platform, next_cursor: null } };
    assert.equal(method, "POST");
    posts.push({ path, body: body as Record<string, unknown>, key });
    if (path === "/v1/workspaces/adopt/challenge") {
      const reply = challenge();
      return reply.status === 200 && reply.body === undefined ? { status: 200, body: { nonce: String(++n).padStart(43, "N"), expires_at: "2026-11-19T00:01:00Z" } } : reply;
    }
    assert.equal(path, "/v1/workspaces/adopt");
    return adopt(body as Record<string, unknown>);
  };
  return { send, posts, adopts: () => posts.filter((p) => p.path === "/v1/workspaces/adopt") };
}

const ok = (body: Record<string, unknown>): Reply => ({
  status: 201,
  body: { id: body.engine_workspace_id === "qlocal01" ? "5001" : "5002", engine_workspace_id: body.engine_workspace_id, org: "org_free", possession: { jkt: JKT } },
});

test("a server without the route, with adoption off or without a personal org cuts without sealing", async () => {
  const cases: [string, Reply][] = [
    ["404", { status: 404 }],
    ["501", { status: 501 }],
    ["503 adoption_disabled", { status: 503, body: { code: "adoption_disabled" } }],
    ["409 adoption_requires_personal", { status: 409, body: { code: "adoption_requires_personal" } }],
    ["409 adoption_requires_free", { status: 409, body: { code: "adoption_requires_free" } }],
  ];
  for (const [name, reply] of cases) {
    // En el reto.
    const cause = reply.status === 404 || reply.status === 501 ? "adoption_route_missing" : (reply.body as { code: string }).code;
    let e = engine();
    let s = server(ok, () => reply);
    let { memory, pending } = prefs();
    const atChallenge = await adoptLocals(e.invoke, {}, s.send, free, memory, pending, SUB);
    assert.deepEqual({ ...atChallenge, failed: [] }, { adopted: [], already: [], refused: [], failed: [], unavailable: true, cause, attempted: 1 }, `reto ${name}`);
    assert.equal(s.posts.length, 1, "corta en el primero");
    assert.equal(e.calls.filter(([c]) => c === "adoption_proof").length, 0, "sin reto no se firma");
    // En la adopción.
    e = engine();
    s = server(() => reply);
    ({ memory, pending } = prefs());
    const atAdopt = await adoptLocals(e.invoke, {}, s.send, free, memory, pending, SUB);
    assert.deepEqual({ ...atAdopt, failed: [] }, { adopted: [], already: [], refused: [], failed: [], unavailable: true, cause, attempted: 1 }, `adopt ${name}`);
    assert.equal(e.sealed().length, 0);
    assert.deepEqual(pending.list(), []);
  }
  // Un 503 sin `adoption_disabled` es pasajero: sigue con el siguiente.
  const e = engine();
  const s = server(() => ({ status: 503 }));
  const { memory, pending } = prefs();
  assert.equal((await adoptLocals(e.invoke, {}, s.send, free, memory, pending, SUB)).unavailable, false);
  assert.equal(s.adopts().length, 2);
});

test("409 id_taken is not asked again, and a rejected proof or another 409 is retried with a new challenge", async () => {
  const e = engine();
  const { memory, pending } = prefs();
  const taken = server(() => ({ status: 409, body: { code: "id_taken" } }));
  assert.deepEqual((await adoptLocals(e.invoke, {}, taken.send, free, memory, pending, SUB)).refused.map((failure) => failure.name), ["Uno", "Dos"], "se dice cuáles");
  await adoptLocals(e.invoke, {}, taken.send, free, memory, pending, SUB);
  assert.equal(taken.adopts().length, 2, "una vez por cada candidato, y no se repite");
  // El rechazo es de esa organización: con el Free de otro correo se intenta.
  await adoptLocals(e.invoke, {}, taken.send, { context_id: "c-other", org: "org_other" }, memory, pending, SUB);
  assert.equal(taken.adopts().length, 4);
  for (const reply of [{ status: 403, body: { code: "adoption_proof_invalid" } }, { status: 409, body: { code: "version_conflict" } }]) {
    const e2 = engine(candidates.slice(0, 1));
    const s = server(() => reply);
    const p = prefs();
    await adoptLocals(e2.invoke, {}, s.send, free, p.memory, p.pending, SUB);
    await adoptLocals(e2.invoke, {}, s.send, free, p.memory, p.pending, SUB);
    assert.equal(s.adopts().length, 2, `${reply.body.code} se repite en el siguiente repaso`);
    assert.notEqual(s.adopts()[0].body.proof, s.adopts()[1].body.proof);
    assert.equal(e2.sealed().length, 0);
  }
  assert.equal(e.sealed().length, 0);
});

test("a bad challenge or a bad engine proof is not sent, and a reply that does not match what was asked is not sealed", async () => {
  for (const challenge of [{ status: 200, body: { nonce: "corto" } }, { status: 200, body: {} }, { status: 201, body: { nonce: "N".repeat(43) } }]) {
    const s = server(ok, () => challenge);
    const p = prefs();
    await adoptLocals(engine(candidates.slice(0, 1)).invoke, {}, s.send, free, p.memory, p.pending, SUB);
    assert.equal(s.adopts().length, 0, JSON.stringify(challenge));
  }
  for (const proof of [{ jwk: { ...JWK, d: "secreto" }, jkt: JKT, sig: "s" }, { jwk: JWK, sig: "s" }, { jwk: JWK, jkt: "corto", sig: "s" }, { jwk: JWK, jkt: `${JKT}x`, sig: "s" }, { jwk: { ...JWK, x: "corta" }, jkt: JKT, sig: "s" }, { jwk: { ...JWK, crv: "P-384" }, jkt: JKT, sig: "s" }, null]) {
    const s = server(ok);
    const p = prefs();
    await adoptLocals(engine(candidates.slice(0, 1), proof ?? "nada").invoke, {}, s.send, free, p.memory, p.pending, SUB);
    assert.equal(s.adopts().length, 0, JSON.stringify(proof));
  }
  const e = engine(candidates.slice(0, 1));
  const p = prefs();
  for (const body of [
    { id: "5001", engine_workspace_id: "qotro999" },
    { id: "5001", org: "org_ajena" },
    { id: "abc" },
    { id: 2 ** 60 },
    { id: "0" },
  ]) await adoptLocals(e.invoke, {}, server(() => ({ status: 201, body: { ...body, possession: { jkt: JKT } } })).send, free, p.memory, p.pending, SUB);
  assert.equal(e.sealed().length, 0, "ninguna de esas respuestas se sella");
  await adoptLocals(e.invoke, {}, server(() => ({ status: 201, body: { id: 5001, engine_workspace_id: "qlocal01", org: "org_free", possession: { jkt: JKT } } })).send, free, p.memory, p.pending, SUB);
  assert.equal(e.sealed().length, 1);
});

test("without a known person the sub comes from /v1/identity/me, and without it nothing is asked", async () => {
  const e = engine(candidates.slice(0, 1));
  const s = server(ok);
  const p = prefs();
  assert.deepEqual((await adoptLocals(e.invoke, {}, s.send, free, p.memory, p.pending)).adopted.map((claimed) => claimed.id), ["qlocal01"]);
  assert.equal(e.calls.find(([c]) => c === "adoption_proof")?.[1]?.sub, SUB);
  let asked = 0;
  const nobody = async (_c: string, method: string) => { asked++; return method === "GET" ? { status: 401 } : { status: 200 }; };
  const q = prefs();
  assert.deepEqual(await adoptLocals(engine().invoke, {}, nobody, free, q.memory, q.pending), { adopted: [], already: [], refused: [], failed: [{ id: "old.ws1", name: "Viejo", reason: "id_format" }], unavailable: false, cause: "no_person", attempted: 0 });
  assert.equal(asked, 1, "solo la lectura de la persona");
});

test("the window keeps the adoption report for the notice, with names, causes and retry", async () => {
  globalThis.localStorage ??= (() => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 } as Storage;
  })();
  const list = [{ id: "qlocal01", name: "Uno", adoptable: true }, { id: "qlocal02", name: "Dos", adoptable: true }];
  const invoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> =>
    (command === "machine_list" ? [{ id: "local", local: true, features: ["account_workspace_v1", "account_adoption_v1", "account_adoption_proof_v1"] }]
      : command === "adoption_candidates" ? list
      : command === "adoption_proof" ? { jwk: JWK, jkt: JKT, sig: `sig-${args?.nonce}` }
      : command === "list_workspaces" ? { workspaces: [] } : undefined) as T;
  let challenge = 503;
  let n = 0;
  const send = async (_c: string, method: string, path: string, body?: unknown) => {
    if (method === "GET" && path === "/v1/identity/me") return { status: 200, body: { id: SUB } };
    if (method === "GET" && path.startsWith("/v1/workspaces")) return { status: 200, body: { items: [], next_cursor: null } };
    if (path === "/v1/workspaces/adopt/challenge") return challenge === 503 ? { status: 503, body: { code: "adoption_disabled" } } : { status: 200, body: { nonce: String(++n).padStart(43, "N") } };
    return { status: 201, body: { id: String(5000 + n), engine_workspace_id: (body as { engine_workspace_id: string }).engine_workspace_id, org: "org_free", possession: { jkt: JKT } } };
  };
  const accounts = createAccountWorkspaces(invoke, true, () => {});
  const groups = [{ context_id: "ctx-1", org: "org_free", org_name: "Cuenta de Ana", plan: "free", personal: true }];
  await accounts.refresh(groups, send, () => SUB);
  assert.equal(accounts.adoptionReport()?.cause, "adoption_disabled");
  assert.equal(accounts.adoptionReport()?.unavailable, true);
  assert.equal(accounts.adoptionReport()?.org_name, "Cuenta de Ana");
  // Reintentar en la misma sesión: el aviso no espera al siguiente inicio de sesión.
  challenge = 200;
  accounts.clearAdoptionUnavailable();
  await accounts.refresh(groups, send, () => SUB);
  assert.deepEqual(accounts.adoptionReport()?.adopted.map((claimed) => claimed.name), ["Uno", "Dos"]);
  assert.equal(accounts.adoptionReport()?.unavailable, false);
});

test("one already in the platform and one new: only the new one is claimed", async () => {
  const e = engine([{ id: "qlocal01", name: "Viejo", adoptable: true }, { id: "qlocal02", name: "Nuevo", adoptable: true }]);
  const s = server(ok, undefined, [{ id: "5001", engine_workspace_id: "qlocal01", version: 1 }]);
  const { memory, pending } = prefs();
  const result = await adoptLocals(e.invoke, {}, s.send, free, memory, pending, SUB);
  assert.deepEqual(result.already.map((claimed) => claimed.id), ["qlocal01"], "el que ya está solo se sella");
  assert.deepEqual(result.adopted.map((claimed) => claimed.id), ["qlocal02"], "el nuevo sí se reclama");
  assert.deepEqual(s.adopts().map((post) => post.body.engine_workspace_id), ["qlocal02"], "no se duplica el que ya estaba");
});

test("the adoption target is the personal organization, never a team that happens to be Free", async () => {
  const groups = [
    { context_id: "c-team", org: "org_team", plan: "free", org_name: "Equipo" },
    { context_id: "c-personal", org: "org_personal", plan: "pro", org_name: "Cuenta de Ana" },
  ];
  const me = (organizations: unknown[]) => async () => ({ status: 200, body: { id: SUB, organizations } });
  assert.equal((await adoptionTargetOf(groups, me([{ id: "org_team", type: "team" }, { id: "org_personal", type: "personal" }])) as { org: string }).org, "org_personal", "no depende del plan");
  assert.equal(await adoptionTargetOf(groups, me([{ id: "org_team", type: "team" }, { id: "org_personal", type: "personal" }, { id: "org_other", type: "personal" }])), undefined, "dos personales: elige la persona");
  // Un identity anterior no manda `type`: decide la marca `personal` del contexto, nunca el plan Free.
  assert.equal((await adoptionTargetOf([{ context_id: "c", org: "org_free", plan: "free", personal: true }], me([{ id: "org_free" }])) as { org: string }).org, "org_free");
  assert.equal(await adoptionTargetOf([{ context_id: "c", org: "org_free", plan: "free" }], me([{ id: "org_free" }])), undefined, "Free sin marca no es personal");
});

// Merged from account-add-return.test.ts
{
const group = (id: string, ids: string[]) => ({ context_id: id, org: id, org_name: id.toUpperCase(), available: ids.map((id) => ({ id })), added: new Set(ids) });
test("return waits for attributed added rows and counts once", () => {
  const flow = createAccountReturn(() => {});
  const attempt = flow.begin(["old"]); flow.returned(attempt);
  assert.equal(flow.take([group("old", ["a"]), { ...group("new", ["b", "c"]), available: null }]), null);
  assert.deepEqual(flow.take([group("old", ["a"]), group("new", ["b", "c"])]), { ids: ["b", "c"], organizations: ["NEW"] });
  assert.equal(flow.take([group("new", ["b", "c"])]), null);
});
test("cancellation is silent and a new add replaces the pending result", () => {
  const flow = createAccountReturn(() => {});
  for (const detail of ["cancelled", "access_denied", "expired", "timeout"]) { const attempt = flow.begin([]); flow.failed(attempt, { detail }); assert.equal(flow.state(), null); }
  const old = flow.begin([]); const current = flow.begin(["old"]);
  flow.failed(old, { detail: "network" }); assert.equal(flow.state()?.phase, "pending");
  flow.returned(old); assert.equal(flow.state()?.phase, "pending");
  flow.failed(current, { detail: "network" }); assert.equal(flow.state()?.phase, "error");
});
test("web return restores the public snapshot from this tab", () => {
  const values = new Map<string, string>();
  const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  createAccountReturn(() => {}, store).begin(["old"]);
  const flow = createAccountReturn(() => {}, store);
  assert.deepEqual(flow.take([group("new", ["w"])]), { ids: ["w"], organizations: ["NEW"] });
  assert.equal(values.size, 0);
});

test("wrapped cancellation causes stay silent and specific error codes resolve to their message", async () => {
  const flow = createAccountReturn(() => {});
  for (const cause of [
    { code: "cancelled" },
    { error: "cancelled" },
    { what: { clave: "danil.error.cancelled" } },
    "cancelled",
  ]) {
    const attempt = flow.begin([]);
    flow.failed(attempt, cause);
    assert.equal(flow.state(), null);
  }

  const { accountAddErrorBody, canRetryAccountAddError, shouldShowAccountAddError } = await import(
    "../../../../packages/shell/src/shell/account-return-error.ts"
  );
  const catalog: Record<string, string> = {
    "danil.error.too_many_contexts": "Max 20 orgs",
    "danil.error.browser": "Could not open browser",
    "danil.error.unavailable": "Service unavailable",
    "danil.error.timeout": "Timed out",
    "shell.workspaces.add_failed_body": "Check connection",
  };
  const translate = (key: string) => catalog[key] ?? key;

  assert.equal(shouldShowAccountAddError("cancelled"), false);
  assert.equal(shouldShowAccountAddError("browser"), true);
  assert.equal(shouldShowAccountAddError("unavailable"), true);
  assert.equal(shouldShowAccountAddError(undefined), true);

  assert.equal(accountAddErrorBody("browser", translate), "Could not open browser");
  assert.equal(accountAddErrorBody("unavailable", translate), "Service unavailable");
  assert.equal(accountAddErrorBody("timeout", translate), "Timed out");
  assert.equal(accountAddErrorBody("too_many_contexts", translate), "Max 20 orgs");
  assert.equal(accountAddErrorBody("network", translate), "Check connection");
  assert.equal(accountAddErrorBody(undefined, translate), "Check connection");

  assert.equal(canRetryAccountAddError("too_many_contexts"), false);
  assert.equal(canRetryAccountAddError("browser"), true);
  assert.equal(canRetryAccountAddError("unavailable"), true);
});
}

// Merged from account-requests.test.ts
{
const acme: ContextGroup = { context_id: "c-acme", org: "org_acme", org_name: "Acme", plan: "pro", role: "admin", family: "f", email: "a@example.com" };

test("orgs.list includes the role and distinguishes organizations with the same name", () => {
  const twin = { ...acme, org: "org_twin", email: "b@example.com", role: "member" };
  assert.deepEqual(listOrgs([acme, twin]), [
    { org: "org_acme", name: "Acme", role: "admin", email: "a@example.com" },
    { org: "org_twin", name: "Acme", role: "member", email: "b@example.com" },
  ]);
});

test("the app settles CLI requests without creating a workspace", async () => {
  let queue = [{ request_id: "create", op: "workspace.create", key: "create" }, { request_id: "list", op: "orgs.list", key: "list" }];
  const settled: unknown[] = [];
  const invoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    if (command === "account_request_take") { const rows = queue; queue = []; return rows as T; }
    assert.equal(command, "account_request_settle");
    settled.push(args);
    return undefined as T;
  };
  const requests = createAccountRequests(invoke, { groups: () => [acme] });
  await Promise.all([requests.pump(), requests.pump()]);
  assert.deepEqual(settled, [
    { requestId: "create", error: { code: "unavailable" } },
    { requestId: "list", result: [{ org: "org_acme", name: "Acme", role: "admin" }] },
  ]);
});
}

// Merged from account-transfers.test.ts
{
/**
 * Traslados entre organizaciones (plan de cuentas § 8): el catálogo declara la
 * cuenta nueva con `moved_from`, la ventana vuelve a sellar y deja pendiente la
 * unión del Free router con la cuenta nueva, que se reintenta hasta que pasa.
 */

const local = [
  { id: "qmoved01", account: { org: "org_old", account_id: "10" } },
  { id: "qstays01", account: { org: "org_old", account_id: "11" } },
];

function memoryPending() {
  const store = new Map<string, unknown>();
  return prefsPendingUnions((key, fallback) => (store.has(key) ? structuredClone(store.get(key)) : fallback) as never, (key, value) => store.set(key, value));
}

test("the catalog declares a move with the same engine id and moved_from; anything else is left alone", () => {
  const items = [
    { id: "20", org: "org_new", engine_workspace_id: "qmoved01", moved_from: "10" },
    { id: "21", org: "org_new", engine_workspace_id: "qstays01" },
    { id: "22", org: "org_new", engine_workspace_id: "qother01", moved_from: "99" },
    { id: "23", org: "org_new", engine_workspace_id: "qstays01", moved_from: "77" },
    { id: "24", org: "org_new", engine_workspace_id: "qmoved01", moved_from: { account_id: "10" }, archived: true },
  ];
  assert.deepEqual(movesFor(local, "org_new", "c-new", items), [
    { id: "qmoved01", context: "c-new", from: { org: "org_old", account_id: "10" }, to: { org: "org_new", account_id: "20" } },
  ]);
  assert.deepEqual(movesFor(local, "org_new", "c-new", [{ id: 30, engine_workspace_id: "qmoved01", moved_from: { org: "org_old", account_id: 10 } }]),
    [{ id: "qmoved01", context: "c-new", from: { org: "org_old", account_id: "10" }, to: { org: "org_new", account_id: "30" } }]);
  assert.deepEqual(movesFor(local, "org_new", "c-new", [{ id: "30", engine_workspace_id: "qmoved01", moved_from: { org: "org_other", account_id: "10" } }]), [], "otra organización de origen");
  assert.deepEqual(movesFor(local, "org_new", "c-new", [{ id: "30", engine_workspace_id: "qmoved01", moved_from: 2 ** 53 + 2 }]), [], "un número que perdió precisión");
  assert.deepEqual(movesFor([{ id: "qmoved01", account: { org: "org_new", account_id: "20" } }], "org_new", "c-new", items), [], "ya está sellado en la nueva");
  assert.deepEqual(movesFor(local, "org_new", "c-new", [{ id: "20", org: "org_new", engine_workspace_id: "qmoved01" }]), [], "un servidor sin moved_from");
});

test("reseal goes first and a failed union is retried on the next pass with the new account", async () => {
  const calls: [string, Record<string, unknown> | undefined][] = [];
  let unionFails = true;
  let resealFails = false;
  const invoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    calls.push([command, args]);
    if (command === "reseal_account_workspace" && resealFails) throw { detail: "account_conflict" };
    if (command === "set_free_router_union" && unionFails) throw { detail: "unavailable" };
    return undefined as T;
  };
  const pending = memoryPending();
  const move = { id: "qmoved01", context: "c-new", from: { org: "org_old", account_id: "10" }, to: { org: "org_new", account_id: "20" } };
  const person = (context: string) => (context === "c-new" ? "user_1" : null);
  assert.equal(await applyMoves(invoke, { "x-terminus-machine": "m1" }, [move], pending), 1);
  await retryUnions(invoke, { "x-terminus-machine": "m1" }, pending, person);
  assert.deepEqual(calls.map(([c]) => c), ["reseal_account_workspace", "set_free_router_union"]);
  assert.deepEqual(pending.list(), [{ id: "qmoved01", context: "c-new", org: "org_new", account_id: "20" } satisfies PendingUnion]);
  // El siguiente repaso: el catálogo ya no declara traslado (ya está sellado), pero la unión sigue pendiente.
  calls.length = 0;
  unionFails = false;
  await retryUnions(invoke, { "x-terminus-machine": "m1" }, pending, person);
  assert.deepEqual(calls, [["set_free_router_union", { "x-terminus-machine": "m1", workspace: "qmoved01", platformAccount: "20", org: "org_new", sub: "user_1" }]]);
  assert.deepEqual(pending.list(), []);
  // Un re-sellado que falla no deja unión pendiente.
  calls.length = 0;
  resealFails = true;
  assert.equal(await applyMoves(invoke, {}, [move], pending), 0);
  assert.deepEqual(pending.list(), []);
});
}

// Merged from account-welcome.test.ts
{
function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

test("the sign-in is remembered once per computer; the retired «local» answer asks again", () => {
  const store = memory();
  assert.equal(accountWelcomeAnswered(store), false);
  rememberAccountWelcome("connected", store);
  assert.equal(store.data.get(ACCOUNT_WELCOME_KEY), "connected");
  assert.equal(accountWelcomeAnswered(store), true);
  store.setItem(ACCOUNT_WELCOME_KEY, "local");
  assert.equal(accountWelcomeAnswered(store), false, "«Continuar sin cuenta» no longer exists (F1.2)");
  store.setItem(ACCOUNT_WELCOME_KEY, "otra cosa");
  assert.equal(accountWelcomeAnswered(store), false, "an unknown value asks again");
});

test("the screen is offered only on a first run without an answer", () => {
  assert.equal(offerAccountWelcome(true, false), true);
  assert.equal(offerAccountWelcome(true, true), false);
  assert.equal(offerAccountWelcome(false, false), false);
});

test("downloads point at danil.ai/download with the stable names, this computer first", () => {
  assert.deepEqual(
    DESKTOP_DOWNLOADS.map((d) => d.url),
    [
      "https://danil.ai/download/Danil-macOS.dmg",
      "https://danil.ai/download/Danil-Windows-Setup.exe",
      "https://danil.ai/download/Danil-Linux-x86_64.AppImage",
    ],
  );
  assert.equal(platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "windows");
  assert.equal(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)"), "macos");
  assert.equal(platformOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), null);
  assert.equal(platformOf("Mozilla/5.0 (Linux; Android 15)"), null);
  assert.equal(downloadsFor("Mozilla/5.0 (Windows NT 10.0)")[0].platform, "windows");
  assert.equal(downloadsFor("Mozilla/5.0 (iPhone)")[0].platform, "macos", "a phone keeps the default order");
});
}
}

// Merged from select-busy.test.ts
{
/**
 * `busy` (danil-engine#507): el motor está ligando workspaces y no tuvo el turno para cambiar de
 * organización. Es transitorio: se reintenta un par de veces y, si sigue, se dice sin pantalla de error.
 */

const none = async () => {};

test("busy is recognised as an error or as a reply, and nothing else is", () => {
  assert.equal(isBusy({ detail: "busy" }), true);
  assert.equal(isBusy({ code: "busy", status: 409 }), true);
  assert.equal(isBusy({ status: 409, body: { code: "busy" } }), true);
  assert.equal(isBusy("busy"), true, "the engine may reject with the bare code");
  assert.equal(isBusy({ status: 409, body: { code: "organization_auth_required" } }), false);
  assert.equal(isBusy({ status: 200, body: {} }), false);
  assert.equal(isBusy(null), false);
});

test("retryBusy tries again twice with a short wait, then gives up with busy", async () => {
  const waits: number[] = [];
  let calls = 0;
  const ok = await retryBusy(async () => { calls++; if (calls < 3) throw { detail: "busy" }; return "done"; }, { wait: async (ms) => void waits.push(ms) });
  assert.equal(ok, "done");
  assert.deepEqual(waits, [500, 1000]);
  calls = 0;
  await assert.rejects(retryBusy(async () => { calls++; throw { detail: "busy" }; }, { wait: none }), (e) => isBusy(e));
  assert.equal(calls, 3, "one try and two retries");
  calls = 0;
  await assert.rejects(retryBusy(async () => { calls++; throw { status: 404, code: "organization_not_found" }; }, { wait: none }));
  assert.equal(calls, 1, "anything else is not retried");
});

test("opening the personal org treats busy as transient: retried, then left for the background", async () => {
  const groups = [{ context_id: "ctx-danil", org: "org_danil", email: "ana@danil.ai" }];
  const me = { status: 200, body: { id: "p", organizations: [{ id: "org_personal", type: "personal" }] } };
  let selects = 0;
  const send = async (_c: string, method: string, path: string) => {
    if (method === "GET") return me;
    selects++;
    if (path === "/v1/identity/organizations/select") throw { detail: "busy" };
    return { status: 404 };
  };
  const logged: unknown[] = [];
  const outcome = await openPersonal(groups, send, async () => groups, (...a) => void logged.push(a), { wait: none });
  assert.deepEqual(outcome, { kind: "retry", cause: "busy" }, "not «later»: it is tried again");
  assert.equal(selects, 3);
  assert.deepEqual(logged, [], "busy is not an unexpected answer");
  // La vuelta a la organización activa tras adoptar también espera su turno.
  let restores = 0;
  const opener = createPersonalOpener({
    send: async (_c, method, path) => { if (method === "GET") return me; if (path === "/v1/identity/organizations/select") { restores++; return restores < 2 ? { status: 409, body: { code: "busy" } } : { status: 200, body: {} }; } return { status: 404 }; },
    reread: async () => [...groups, { context_id: "ctx-personal", org: "org_personal", email: "ana@danil.ai" }],
    defaultContext: () => "ctx-danil",
    groups: () => groups,
    log: () => {},
    wait: none,
  });
  assert.equal((await opener.open(groups)).kind, "open");
  restores = 0;
  await opener.adopted();
  assert.equal(restores, 2, "the restore retried busy once and went through");
});
}
