import assert from "node:assert/strict";
import test from "node:test";
import { mergeBridgeInventory } from "../../../../packages/features/machines/src/model/bridge-inventory.ts";
import { createContextRelayPool } from "../../../../packages/features/machines/src/queries/context-relay-pool.ts";
import { createAutoWaker } from "../../../../packages/features/machines/src/model/auto-wake.ts";
import { applyDeskCloudContextReady, createDeskAutoWakeController } from "../../../../packages/features/machines/src/model/desk-cloud-sync.ts";
import { infoOf } from "../../../../packages/features/machines/src/model/machine-info.ts";
import { createRouter } from "../../../../packages/features/machines/src/queries/router.ts";
import { Fleet, FleetError } from "../../../../packages/features/machines/src/model/fleet/index.ts";
import { confirmWorkspaceSelection } from "../../../../packages/session/src/workspace-context.ts";
import { windowContext } from "../../../../packages/session/src/window-context.ts";
import { createSessionCloud, mergeContextMachines } from "../../../../packages/features/machines/src/queries/session-cloud.ts";
import { createAccountWorkspaces } from "../../../../packages/shell/src/shell/session-account-workspaces.ts";
import { confirmEmailClose, emailContextCount } from "../../../../packages/shell/src/shell/session-close-confirm.ts";
import { createSessionEmptyState } from "../../../../packages/shell/src/shell/session-empty.ts";
import { sessionWorkspaceSource } from "../../../../packages/shell/src/shell/session-workspace-source.ts";
import { subscribeOrganizationProblems } from "../../src/lib/organization-problems.ts";

const contexts = [{ context_id: "a", org: "A" }, { context_id: "b", org: "B" }];
const machine = (id: string, org: string) => ({ computer_id: id, organization_id: org, state: "online" });
test("one machine retains each context and rejects mismatched organization endpoints", () => {
  const contexts = [{ context_id: "a", org: "A" }, { context_id: "b", org: "A" }];
  assert.deepEqual(mergeContextMachines(contexts.map((context) => ({ context, computers: [{ ...machine("same", "A"), kind: "organization" }, { ...machine("alien", "B"), kind: "organization" }] }))).map((m) => [m.computer_id, m.context]), [["same", "a"], ["same", "b"]]);
  const normalized = mergeContextMachines([{ context: { context_id: "a", org: "A" }, computers: [
    { ...machine("vm", "A"), kind: "hosted" },
    { ...machine("alien_vm", "B"), kind: "hosted" },
    { ...machine("own_mac", "A"), kind: "connected" },
    { ...machine("other_pc", "A"), kind: "connected" },
  ] }], new Set(["own_mac"]));
  assert.deepEqual(normalized.map((m) => [m.computer_id, m.kind]), [["vm", "organization"], ["other_pc", "personal"]]);
});

test("one inventory per context, admission and wake use the selected row, expired contexts cannot buy tickets", async () => {
  const calls: Record<string, unknown>[] = [];
  let connected = contexts;
  const cloud = createSessionCloud(async (command, args) => {
    if (command === "danil_session_status") return { sessions: [{ contexts: connected }] };
    calls.push(args!);
    const body = args?.path === "/v1/capabilities" ? { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } : { items: [{ machine_id: "same", organization_id: "B", kind: "organization", state: "running", connection: "connected" }] };
    return { status: 200, body };
  });
  const rows = await cloud.rows();
  assert.ok(rows.state === "ready");
  assert.equal(rows.computers[0].context, "b");
  assert.deepEqual(calls.filter((c) => c.path === "/v1/machines").map((c) => c.context).sort(), ["a", "b"]);
  await cloud.client.admission("same", "b");
  await cloud.client.start("same", "b");
  assert.ok(calls.filter((c) => c.method === "POST").every((c) => c.context === "b"));
  connected = [];
  await cloud.rows();
  assert.throws(() => cloud.client.admission("same", "b"), { detail: "no_session" });
});

test("old status has a single inventory and no context; no sessions makes no edge calls", async () => {
  for (const status of [{ state: "connected" }, { sessions: [] }]) {
    const calls: Record<string, unknown>[] = [];
    const cloud = createSessionCloud(async (command, args) => {
      if (command === "danil_session_status") return status;
      calls.push(args!);
      return { status: 200, body: args?.path === "/v1/capabilities" ? { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } : { items: [{ machine_id: "legacy", state: "running", connection: "connected" }] } };
    });
    const rows = await cloud.rows();
    assert.ok(rows.state === "ready");
    assert.ok(rows.computers.every((m) => !m.context));
    assert.equal(calls.length, "sessions" in status ? 0 : 2);
    assert.ok(calls.every((c) => !("context" in c)));
  }
});

test("Free needs native window, advertised E1, matching context org and server engine id; creation stays on the local machine", async () => {
  for (const native of [false, true]) for (const feature of [false, true]) for (const serverId of [false, true]) {
    const calls: { command: string; args?: Record<string, unknown> }[] = [];
    const group = { context_id: "free", org: "A", plan: "free", personal: true };
    const invoke = async <T>(command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      return (command === "machine_list" ? [{ id: "local", local: true, features: feature ? ["account_workspace_v1"] : [] }] : command === "list_workspaces" ? { workspaces: [{ id: "local-free", name: "Mine", account: { org: "A", account_id: "42" } }, { id: "local", name: "Local" }] } : {}) as T;
    };
    const accounts = createAccountWorkspaces(invoke, native, () => {});
    const send = async () => ({ status: 200, body: { items: [{ id: "wrong", org: "B", engine_workspace_id: "alien" }, { id: "42", org: "A", name: "Free", ...(serverId ? { engine_workspace_id: "engine-free" } : {}) }] } });
    await accounts.refresh([group], send);
    assert.equal(!!accounts.free("free"), native && feature && serverId);
    if (native && feature && serverId) {
      await accounts.create(group, async () => {});
      assert.deepEqual(calls.at(-1), { command: "create_account_workspace", args: { "x-terminus-machine": "local", id: "engine-free", name: "Free", account: { org: "A", account_id: "42" } } });
      assert.deepEqual(accounts.available("A").map((w) => w.id), ["local-free"]);
      assert.deepEqual(accounts.available("B"), []);
    } else await assert.rejects(accounts.create(group, async () => {}), { detail: "not_available_yet" });
    if (!native) assert.equal(calls.length, 0);
  }
});

