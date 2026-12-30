/**
 * Free router v8, cliente de interfaz (1d): el recorrido de 8 pasos del contrato
 * RPC1 `free_router_platform_v1` contra un borde y un motor simulados.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createFreeRouterPlatform,
  supportsPlatformFreeRouter,
  type EdgeSend,
  type EngineCall,
  type FreeRouterScope,
} from "../../../../packages/features/settings/src/queries/free-router-platform.ts";

const SCOPE: FreeRouterScope = { account: "42", org: "org_A", sub: "user_A", workspace: "q3ce37ff" };
const BASE = "/v1/workspaces/42/free-router";
const POLICY = { version: 3, policy_id: "d9386cbf", providers: ["kilo", "vercel", "reflection"] };

type Sent = { method: string; path: string; body?: unknown; key?: string };
type Called = { command: string; args: Record<string, unknown> };

type Answer = { status: number; body?: unknown; retryAfterMs?: number };

function lab(overrides: { edge?: (r: Sent, n: number) => Answer | Promise<Answer> | undefined; engine?: (c: Called) => unknown } = {}) {
  const sent: Sent[] = [];
  const called: Called[] = [];
  let now = 1_000_000;
  const timers: { at: number; run: () => void }[] = [];
  const edge: EdgeSend = async (method, path, body, key) => {
    const r = { method, path, ...(body === undefined ? {} : { body }), ...(key ? { key } : {}) };
    const n = sent.filter((s) => s.method === method && s.path === path).length;
    sent.push(r);
    const custom = overrides.edge?.(r, n);
    if (custom) return custom;
    if (method === "GET" && path === BASE) return { status: 200, body: { offered: true, policy: POLICY, consent: { accepted: true, revision: 2 } } };
    if (method === "PUT" && path === `${BASE}/consent`) return { status: 200, body: { accepted: true, revision: 2 } };
    if (method === "DELETE" && path === `${BASE}/consent`) return { status: 200, body: { accepted: false, revision: 3 } };
    if (method === "POST" && path === `${BASE}/engine-workspaces/q3ce37ff/challenge`) return { status: 200, body: { nonce: "central-nonce-AAAA", expires_at: "x" } };
    if (method === "PUT" && path === `${BASE}/engine-workspaces/q3ce37ff`) return { status: 200, body: { assignment_id: "fra_1", binding_id: "frb_1" } };
    if (method === "POST" && path === `${BASE}/grant`) return { status: 200, body: { grant: `jws.${n}`, expires_at: new Date(now + 120_000).toISOString() } };
    if (method === "DELETE" && path.startsWith(`${BASE}/engine-workspaces/q3ce37ff/bindings/`)) return { status: 204 };
    return { status: 404, body: { code: "route_not_found" } };
  };
  const engine: EngineCall = async (command, args) => {
    called.push({ command, args });
    const custom = overrides.engine?.({ command, args });
    if (custom !== undefined) return custom;
    if (command === "set_free_router_union") return { owner: args.sub ?? null, platform: !!args.platformAccount };
    if (command === "prove_free_router_binding") return { jwk: { kty: "EC", crv: "P-256", x: "x", y: "y" }, sig: "sig" };
    if (command === "free_router_binding") return { jkt: "jkt", nonce: `local-nonce-${called.length}` };
    if (command === "set_free_router_grant") return { sealed: true };
    if (command === "clear_free_router_grant") return null;
    if (command === "release_free_router_owner") return { released: [{ workspace: "q3ce37ff", platformAccount: "42", bindings: ["frb_1"] }] };
    throw { code: "free_router.invalid_request" };
  };
  const clock = {
    now: () => now,
    schedule: (run: () => void, ms: number) => {
      const t = { at: now + ms, run };
      timers.push(t);
      return () => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
    },
    async advance(ms: number) {
      const until = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > until) break;
        timers.shift();
        now = next.at;
        next.run();
        for (let i = 0; i < 200; i++) await Promise.resolve();
      }
      now = until;
      for (let i = 0; i < 200; i++) await Promise.resolve();
    },
  };
  let keys = 0;
  // Las esperas entre reintentos avanzan el reloj sin dormir; las renovaciones van por `schedule`.
  const sleep = async (ms: number) => { now += ms; };
  const router = createFreeRouterPlatform({ edge, engine, now: clock.now, schedule: clock.schedule, sleep, key: () => `key-${++keys}`, budgetMs: 20_000 });
  return { router, sent, called, clock };
}

const _route = (s: Sent) => `${s.method} ${s.path.replace(BASE, "…")}`;

test("the engine announces the platform Free router only with free_router_platform_v1", () => {
  assert.equal(supportsPlatformFreeRouter({ service_features: ["free_router_platform_v1"] }), true);
  assert.equal(supportsPlatformFreeRouter({ service_features: ["something_else"] }), false);
  assert.equal(supportsPlatformFreeRouter({}), false);
  assert.equal(supportsPlatformFreeRouter(null), false);
});

test("an expired or reused challenge asks for a new one once, never resending the old proof", async () => {
  const { router, sent, called } = lab({
    edge: (r, n) => (r.method === "PUT" && r.path.endsWith("/engine-workspaces/q3ce37ff") && n === 0 ? { status: 409, body: { code: "binding_proof_invalid" } } : undefined),
  });
  await router.link(SCOPE);
  assert.equal(sent.filter((s) => s.path.endsWith("/challenge")).length, 2);
  assert.equal(called.filter((c) => c.command === "prove_free_router_binding").length, 2);
  const puts = sent.filter((s) => s.method === "PUT");
  assert.notEqual(puts[0].key, puts[1].key, "a new proof is a new intention");
});

test("a renewal rejected for a stale generation stops: a revoked generation is never restored", async () => {
  let refuse = false;
  const { router, sent, clock } = lab({
    engine: (c) => {
      if (c.command === "set_free_router_grant" && refuse) throw { code: "free_router.grant.stale_nonce" };
      return undefined;
    },
  });
  await router.link(SCOPE);
  await router.grant(SCOPE);
  refuse = true;
  await clock.advance(61_000);
  await clock.advance(600_000);
  assert.equal(sent.filter((s) => s.path === `${BASE}/grant`).length, 3, "one retry with a fresh nonce, then it stops");
});

test("signing out drops local authority at once, then deletes this session's bindings", async () => {
  const { router, sent, called, clock } = lab({
    edge: (r) => (r.method === "DELETE" && r.path.includes("/bindings/") ? { status: 503, retryAfterMs: 1_000 } : undefined),
  });
  await router.link(SCOPE);
  await router.grant(SCOPE);
  await router.signOut("user_A", ["q3ce37ff", "otro"]);
  const release = called.find((c) => c.command === "release_free_router_owner")!;
  assert.deepEqual(release.args, { sub: "user_A", workspaces: ["q3ce37ff", "otro"] }, "the engine releases this person, while the cloud is still failing");
  assert.ok(sent.some((s) => s.method === "DELETE" && s.path === `${BASE}/engine-workspaces/q3ce37ff/bindings/frb_1`));
  assert.equal(sent.some((s) => s.method === "DELETE" && s.path === `${BASE}/consent`), false, "logout is not a consent revocation");
  await clock.advance(600_000);
  assert.equal(sent.filter((s) => s.path === `${BASE}/grant`).length, 1, "no renewal after logout");
  const deletes = sent.filter((s) => s.method === "DELETE" && s.path.includes("/bindings/"));
  assert.ok(deletes.length >= 2, "the binding DELETE is retried within the logout budget");
  assert.ok(deletes.every((d) => d.key === deletes[0].key), "with one key");
  const bound = deletes.length;
  await clock.advance(24 * 3_600_000);
  assert.ok(sent.filter((s) => s.method === "DELETE" && s.path.includes("/bindings/")).length - bound <= 1, "the retries have a budget");
});

test("a grant answer that arrives after logout is never installed", async () => {
  let answer!: (v: Answer) => void;
  const { router, called } = lab({
    edge: (r) => (r.path === `${BASE}/grant` ? new Promise<Answer>((resolve) => { answer = resolve; }) : undefined),
  });
  await router.link(SCOPE);
  const pending = router.grant(SCOPE);
  for (let i = 0; i < 200; i++) await Promise.resolve();
  await router.signOut("user_A", []);
  answer({ status: 200, body: { grant: "jws.late", expires_at: new Date(Date.now() + 120_000).toISOString() } });
  await assert.rejects(pending, (e: { code?: string }) => e.code === "stale");
  assert.equal(called.some((c) => c.command === "set_free_router_grant"), false);
});

test("reading the state tolerates a route that is not deployed yet and fails closed on unknown deciding values", async () => {
  const { router, sent } = lab({
    edge: (r, n) => {
      if (r.method !== "GET") return undefined;
      if (n < 2) return n === 0 ? { status: 404, body: null } : { status: 501, body: null };
      return { status: 200, body: { offered: "maybe", policy: POLICY, consent: { accepted: true, revision: 1 } } };
    },
  });
  assert.deepEqual(await router.read("42"), { kind: "unavailable", code: "free_router_unavailable" });
  assert.equal(sent.filter((s) => s.method === "GET").length, 3, "404 and 501 are retried until the route appears");
});

const failOnce = (code: string, command = "set_free_router_grant") => {
  let failed = false;
  return (c: Called) => {
    if (c.command === command && !failed) { failed = true; throw code; }
    return undefined;
  };
};

test("a different jkt from the engine means a restarted engine: relink before asking for a grant", async () => {
  let restarted = false;
  const { router, sent, clock } = lab({
    engine: (c) => (c.command === "free_router_binding" ? { jkt: restarted ? "jkt-2" : "jkt-1", nonce: `n-${Math.random()}` } : undefined),
  });
  await router.link(SCOPE);
  await router.grant(SCOPE);
  restarted = true;
  await clock.advance(61_000);
  assert.equal(sent.filter((s) => s.path.endsWith("/challenge")).length, 2, "the renewal relinked");
  assert.equal(sent.filter((s) => s.path === `${BASE}/grant`).length, 2);
});

test("wrong_owner or owner_required restores this session's union once and retries", async () => {
  for (const [code, command] of [["free_router.grant.wrong_owner", "set_free_router_grant"], ["free_router.owner_required", "free_router_binding"]]) {
    const { router, called } = lab({ engine: failOnce(code, command) });
    await router.link(SCOPE);
    await router.grant(SCOPE);
    const unions = called.filter((c) => c.command === "set_free_router_union");
    assert.equal(unions.length, 2, code);
    assert.deepEqual(unions[1].args, { workspace: "q3ce37ff", platformAccount: "42", org: "org_A", sub: "user_A" });
    assert.equal(called.filter((c) => c.command === "set_free_router_grant").at(-1) !== undefined, true);
  }
});

test("the scope comes only from a row of the active organization of the same /v1/workspaces answer", async () => {
  const { platformScope } = await import("../../../../packages/features/settings/src/queries/free-router-platform.ts");
  const list = {
    active_workspace_id: "42",
    items: [
      { id: "42", org: "org_A1", name: "Activa", role: "owner" },
      { id: "43", org: "org_A1", name: "Misma org", role: "member" },
      { id: "77", org: "org_B2", name: "Otra org", role: "owner" },
    ],
  };
  assert.deepEqual(platformScope(list, "43", "user_A", "q3ce37ff"), { account: "43", org: "org_A1", sub: "user_A", workspace: "q3ce37ff" });
  assert.equal(platformScope(list, "77", "user_A", "q3ce37ff"), null, "another organization needs an organization switch first");
  assert.equal(platformScope({ ...list, active_workspace_id: null }, "42", "user_A", "q3ce37ff"), null, "without an active row there is no org to trust");
  assert.equal(platformScope({ ...list, active_workspace_id: "999" }, "42", "user_A", "q3ce37ff"), null);
  assert.equal(platformScope({ active_workspace_id: "42", items: [{ id: "42", org: "Danil", name: "x" }] }, "42", "user_A", "q3ce37ff"), null, "an org that is not a WorkOS id fails closed");
  assert.equal(platformScope(list, "042", "user_A", "q3ce37ff"), null);
  assert.equal(platformScope(list, "42", "persona", "q3ce37ff"), null);
  assert.equal(platformScope(list, "42", "user_A", "a.b"), null, "an engine workspace outside the contract pattern cannot be assigned");
});

test("after a window restart the engine's release names the bindings to delete, even ones this window never linked", async () => {
  const { router, sent, called } = lab({
    engine: (c) => (c.command === "release_free_router_owner"
      ? { released: [{ workspace: "q3ce37ff", platformAccount: "42", bindings: ["frb_1", "frb_2"] }, { workspace: "bad.id", platformAccount: "42", bindings: ["x"] }, { workspace: "w2", platformAccount: "0", bindings: ["y"] }] }
      : undefined),
  });
  await router.signOut("user_A", ["q3ce37ff", "w2"]);
  assert.equal(called.filter((c) => c.command === "release_free_router_owner").length, 1);
  assert.deepEqual(sent.filter((s) => s.method === "DELETE").map((s) => s.path).sort(), [
    `${BASE}/engine-workspaces/q3ce37ff/bindings/frb_1`,
    `${BASE}/engine-workspaces/q3ce37ff/bindings/frb_2`,
  ], "ids outside the contract are never put in a path");
});

test("an engine without release_free_router_owner falls back to closing this window's unions", async () => {
  const { router, called } = lab({ engine: (c) => { if (c.command === "release_free_router_owner") throw "unknown_command"; return undefined; } });
  await router.link(SCOPE);
  await router.signOut("user_A", ["q3ce37ff"]);
  const union = called.filter((c) => c.command === "set_free_router_union").at(-1)!;
  assert.deepEqual(union.args, { workspace: "q3ce37ff" });
});

/** Un motor con varios workspaces, como el de verdad: `release_free_router_owner` suelta a la persona en todos. */
function shared() {
  const owners: Record<string, string | null> = {};
  let hold: { workspace: string; go: Promise<void> } | null = null;
  const sent: string[] = [];
  const router = createFreeRouterPlatform({
    edge: async (method, path) => {
      if (method === "DELETE") { sent.push(path); return { status: 204 }; }
      if (path.endsWith("/challenge")) return { status: 200, body: { nonce: "central-nonce" } };
      if (path.endsWith("/grant")) return { status: 200, body: { grant: "jws", expires_at: new Date(Date.now() + 120_000).toISOString() } };
      const [, account, workspace] = /workspaces\/(\d+)\/free-router\/engine-workspaces\/([^/]+)$/.exec(path) ?? [];
      return { status: 200, body: { assignment_id: `fra_${account}`, binding_id: `frb_${workspace}` } };
    },
    engine: async (command, args) => {
      const workspace = args.workspace as string;
      if (command === "set_free_router_union") {
        if (args.sub && hold?.workspace === workspace) { const { go } = hold; hold = null; await go; }
        owners[workspace] = (args.sub as string) ?? null;
      }
      if (command === "release_free_router_owner") for (const id of Object.keys(owners)) if (owners[id] === args.sub) owners[id] = null;
      if (command === "free_router_binding") return { jkt: "jkt", nonce: "nonce" };
      if (command === "prove_free_router_binding") return { jwk: {}, sig: "sig" };
      return { released: [] };
    },
    schedule: () => () => {},
    sleep: () => new Promise((r) => setTimeout(r, 5)),
  });
  const holdUnion = (workspace: string) => { let go = () => {}; hold = { workspace, go: new Promise<void>((r) => { go = r; }) }; return () => go(); };
  return { router, owners, sent, holdUnion };
}
const W1 = { account: "42", org: "org_A", sub: "user_A", workspace: "w1" };
const W2 = { account: "43", org: "org_B", sub: "user_A", workspace: "w2" };

