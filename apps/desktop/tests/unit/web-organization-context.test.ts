import assert from "node:assert/strict";
import test from "node:test";
import { webOrganizations } from "../../src/web/organization-context.ts";
import { PlatformSessionError } from "../../../../packages/session/src/platform-session.ts";
import { awaitingWorkspace, readWorkspaces, retryWait, sessionExit, workspaceCache } from "../../../../packages/session/src/session-wait.ts";

{
const NEW_ORG = { id: "org_N", name: "Personal", plan: "free", role: "owner" };
const CAPS = { contract: "mvp-v1", items: [{ name: "identity.organizations", version: 1, status: "available" }] };
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const authRequired = Object.assign(new Error("Edge HTTP 409"), { status: 409, code: "organization_auth_required" });

function memoryStore() {
  const map = new Map<string, string>();
  return { map, get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}

function edge(select: () => Promise<Response>) {
  return {
    call: async (path: string) => path === "capabilities" ? ok(CAPS) : ok({ items: [NEW_ORG], next_cursor: null, active_organization_id: null }),
    mutation: async () => select(),
  };
}

test("organization_auth_required signs in once and marks that organization", async () => {
  const store = memoryStore();
  let signIns = 0;
  const orgs = webOrganizations(edge(() => Promise.reject(authRequired)) as never, { signal: new AbortController().signal, store, signIn: () => signIns++, onSelected: () => {}, redeem: async () => ({}), now: () => 1_000_000 });
  orgs.report(authRequired);
  orgs.report(authRequired);
  assert.equal(signIns, 1, "a single redirect from this page");
  assert.equal(store.map.get("danil.web.org-auth.current"), "1000000");
  assert.equal(orgs.reauth.needed(), false);
});

test("reaching the organization context clears the guard", async () => {
  const store = memoryStore();
  store.setItem("danil.web.org-auth.org_N", "1");
  store.setItem("other", "kept");
  let selected = 0;
  const orgs = webOrganizations(edge(async () => ok({ organization: NEW_ORG, workspace: null })) as never, { signal: new AbortController().signal, store, signIn: () => assert.fail("no sign-in"), onSelected: () => selected++, redeem: async () => ({}) });
  orgs.load();
  for (let i = 0; i < 20 && selected === 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(selected, 1, "one organization and none active is selected by itself");
  assert.equal(store.map.has("danil.web.org-auth.org_N"), false);
  assert.equal(store.map.get("other"), "kept");
  orgs.stop();
});

test("once blocked, the same 409 three minutes later still does not redirect by itself", async () => {
  const store = memoryStore();
  store.setItem("danil.web.org-auth.current", String(1_000_000));
  let clock = 1_000_000 + 60_000;
  let signIns = 0;
  const orgs = webOrganizations(edge(() => Promise.reject(authRequired)) as never, { signal: new AbortController().signal, store, signIn: () => signIns++, onSelected: () => {}, redeem: async () => ({}), now: () => clock });
  orgs.report(authRequired);
  assert.equal(orgs.reauth.needed(), true);
  clock = 1_000_000 + 60_000 + 180_000;
  orgs.report(authRequired);
  assert.equal(signIns, 0, "no automatic redirect while blocked");
  assert.equal(orgs.reauth.needed(), true);
});

test("a redemption refused for organization context resolves it and retries once with the same key", async () => {
  const keys: string[] = [];
  let selected = false;
  const refused = Object.assign(new Error("Edge HTTP 403"), { status: 403, code: "organization_selection_required" });
  const orgs = webOrganizations(edge(async () => { selected = true; return ok({ organization: NEW_ORG, workspace: null }); }) as never, {
    signal: new AbortController().signal, store: memoryStore(), signIn: () => assert.fail("no sign-in"), onSelected: () => {},
    redeem: async (_code, key) => { keys.push(key); if (!selected) throw refused; return { machine: { state: "provisioning" } } as never; },
  });
  const reply = await orgs.redeem("FREE-2026", "attempt-1");
  assert.deepEqual(reply, { machine: { state: "provisioning" } });
  assert.deepEqual(keys, ["attempt-1", "attempt-1"], "one retry, with the same Idempotency-Key");
  orgs.stop();
});

}

// Merged from web-session-wait.test.ts
{
const memory = () => {
  const entries = new Map<string, string>();
  return { entries, get length() { return entries.size; }, key: (i: number) => [...entries.keys()][i] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); }, removeItem: (key: string) => { entries.delete(key); } };
};

test("signing out during a retry cancels it and stays leaving until the logout answers", async () => {
  const log: string[] = [];
  let answer!: () => void;
  const exit = sessionExit({ closed: () => false, cancel: () => log.push("cancel"), logout: () => new Promise<void>((resolve) => { answer = resolve; }), signedOut: () => log.push("done"), unavailable: () => log.push("failed") });
  const leaving = exit.leave();
  assert.equal(exit.leaving(), true, "a late reply sees the exit in progress");
  void exit.leave();
  answer();
  await leaving;
  assert.deepEqual(log, ["cancel", "done"], "one cancel, one exit, even with two clicks");
  assert.equal(exit.leaving(), false);
});

test("a failed logout keeps the session and lets the person try again; a 401 counts as signed out", async () => {
  let calls = 0;
  let unavailable = 0;
  const exit = sessionExit({ closed: () => false, cancel: () => {}, logout: async () => { calls++; throw new Error("offline"); }, signedOut: () => assert.fail("not signed out"), unavailable: () => unavailable++ });
  await exit.leave();
  assert.equal(exit.leaving(), false);
  assert.equal(unavailable, 1);
  await exit.leave();
  assert.equal(calls, 2);
  let out = 0;
  const expired = sessionExit({ closed: () => false, cancel: () => {}, logout: async () => { throw new PlatformSessionError(401, null); }, signedOut: () => out++, unavailable: () => assert.fail("a 401 is not a failure") });
  await expired.leave();
  assert.equal(out, 1);
});

test("an empty or not-yet-contextual list does not block mounting, and a 401 still exits", async () => {
  const failed: unknown[] = [];
  assert.deepEqual(await readWorkspaces(async () => { throw new PlatformSessionError(503, null); }, ["kept"], (cause) => failed.push(cause)), ["kept"]);
  assert.equal(failed.length, 1);
  await assert.rejects(readWorkspaces(async () => { throw new PlatformSessionError(401, null); }, [], () => assert.fail("a 401 is not swallowed")), /401|Edge/);
});

test("Retry-After only lengthens the wait", () => {
  assert.equal(retryWait(new PlatformSessionError(503, "30"), 1000), 30_000);
  assert.equal(retryWait(new PlatformSessionError(503, "1"), 8000), 8000);
  assert.equal(retryWait(new Error("offline"), 4000), 4000);
});

test("the window waits for a workspace while identity has none or the list is still empty", () => {
  assert.equal(awaitingWorkspace(undefined, true, 0), false, "no profile yet: not mounted");
  assert.equal(awaitingWorkspace({ workspace: null }, false, 0), true);
  assert.equal(awaitingWorkspace({ workspace: null }, true, 1), false, "a listed workspace is ready to select");
  assert.equal(awaitingWorkspace({ workspace: "21" }, true, 0), true);
  assert.equal(awaitingWorkspace({ workspace: "21" }, false, 0), false, "without the workspaces route the list does not count");
  assert.equal(awaitingWorkspace({ workspace: "21" }, true, 1), false);
});

test("a workspace that arrives after mounting moves reads and writes out of «unselected»", () => {
  const store = memory();
  const cache = workspaceCache(store, "user_N", "unselected");
  cache.storage.setItem("tasks", "before");
  cache.rescope("21");
  assert.equal(cache.storage.getItem("tasks"), null, "the unselected entry is not read as the workspace");
  cache.storage.setItem("tasks", "after");
  assert.equal(store.getItem("danil.web.user_N.21.tasks"), "after");
  assert.equal(store.getItem("danil.web.user_N.unselected.tasks"), "before");
  cache.clear();
  cache.storage.setItem("tasks", "late");
  assert.deepEqual([...store.entries.keys()], [], "logout erases every workspace of the person and revokes late writes");
});
}