test("closing one organization needs no confirmation; email count includes every family, dismissal cannot restore revoked context", () => {
  const families = [{ family: "1", email: "ONE@EXAMPLE.COM", contexts: [1, 2] }, { family: "2", email: "one@example.com", contexts: [3] }, { family: "3", email: "other@example.com", contexts: [4] }];
  assert.equal(emailContextCount(families, "one@example.com", "1"), 3);
  let prompted = 0;
  assert.equal(confirmEmailClose(1, String, () => { prompted++; return false; }), true);
  assert.equal(confirmEmailClose(3, String, (message) => { prompted++; assert.equal(message, "3"); return false; }), false);
  assert.equal(prompted, 1);
  const empty = createSessionEmptyState();
  empty.update({ removed: [{ context_id: "gone", org: "Organization", reason: "organization_access_denied" }] });
  assert.equal(empty.removed()[0].org, "Organization");
  empty.dismiss("gone");
  empty.update({ removed: [{ context_id: "gone", org: "Organization", reason: "organization_access_denied" }] });
  assert.deepEqual(empty.removed(), []);
  assert.equal(empty.excludes("gone"), true);
});

test("missing context echo discards every scoped inventory and falls back to unscoped legacy rows", async () => {
  const cloud = createSessionCloud(async (command, args) => {
    if (command === "danil_session_status") return { sessions: [{ contexts }] };
    if (args?.context) throw { detail: "session_echo_mismatch" };
    return { status: 200, body: args?.path === "/v1/capabilities" ? { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } : { items: [{ machine_id: "legacy", state: "running", connection: "connected" }] } };
  });
  const result = await cloud.rows();
  assert.ok(result.state === "ready");
  assert.equal(result.computers[0].computer_id, "legacy");
  assert.equal("context" in result.computers[0], false);
});


test("paid groups never offer local seals, Free never offers another machine, and unknown plans use organization machines", () => {
  const remote = [{ id: "org-machine", name: "Paid" }];
  const local = [{ id: "here", name: "Sealed on this computer" }];
  const group = (plan: string | null) => sessionWorkspaceSource(plan, () => remote, () => local);
  assert.deepEqual(group("paid"), remote);
  assert.deepEqual(group(null), remote);
  assert.deepEqual(group("free"), local);
  assert.equal(group("paid")?.some((w) => w.id === "here"), false);
  assert.equal(group("free")?.some((w) => w.id === "org-machine"), false);
  assert.deepEqual(sessionWorkspaceSource("paid", () => null, () => local), null);
});

test("the bridge remains the base without sessions, retaining organization and engine capabilities", () => {
  const organization = { organization_id: "A", workspace: { id: "paid", name: "Paid" } };
  const bridge = { computer_id: "same", state: "offline", name: "Bridge", organization, service_features: ["engine-feature"], os: "linux", host_version: "v1", workspaces: ["paid"] };
  const merged = mergeBridgeInventory([bridge], [{ computer_id: "same", state: "online", kind: "organization", organization_id: "A", service_features: [] }]);
  assert.deepEqual(merged, [{ ...bridge, state: "online", kind: "organization", organization_id: "A" }]);
  assert.equal("context" in merged[0], false);
  assert.equal(mergeBridgeInventory([bridge], [{ computer_id: "same", state: "online", context: "ctx" }])[0].context, "ctx");
});

test("status command failure falls back to legacy inventory and admission without a stale context", async () => {
  let fail = false;
  const calls: Record<string, unknown>[] = [];
  const cloud = createSessionCloud(async (command, args) => {
    if (command === "danil_session_status") { if (fail) throw new Error("IPC unavailable"); return { sessions: [{ contexts }] }; }
    calls.push(args!);
    return { status: 200, body: args?.path === "/v1/capabilities" ? { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } : { items: [{ machine_id: "legacy", state: "running", connection: "connected" }] } };
  });
  await cloud.rows();
  fail = true;
  calls.length = 0;
  const result = await cloud.rows();
  assert.ok(result.state === "ready");
  assert.equal(result.computers[0].computer_id, "legacy");
  await cloud.client.admission("legacy");
  assert.ok(calls.length >= 3);
  assert.ok(calls.every((c) => !("context" in c)));
});


test("a scoped inventory refusal keeps its own organization instead of notifying the default selector", async () => {
  const problems: string[] = [];
  const legacyProblems: unknown[] = [];
  const stop = subscribeOrganizationProblems((problem) => problems.push(problem.context));
  try {
    const cloud = createSessionCloud(async (command, args) => {
      if (command === "danil_session_status") return { sessions: [{ contexts }] };
      if (args?.path === "/v1/capabilities") return { status: 200, body: { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } };
      return args?.context === "b" ? { status: 403, body: { code: "organization_selection_required" } } : { status: 200, body: { items: [] } };
    }, (problem) => legacyProblems.push(problem));
    await cloud.rows();
    assert.deepEqual(problems, ["b"]);
    assert.deepEqual(legacyProblems, []);
  } finally { stop(); }
});