test("leaving one organization keeps the same person's Router in the others of that engine", async () => {
  const { router, owners, sent } = shared();
  await router.ensure(W1);
  await router.ensure(W2);
  await router.signOut("user_A", [], "org_A");
  assert.deepEqual(owners, { w1: null, w2: "user_A" });
  assert.deepEqual(sent, ["/v1/workspaces/42/free-router/engine-workspaces/w1/bindings/frb_w1"]);
  assert.deepEqual(router.links(), [W2]);
});

test("a late union is undone in its own workspace, and never over a link made after signing back in", async () => {
  const other = shared();
  let go = other.holdUnion("w1");
  const first = other.router.ensure(W1).catch((e: { code: string }) => e.code);
  await other.router.signOut("user_A", []);
  await other.router.ensure(W2);
  go();
  assert.equal(await first, "stale");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(other.owners, { w1: null, w2: "user_A" });

  const same = shared();
  go = same.holdUnion("w1");
  const old = same.router.ensure(W1).catch((e: { code: string }) => e.code);
  await same.router.signOut("user_A", []);
  await same.router.ensure(W1);
  go();
  assert.equal(await old, "stale");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(same.owners, { w1: "user_A" });

  // Vuelve a entrar mientras la salida aún espera esa unión.
  const during = shared();
  go = during.holdUnion("w1");
  const pending = during.router.ensure(W1).catch(() => {});
  const out = during.router.signOut("user_A", []);
  await during.router.ensure(W1);
  await out;
  assert.deepEqual(during.owners, { w1: "user_A" });
  go();
  await pending;
});

test("a cut while asking for another pass does not start a new link; a link that no longer works does", async () => {
  let failure: unknown = null;
  const { router, sent } = lab({ engine: (c) => { if (c.command === "free_router_binding" && failure) { const e = failure; failure = null; throw e; } return undefined; } });
  const links = () => sent.filter((s) => s.path.endsWith("/challenge")).length;
  await router.ensure(SCOPE);
  assert.equal(links(), 1);
  failure = { code: "machine_off" };
  await assert.rejects(router.ensure(SCOPE));
  assert.equal(links(), 1);
  failure = { code: "command_failed", detail: "free_router.grant.wrong_engine" };
  await router.ensure(SCOPE);
  assert.equal(links(), 2);
});