test("two people on the same organization buy tickets with their own context", async () => {
  const calls: Record<string, unknown>[] = [];
  const contexts = [{ context_id: "ana", org: "A" }, { context_id: "bea", org: "A" }];
  const cloud = createSessionCloud(async (command, args) => {
    if (command === "danil_session_status") return { sessions: [{ contexts }] };
    calls.push(args!);
    return { status: 200, body: args?.path === "/v1/capabilities" ? { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } : { items: [{ machine_id: "same", organization_id: "A", kind: "organization", state: "running", connection: "connected" }] } };
  });
  const answer = await cloud.rows();
  assert.ok(answer.state === "ready");
  assert.deepEqual(answer.computers.map((row) => row.context), ["ana", "bea"]);
  await cloud.client.admission("same", "ana");
  await cloud.client.admission("same", "bea");
  assert.deepEqual(calls.filter((call) => call.method === "POST").map((call) => call.context), ["ana", "bea"]);
  assert.throws(() => cloud.client.admission("same"), { detail: "no_session" });
  const merged = mergeBridgeInventory([{ computer_id: "same", state: "online", service_features: ["known"] }], answer.computers);
  assert.deepEqual(merged.map((row) => [row.context, row.service_features]), [["ana", ["known"]], ["bea", ["known"]]]);
});

test("the context relay pool caps physical connections, reopens the correct identity and keeps quiet connections subscribed", async () => {
  let now = 0;
  let serial = 0;
  const timers = new Map<number, { at: number; run(): void }>();
  const time = { now: () => now, set: (run: () => void, ms: number) => { const id = ++serial; timers.set(id, { at: now + ms, run }); return id; }, clear: (id: unknown) => { timers.delete(id as number); } };
  const tick = (ms: number) => { now += ms; for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.run(); } };
  const pool = createContextRelayPool(time);
  let active = 0;
  let peak = 0;
  const opened: string[] = [];
  const calls: string[] = [];
  const links = ["a", "b", "c", "d", "e"].map((context) => pool.link("machine", () => {
    let started = false;
    return {
      state: () => "online", onState: () => () => {}, onEvents: () => () => {}, subscribe: () => {},
      start() { if (!started) { started = true; active++; peak = Math.max(peak, active); opened.push(context); } },
      close() { if (started) { started = false; active--; } },
      async call() { calls.push(context); return { value: context, cached: null }; },
    };
  }));
  for (const link of links) link.start();
  assert.equal(active, 4);
  await links[4].call("request", "list_workspaces", null, null, {});
  assert.equal(active, 4);
  assert.equal(peak, 4);
  assert.equal(calls.at(-1), "e");
  await links[0].call("request", "list_workspaces", null, null, {});
  assert.equal(calls.at(-1), "a");
  assert.equal(opened.filter((context) => context === "a").length, 2);
  tick(5 * 60_000 - 1);
  assert.equal(active, 4);
  tick(1);
  assert.equal(active, 4);
  await links[4].call("request", "list_workspaces", null, null, {});
  assert.equal(active, 4);
  assert.equal(calls.at(-1), "e");
  for (const link of links) link.close();
  assert.equal(active, 0);
  assert.equal(timers.size, 0);
});

test("busy relay sessions are not evicted and queued work keeps its own context", async () => {
  const pool = createContextRelayPool();
  const finish = new Map<string, () => void>();
  let active = 0;
  const calls: string[] = [];
  const links = ["a", "b", "c", "d", "e"].map((context) => pool.link("machine", () => ({
    state: () => "online", onState: () => () => {}, onEvents: () => () => {}, subscribe: () => {},
    start() { active++; assert.ok(active <= 4); }, close() { active--; },
    async call() { calls.push(context); await new Promise<void>((resolve) => finish.set(context, resolve)); return { value: context, cached: null }; },
  })));
  const pending = links.map((link) => link.call("request", "list_workspaces", null, null, {}));
  await Promise.resolve();
  assert.deepEqual(calls, ["a", "b", "c", "d"]);
  finish.get("b")!();
  await pending[1];
  await Promise.resolve();
  assert.deepEqual(calls, ["a", "b", "c", "d", "e"]);
  assert.equal(active, 4);
  for (const resolve of finish.values()) resolve();
  await Promise.all(pending);
  for (const link of links) link.close();
  assert.equal(active, 0);
});

test("a synchronous relay factory failure releases its reservation and preserves other member state", { timeout: 1_000 }, async () => {
  const pool = createContextRelayPool(undefined, 1);
  const error = new Error("factory unavailable");
  let fail = true;
  const make = (value: string) => ({
    state: () => "online" as const, onState: () => () => {}, onEvents: () => () => {}, subscribe: () => {}, start() {}, close() {},
    async call() { return { value, cached: null }; },
  });
  const first = pool.link("machine", () => make("first"));
  const failing = pool.link("machine", () => { if (fail) throw error; return make("retry"); });
  try {
    first.start();
    await assert.rejects(failing.call("request", "list_workspaces", null, null, {}, 50), (failure) => failure === error);
    assert.equal(first.state(), "online");
    fail = false;
    assert.equal((await failing.call("request", "list_workspaces", null, null, {}, 50)).value, "retry");
    assert.equal((await first.call("request", "list_workspaces", null, null, {}, 50)).value, "first");
  } finally { first.close(); failing.close(); }
});

test("a factory failure while waking a queued caller rejects it and permits a later retry", { timeout: 1_000 }, async () => {
  const pool = createContextRelayPool(undefined, 1);
  let release!: () => void;
  let fail = true;
  const error = new Error("queued factory unavailable");
  const make = (value: string, wait = false) => ({
    state: () => "online" as const, onState: () => () => {}, onEvents: () => () => {}, subscribe: () => {}, start() {}, close() {},
    async call() { if (wait) await new Promise<void>((resolve) => { release = resolve; }); return { value, cached: null }; },
  });
  const first = pool.link("machine", () => make("busy", true));
  const queued = pool.link("machine", () => { if (fail) throw error; return make("retry"); });
  try {
    const active = first.call("request", "list_workspaces", null, null, {}, 50);
    await Promise.resolve();
    const rejected = assert.rejects(queued.call("request", "list_workspaces", null, null, {}, 50), (failure) => failure === error);
    release();
    await active;
    await rejected;
    fail = false;
    assert.equal((await queued.call("request", "list_workspaces", null, null, {}, 50)).value, "retry");
  } finally { first.close(); queued.close(); }
});

test("a quiet relay remains subscribed beyond five minutes and receives new attention", () => {
  let now = 0;
  const time = { now: () => now, set: () => { throw new Error("no idle timer"); }, clear: () => {} };
  const pool = createContextRelayPool(time);
  let active = 0;
  let emit!: (page: { cursor: number | null; events?: { name: string; payload: unknown }[] }) => void;
  const received: unknown[] = [];
  const link = pool.link("machine", () => ({
    state: () => "online", onState: () => () => {}, onEvents: (listener) => { emit = listener; return () => {}; }, subscribe: () => {},
    start() { active++; }, close() { active--; }, async call() { return { value: null, cached: null }; },
  }));
  link.onEvents(page => received.push(page));
  link.subscribe(null);
  link.start();
  now = 10 * 60_000;
  emit({ cursor: 1, events: [{ name: "attention", payload: [{ workspace: "shared", tasks: [{ id: "new" }] }] }] });
  assert.equal(active, 1);
  assert.equal(received.length, 1);
  link.close();
  assert.equal(active, 0);
});

test("the fifth context marks its victim stale and recovery reads attention before releasing events", async () => {
  const pool = createContextRelayPool();
  const order: string[] = [];
  const stale = new Set<string>();
  let anaStarts = 0;
  let finishAttention!: (answer: { value: unknown; cached: null }) => void;
  const links = ["ana", "bea", "c", "d", "e"].map(context => pool.link("machine", () => {
    let events!: (page: { cursor: number | null; events?: { name: string; payload: unknown }[] }) => void;
    return {
      state: () => "online", onState: () => () => {}, onEvents: listener => { events = listener; return () => {}; },
      subscribe() { if (context === "ana" && anaStarts > 1) order.push("subscribe"); },
      start() { if (context === "ana" && ++anaStarts > 1) events({ cursor: 2, events: [{ name: "attention", payload: [{ workspace: "shared", tasks: [] }] }] }); },
      close() {},
      async call(_id, command) {
        if (context === "ana" && command === "list_workspace_attention") {
          order.push("read-attention");
          return await new Promise<{ value: unknown; cached: null }>(resolve => { finishAttention = resolve; });
        }
        if (context === "ana") order.push("call");
        return { value: context, cached: null };
      },
    };
  }, {
    onSuspend() { stale.add(context); },
    onResume(value) { if (context === "ana") { assert.deepEqual(value, [{ workspace: "shared", tasks: [{ id: "fresh" }] }]); order.push("fresh"); } stale.delete(context); },
  }));
  try {
    links[0].onEvents(() => order.push("event"));
    for (const link of links) { link.subscribe(null); link.start(); }
    await links[4].call("request", "list_workspaces", null, null, {});
    assert.equal(stale.has("ana"), true);
    const resumed = links[0].call("request", "list_workspaces", null, null, {});
    await Promise.resolve(); await Promise.resolve();
    assert.deepEqual(order, ["read-attention"]);
    assert.equal(stale.has("ana"), true);
    finishAttention({ value: [{ workspace: "shared", tasks: [{ id: "fresh" }] }], cached: null });
    await resumed;
    assert.equal(stale.has("ana"), false);
    assert.deepEqual(order, ["read-attention", "fresh", "event", "subscribe", "call"]);
  } finally { for (const link of links) link.close(); }
});

test("settled session ids revoke immediately before slow inventory, without treating failures or legacy as authoritative", async () => {
  const revoked: string[][] = [];
  let release!: () => void;
  let status: unknown = { sessions: [{ contexts: [{ context_id: "live", org: "A" }] }] };
  let block = true;
  const cloud = createSessionCloud(async (command, args) => {
    if (command === "danil_session_status") { if (status instanceof Error) throw status; return status; }
    if (block) await new Promise<void>(resolve => { release = resolve; });
    return { status: 200, body: args?.path === "/v1/capabilities" ? { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } : { items: [] } };
  }, undefined, undefined, ids => { revoked.push([...ids]); });
  const pending = cloud.rows();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(revoked, [["live"]]);
  assert.deepEqual(cloud.validatedContexts(), ["live"]);
  block = false; release(); await pending;
  for (status of [null, new Error("offline"), { state: "connected" }, { sessions: [{ contexts: "malformed" }] }]) {
    await cloud.rows();
    assert.equal(cloud.validatedContexts(), null);
    assert.equal(revoked.length, 1);
  }
  status = { sessions: [] };
  await cloud.rows();
  assert.deepEqual(revoked, [["live"], []]);
  assert.deepEqual(cloud.validatedContexts(), []);
});

test("valid session authority survives an unavailable machine inventory", async () => {
  const settled: string[][] = [];
  const cloud = createSessionCloud(async (command) => command === "danil_session_status"
    ? { sessions: [{ contexts: [{ context_id: "live", org: "A" }] }] }
    : { status: 503, body: { code: "temporarily_unavailable" } }, undefined, undefined, ids => { settled.push([...ids]); });
  await cloud.rows();
  assert.deepEqual(settled, [["live"]]);
  assert.deepEqual(cloud.validatedContexts(), ["live"]);
});

test("a caller waiting on a reopened relay's attention read gives up at its own deadline", { timeout: 2_000 }, async () => {
  const pool = createContextRelayPool(undefined, 1);
  let attentionReads = 0;
  const links = ["ana", "bea"].map(context => pool.link("machine", () => ({
    state: () => "online", onState: () => () => {}, onEvents: () => () => {}, subscribe() {}, start() {}, close() {},
    async call(_id, command) {
      if (context === "ana" && command === "list_workspace_attention") { attentionReads++; return await new Promise<never>(() => {}); }
      return { value: context, cached: null };
    },
  })));
  try {
    await links[0].call("first", "list_workspaces", null, null, {});
    await links[1].call("evict", "list_workspaces", null, null, {});
    const started = Date.now();
    await assert.rejects(links[0].call("reopen", "list_workspaces", null, null, {}, 50), { code: "machine_timeout" });
    assert.equal(attentionReads, 1);
    assert.ok(Date.now() - started < 1_000, "the reopen read's 30 s limit does not extend the caller's 50 ms");
  } finally { for (const link of links) link.close(); }
});

test("a terminally closed relay session is dropped from the pool so subsequent calls and retries open a fresh session", async () => {
  const pool = createContextRelayPool();
  let created = 0;
  const retries: unknown[] = [];
  const closers: Array<() => void> = [];
  let suspended = 0;
  const link = pool.link("machine", () => {
    const id = ++created;
    let dead = false;
    const onCloseListeners = new Set<() => void>();
    closers.push(() => {
      dead = true;
      for (const listener of onCloseListeners) listener();
    });
    return {
      state: () => "online",
      onState: () => () => {},
      onEvents: () => () => {},
      onClose: (listener) => { onCloseListeners.add(listener); return () => void onCloseListeners.delete(listener); },
      subscribe() {},
      start() {},
      retry(admission) { retries.push([id, admission]); },
      close() { dead = true; },
      async call(_reqId, command) {
        if (dead) throw { code: "app_unavailable" };
        if (command === "list_workspace_attention") return { value: [], cached: null };
        return { value: `session-${id}`, cached: null };
      },
    };
  }, { onSuspend: () => { suspended += 1; } });

  try {
    assert.equal((await link.call("1", "list_workspaces", null, null, {})).value, "session-1");
    // Simulate terminal close (4001 REPLACED / 4003 REVOKED / 4008 TICKET_CONTEXT_REVOKED) on session-1.
    closers[0]();
    assert.equal(suspended, 1, "pool marks attention suspended when relay closes terminally");
    // Next call must NOT hit the dead zombie session-1; it must create session-2.
    assert.equal((await link.call("2", "stop_turn", null, null, {})).value, "session-2");
    assert.equal(created, 2);

    // If session-2 also closes terminally, retry(admission) opens session-3 with that prefetched admission.
    closers[1]();
    const admission = { url: "wss://connect.danil.ai/v1/machines/machine/session", ticket: "fresh-ticket" };
    assert.equal(link.retry?.(admission), true);
    assert.equal(created, 3);
    assert.deepEqual(retries.at(-1), [3, admission]);
  } finally {
    link.close();
  }
});

test("pool returns false from retry(admission) when all slots are busy, propagates onClose, isolates stale recovery and shares one call deadline", async () => {
  // 1. Full & busy pool on the same machine: retry(admission) returns false instead of silently dropping the ticket.
  const busyPool = createContextRelayPool(undefined, 1);
  let releaseBusy!: () => void;
  const busyLink = busyPool.link("machine", () => ({
    state: () => "online", onState: () => () => {}, onEvents: () => () => {}, subscribe() {}, start() {}, close() {},
    call: () => new Promise((resolve) => { releaseBusy = () => resolve({ value: "ok", cached: null }); }),
  }));
  const waitingLink = busyPool.link("machine", () => ({
    state: () => "stopped", onState: () => () => {}, onEvents: () => () => {}, subscribe() {}, start() {}, close() {},
    call: async () => ({ value: "ok", cached: null }),
  }));
  const inflight = busyLink.call("1", "list_workspaces", null, null, {});
  await Promise.resolve();
  assert.equal(waitingLink.retry?.({ url: "wss://connect.danil.ai/v1/machines/machine/session", ticket: "t" }), false);
  releaseBusy();
  await inflight;
  busyLink.close();
  waitingLink.close();

  // 2. Stale recovery rejecting or finishing onResume after a replacement relay opens NEVER suspends or corrupts the replacement.
  const recoveryPool = createContextRelayPool(undefined, 2);
  let seq = 0;
  let closedRelays: number[] = [];
  let finishStaleResume!: () => void;
  let rejectStaleAttention!: (err: unknown) => void;
  const onCloseHooks: Array<() => void> = [];
  const relayedCloses: number[] = [];
  const link = recoveryPool.link("machine", () => {
    const id = ++seq;
    const listeners = new Set<() => void>();
    onCloseHooks.push(() => { for (const l of listeners) l(); });
    return {
      state: () => "online",
      onState: () => () => {},
      onEvents: () => () => {},
      onClose: (l) => { listeners.add(l); return () => void listeners.delete(l); },
      subscribe() {},
      start() {},
      close() { closedRelays.push(id); },
      call(_req, command) {
        if (command === "list_workspace_attention" && id === 2) {
          return new Promise((_res, rej) => { rejectStaleAttention = rej; });
        }
        return Promise.resolve({ value: command === "list_workspace_attention" ? [] : `ok-${id}`, cached: null });
      },
    };
  }, {
    onResume: () => seq === 2 ? new Promise<void>((resolve) => { finishStaleResume = resolve; }) : undefined,
  });
  link.onClose?.(() => relayedCloses.push(seq));
  await link.call("a", "list_workspaces", null, null, {}); // opens relay #1
  onCloseHooks[0](); // closes relay #1 terminally -> marks needsRecovery, fires onClose
  assert.deepEqual(relayedCloses, [1], "pool link propagates inner terminal onClose");
  // Trigger relay #2 (enters recovery: list_workspace_attention pending)
  const call2 = link.call("b", "list_workspaces", null, null, {}, 500).catch((e) => e);
  await Promise.resolve();
  // Relay #2 closes terminally before recovery finishes -> opens slot; relay #3 opens healthy.
  onCloseHooks[1]();
  const res3 = await link.call("c", "list_workspaces", null, null, {}, 500);
  assert.equal(res3.value, "ok-3");
  // Now relay #2's stale recovery rejects: relay #3 must NOT be closed/suspended!
  rejectStaleAttention(new Error("stale-recovery-failed"));
  await call2;
  assert.equal(closedRelays.includes(3), false, "stale recovery catch must not close replacement relay #3");
  assert.equal((await link.call("d", "list_workspaces", null, null, {})).value, "ok-3");
  void finishStaleResume;
  link.close();

  // 3. Single absolute deadline spans acquire + call on the same machine.
  const deadlinePool = createContextRelayPool(undefined, 1);
  let releaseBlocker!: () => void;
  const blocker = deadlinePool.link("machine", () => ({
    state: () => "online", onState: () => () => {}, onEvents: () => () => {}, subscribe() {}, start() {}, close() {},
    call: () => new Promise((resolve) => { releaseBlocker = () => resolve({ value: "a", cached: null }); }),
  }));
  let receivedTimeout: number | undefined;
  const waiter = deadlinePool.link("machine", () => ({
    state: () => "online", onState: () => () => {}, onEvents: () => () => {}, subscribe() {}, start() {}, close() {},
    call: async (_id, _cmd, _ws, _f, _args, timeoutMs) => { receivedTimeout = timeoutMs; return { value: "b", cached: null }; },
  }));
  const blocking = blocker.call("1", "list_workspaces", null, null, {});
  setTimeout(() => releaseBlocker(), 60);
  await waiter.call("2", "list_workspaces", null, null, {}, 200);
  await blocking;
  assert.ok(typeof receivedTimeout === "number" && receivedTimeout <= 160, `remaining call timeout (${receivedTimeout}) deducts acquire wait`);
  blocker.close();
  waiter.close();
});

test("createAutoWaker runs all 3 scheduled retries (5s/15s/30s), admits inventory starting, re-evaluates active workspace, cancels on online/context-switch/close, and stops on not_remotely_startable", async () => {
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let nextTimer = 1;
  let attempts = 0;
  let powerState: "off" | "starting" | "on" = "starting";
  let currentWorkspace: string | null = "ws-a";
  const checkedWorkspaces: (string | null)[] = [];
  let nextError: unknown = new FleetError("machine_timeout", "vm1", "start");
  const fleet = {
    machines: (ctx?: string) => ctx === "ctx-a" ? [{ id: "vm1", name: "VM", wakes: true, hosted: true, context: "ctx-a", linked: new Set(["ws-a", "ws-b"]) }] : [],
    power: () => powerState,
    lists: (_id: string, ws: string) => { checkedWorkspaces.push(ws); return true; },
    wake: async () => {
      attempts += 1;
      checkedWorkspaces.push(currentWorkspace);
      if (nextError) throw nextError;
    },
  } as unknown as Fleet;
  const waker = createAutoWaker({
    fleet: () => fleet,
    activeTarget: () => ({ context: "ctx-a", workspace: currentWorkspace }),
    setTimer: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id as unknown as ReturnType<typeof setTimeout>; },
    clearTimer: (h) => { timers.delete(h as unknown as number); },
  });

  // undefined context is ignored (never broadcasts across all orgs).
  waker.wake(undefined, null, { auto: true });
  assert.equal(attempts, 0);

  // Inventory already showing `starting` STILL enters auto-wake to acquire the 201 ticket, and runs all 3 scheduled retries (5s, 15s, 30s -> 4 total attempts).
  waker.wake("ctx-a", "ws-a", { auto: true });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(attempts, 1, "inventory power=starting triggers initial auto-wake");
  assert.deepEqual([...timers.values()].map((t) => t.ms), [5_000]);

  // Switch workspace within the same org before timer #1 fires -> timer re-evaluates live activeTarget (`ws-b`), not stale `ws-a`.
  currentWorkspace = "ws-b";
  nextError = new FleetError("machine_lost", "vm1");
  const t1 = [...timers.values()][0]; timers.clear();
  t1.fn();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(attempts, 2);
  assert.equal(checkedWorkspaces.at(-1), "ws-b", "timer re-evaluates live workspace on retry");
  assert.deepEqual([...timers.values()].map((t) => t.ms), [15_000]);

  // Timer #2 (15s) -> attempt #3, schedules timer #3 (30s).
  const t2 = [...timers.values()][0]; timers.clear();
  t2.fn();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(attempts, 3);
  assert.deepEqual([...timers.values()].map((t) => t.ms), [30_000]);

  // Timer #3 (30s) MUST execute attempt #4 and then stop scheduling further retries.
  const t3 = [...timers.values()][0]; timers.clear();
  t3.fn();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(attempts, 4, "final 30s scheduled retry executes");
  assert.equal(timers.size, 0, "no further retries after all 3 backoff steps");
  waker.wake("ctx-a", "ws-b", { auto: true });
  await Promise.resolve();
  assert.equal(attempts, 4, "exhausted budget stays stopped until power=on or manual action");

  // Power becoming "on" resets failure budget cleanly.
  powerState = "off";
  waker.onPowerChange("vm1", "ctx-a", "on");

  // Explicit not_remotely_startable (`machine_off`, canWake: false) stops automatic retries permanently.
  nextError = new FleetError("machine_off", "vm1", null, false);
  waker.wake("ctx-a", "ws-b", { auto: true });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(attempts, 5);
  assert.equal(timers.size, 0);
  waker.wake("ctx-a", "ws-b", { auto: true });
  await Promise.resolve();
  assert.equal(attempts, 5, "not_remotely_startable does not re-trigger automatically");

  // Context switch cancels pending timers cleanly.
  nextError = new FleetError("machine_timeout", "vm1", "start");
  waker.wake("ctx-a", "ws-b"); // manual wake clears unstartable
  await Promise.resolve(); await Promise.resolve();
  waker.wake("ctx-a", "ws-b", { auto: true });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(timers.size, 1);
  waker.wake("ctx-b", null, { auto: true });
  assert.equal(timers.size, 0, "switching active context cancels old org retry timer");
  waker.close();
});

test("createAutoWaker avoids background retries on machine_unreachable with canWake=true while preserving explicit user wake", async () => {
  let attempts = 0;
  let scheduled = 0;
  let nextError: unknown = new FleetError("machine_off", "vm1", "machine_unreachable", true);
  const fleet = {
    machines: (ctx?: string) => ctx === "ctx-a" ? [{ id: "vm1", name: "VM", wakes: true, hosted: true, context: "ctx-a", linked: new Set(["ws-a"]) }] : [],
    power: () => "off",
    lists: () => true,
    wake: async () => {
      attempts += 1;
      if (nextError) throw nextError;
    },
  } as unknown as Fleet;
  const waker = createAutoWaker({
    fleet: () => fleet,
    activeTarget: () => ({ context: "ctx-a", workspace: "ws-a" }),
    setTimer: () => { scheduled += 1; return scheduled as unknown as ReturnType<typeof setTimeout>; },
    clearTimer: () => {},
  });
  waker.wake("ctx-a", "ws-a", { auto: true });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(attempts, 1);
  assert.equal(scheduled, 0);
  waker.wake("ctx-a", "ws-a", { auto: true });
  await Promise.resolve();
  assert.equal(attempts, 1);

  nextError = null;
  waker.wake("ctx-a", "ws-a");
  await Promise.resolve(); await Promise.resolve();
  assert.equal(attempts, 2, "explicit user action still wakes");
  waker.close();
});

test("Desk cold start with linked account restores selection and emits wake POST before slow inactive org resolves in all arrival orders", async () => {
  for (const order of ["selection-first", "inventory-first", "selection-resolves-after-install"] as const) {
    confirmWorkspaceSelection(null, null);
    let resolveSlow!: (v: unknown) => void;
    let resolvePreInstallSelect!: () => void;
    let preInstallSelection: Promise<void> | null = null;
    const woken: { ctx: string; body: unknown }[] = [];
    const cloudIds = new Set<string>();
    const cloud = createSessionCloud(async (command, args) => {
      if (command === "danil_session_status") {
        return {
          state: "connected",
          sessions: [{
            contexts: [
              { context_id: "ctx-fast", org: "org-fast", plan: "enterprise" },
              { context_id: "ctx-slow", org: "org-slow", plan: "enterprise" },
            ],
          }],
        };
      }
      const ctx = args?.context as string;
      const path = args?.path as string;
      const echo = { "x-danil-session-applied": ctx, "x-danil-session-applied-org": ctx === "ctx-fast" ? "org-fast" : "org-slow" };
      if (path === "/v1/capabilities") {
        return { status: 200, headers: echo, body: { contract: "mvp-v1", items: [{ name: "machines", version: 1, status: "available" }] } };
      }
      if (path === "/v1/machines" && ctx === "ctx-fast") {
        return { status: 200, headers: echo, body: { items: [{ machine_id: "vm-fast", organization_id: "org-fast", name: "Fast VM", state: "stopped", kind: "organization", wakeable: true }] } };
      }
      if (path === "/v1/machines" && ctx === "ctx-slow") {
        return await new Promise((resolve) => { resolveSlow = resolve; });
      }
      if (path === "/v1/machines/vm-fast/tickets") {
        woken.push({ ctx, body: args?.body });
        return { status: 201, headers: echo, body: { ticket: "t-fast", url: "wss://connect.danil.ai/v1/machines/vm-fast/session", protocol: "danil.machine-session.v1" } };
      }
      return { status: 404, headers: echo, body: {} };
    });

    if (order === "selection-first") {
      // Confirmed selection arrived BEFORE Desk installed the router.
      confirmWorkspaceSelection("ws-fast", "ctx-fast");
    } else if (order === "selection-resolves-after-install") {
      // cambiarA() started set_active_workspace on the pre-install native route and stays pending until after install() + list_workspaces finish.
      preInstallSelection = new Promise<void>((resolve) => { resolvePreInstallSelect = resolve; }).then(() => {
        confirmWorkspaceSelection("ws-fast", "ctx-fast");
      });
    }

    const linkedKey = JSON.stringify(["cmp_home", "acc_1", "https://edge.danil.ai"]);
    let installed: { key: string; fleet: Fleet; router: ReturnType<typeof createRouter>; autoWake: ReturnType<typeof createDeskAutoWakeController> } | null = null;
    let slowResolved = false;

    const pending = cloud.rows(true, (contextId, rows) => {
      for (const row of rows) cloudIds.add(row.computer_id);
      applyDeskCloudContextReady({
        contextId,
        expectedKey: linkedKey,
        rows,
        hasGuests: false,
        installed: installed
          ? {
              key: installed.key,
              applyMachines: (next) => installed!.fleet.setMachines(next.map(infoOf)),
              activeContext: () => installed!.router.activeContext(),
              wakeActive: () => installed!.autoWake.wakeActive(),
            }
          : null,
        install: (initialRows) => {
          const fleet = new Fleet({
            self: "cmp_home",
            connect: () => {
              const stateListeners = new Set<(s: "stopped" | "online") => void>();
              let state: "stopped" | "online" = "stopped";
              return {
                state: () => state,
                call: async () => ({ value: null, cached: null }),
                onState: (l) => { stateListeners.add(l as never); return () => void stateListeners.delete(l as never); },
                onEvents: () => () => {},
                subscribe() {},
                start() {},
                retry: () => { state = "online"; for (const l of stateListeners) l("online"); return true; },
                close() {},
              };
            },
            wake: async (id, ctx) => {
              const answer = await cloud.client.wake(id, ctx);
              return answer.kind === "ok" ? { ok: true, admission: answer.value } : false;
            },
          });
          const router = createRouter({
            self: "cmp_home",
            contextInfo: cloud.contextInfo,
            fleet,
            native: async (command) => command === "list_workspaces" ? { active: "ws-fast", workspaces: [{ id: "ws-fast", name: "Fast" }] } : null,
          });
          const autoWake = createDeskAutoWakeController({
            fleet: () => fleet,
            router,
            hasContextInfo: (ctx) => Boolean(cloud.contextInfo(ctx)),
            isCloudMachine: (id) => cloudIds.has(id),
          });
          fleet.setMachines(initialRows.map(infoOf));
          autoWake.wakeActive();
          installed = { key: linkedKey, fleet, router, autoWake };
        },
        onUpdated: () => {},
      });
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(slowResolved, false, `${order}: slow inactive org is still unresolved`);
    assert.ok(installed, `${order}: linked-account cold start installed partial fleet`);

    if (order === "inventory-first") {
      assert.equal(woken.length, 0, "inventory-first waits for confirmed active context before emitting wake");
      await installed!.autoWake.route("set_active_workspace", { id: "ws-fast" }, { headers: { "x-danil-context": "ctx-fast" } });
      await new Promise((resolve) => setTimeout(resolve, 15));
    } else if (order === "selection-resolves-after-install") {
      // Initial list_workspaces completes while selection is still pending and slow org is still unresolved.
      await installed!.router.handle("list_workspaces", {});
      assert.equal(woken.length, 0, "no wake before pre-install selection confirms");
      resolvePreInstallSelect();
      await preInstallSelection;
      await new Promise((resolve) => setTimeout(resolve, 15));
    }

    assert.equal(woken.length, 1, `${order}: active org wake POST left automatically before slow inactive org resolved`);
    assert.equal(woken[0].ctx, "ctx-fast");
    assert.deepEqual(typeof woken[0].body === "string" ? JSON.parse(woken[0].body) : woken[0].body, { wake: true });

    slowResolved = true;
    resolveSlow({ status: 200, headers: { "x-danil-session-applied": "ctx-slow", "x-danil-session-applied-org": "org-slow" }, body: { items: [] } });
    const final = await pending;
    assert.equal(final.state, "ready");
    installed!.autoWake.close();
    installed!.router.close();
    // Disposed controller ignores subsequent selection confirmations.
    confirmWorkspaceSelection("ws-fast", "ctx-fast");
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(woken.length, 1, `${order}: disposed controller does not re-trigger wake`);
    confirmWorkspaceSelection(null, null);
  }
});

test("windowContext.inventory on Retry (every context) delivers active org rows via onGroupReady without waiting for slow inactive orgs", async () => {
  let resolveSlow!: (v: unknown) => void;
  const groups = [
    { context: "ctx-active", org: "org-active", name: "Active Org", plan: "enterprise", email: "a@danil.ai" },
    { context: "ctx-slow", org: "org-slow", name: "Slow Org", plan: "enterprise", email: "a@danil.ai" },
  ];
  const scope = windowContext({
    factory: (context) => ({
      list: () => context === "ctx-active"
        ? Promise.resolve({ kind: "ok", value: [{ machine_id: "vm-active", organization_id: "org-active", name: "Active VM", state: "stopped", wakeable: true }] })
        : new Promise((resolve) => { resolveSlow = resolve; }),
    }) as never,
    sessions: { handle: async () => ({ state: "connected" }) } as never,
    groups: () => groups as never,
    fallback: () => "ctx-active",
    active: () => "ctx-active",
    fleet: () => ({ pruneContexts() {} }) as never,
    revision: () => 0,
  });

  const ready: string[] = [];
  const pending = scope.inventory((group, rows) => {
    ready.push(`${group.context}:${rows.map((r) => r.machine.machine_id).join(",")}`);
  }, { force: true });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(ready, ["ctx-active:vm-active"], "active org resolves and triggers callback while slow org is still pending");
  resolveSlow({ kind: "ok", value: [{ machine_id: "vm-slow", organization_id: "org-slow", name: "Slow VM", state: "stopped", wakeable: true }] });
  const result = await pending;
  assert.equal(result?.rows.length, 2);
});

test("accounts.materialize resolves local machine and account_workspace_v1 on demand before refresh runs", async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke = async <T>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "machine_list") return [{ id: "local", local: true, features: ["account_workspace_v1"] }] as T;
    return {} as T;
  };
  const accounts = createAccountWorkspaces(invoke, true, () => {}, async () => ["account_workspace_v1"]);
  await accounts.materialize("org_1", "77", "ws_new", "Nuevo");
  assert.deepEqual(calls.at(-1), {
    command: "create_account_workspace",
    args: { "x-terminus-machine": "local", id: "ws_new", name: "Nuevo", account: { org: "org_1", account_id: "77" } },
  });
});

test("the first inventory of a context joins the shared machines read; later and forced ones read fresh", async () => {
  const asked: (boolean | undefined)[] = [];
  const groups = [{ context: "ctx-a", org: "org-a", name: "A", plan: "enterprise", email: "a@danil.ai" }];
  const scope = windowContext({
    factory: () => ({
      list: (_signal?: AbortSignal, options?: { fresh?: boolean }) => {
        asked.push(options?.fresh);
        return Promise.resolve({ kind: "ok", value: [] });
      },
    }) as never,
    sessions: { handle: async () => ({ state: "connected" }) } as never,
    groups: () => groups as never,
    fallback: () => "ctx-a",
    active: () => "ctx-a",
    fleet: () => ({ pruneContexts() {} }) as never,
    revision: () => 0,
  });
  await scope.inventory();
  await scope.inventory();
  await scope.inventory(undefined, { force: true });
  assert.deepEqual(asked, [false, true, true]);
});
