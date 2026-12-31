/**
 * La web sobre la flota compartida (`features/machines/router.ts` sin motor
 * propio, `@danil/fleet`) con sesiones de relay falsas: abre con todo
 * apagado desde lo guardado, una máquina de otro contrato no tumba la lista,
 * actuar en la VM apagada la enciende, leer en ella nunca la enciende, en la Mac
 * apagada lo dice con su nombre
 * y los spaces de todas salen juntos.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Fleet, type Link, type MachineInfo } from "@danil/fleet";
import { startedOf } from "../../../../packages/platform-client/src/api.ts";
import { INTENT_COMMANDS, type MachineState } from "../../../../packages/platform-client/src/machine.ts";
import "../helpers/catalog.ts";
import { setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { createRouter } from "../../../../packages/features/machines/src/queries/router.ts";
import { freeRouterEngine } from "../../../../packages/features/settings/src/queries/free-router-adapters.ts";
import { freeModelScope } from "../../../../packages/session/src/free-model-policy.ts";
import { loadFreeModelPolicy } from "../../../../packages/session/src/free-model-policy-load.ts";
import { setDisplayWorkspaceContext } from "../../../../packages/session/src/workspace-context.ts";
import { formatStatusPhrase } from "../../../../packages/ui/src/lib/status/index.ts";

type Args = Record<string, unknown>;
type Call = { command: string; args: Args; workspace: string | null };

/** Una sesión de relay en memoria: una intención enciende la VM; `outdated`, otro contrato. */
function fakeLink(answers: Record<string, unknown>, initial: MachineState = "online", outdated = false) {
  let state = initial;
  const calls: Call[] = [];
  const listeners = new Set<(s: MachineState) => void>();
  const setState = (next: MachineState) => {
    state = next;
    for (const l of listeners) l(next);
  };
  const answer = (command: string, args: Args) => {
    const a = answers[command];
    return typeof a === "function" ? (a as (x: Args) => unknown)(args) : a;
  };
  const link: Link & { calls: Call[]; setState: typeof setState } = {
    calls,
    setState,
    state: () => state,
    call(_id, command, workspace, _folder, args) {
      calls.push({ command, workspace, args: args as Args });
      return new Promise((resolve, reject) => {
        if (outdated) return reject({ code: "version_mismatch" });
        if (state !== "online") {
          if (!INTENT_COMMANDS.has(command)) return reject({ code: "machine_off" });
          setState("starting");
          return void setTimeout(() => {
            setState("online");
            resolve({ value: answer(command, args as Args) ?? null, cached: null });
          }, 10);
        }
        if (answers[command] === undefined) return reject({ code: "command" });
        resolve({ value: answer(command, args as Args), cached: null });
      });
    },
    onState: (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    onEvents: () => () => {},
    subscribe() {},
    start() {},
    close() {},
  };
  return link;
}

const VM: MachineInfo = { id: "cmp_vm", name: "Danil VM", wakes: true };
const MAC: MachineInfo = { id: "cmp_mac", name: "Mac de Ana", wakes: false };
const REGISTRY = [{ id: "w", name: "Producto", computers: ["cmp_vm", "cmp_mac"], projects: [], settings: null, created_at: "2026-10-01T00:00:00Z" }];
const row = (id: string, title = id) => ({ id, title, updated_at: 0 });

function memoryStorage() {
  const items = new Map<string, string>();
  return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) };
}

function web(links: Record<string, ReturnType<typeof fakeLink>>, storage = memoryStorage(), wake?: (id: string) => Promise<boolean | "not_startable">, onSlices?: (changes: string[]) => void) {
  const fleet = new Fleet({ self: null, connect: (info) => links[info.id], storage, wake, deadlines: { read: 40, action: 200, intent: 400 } });
  const router = createRouter({ self: null, fleet, native: null, registry: async () => REGISTRY as never, onSlices });
  fleet.setMachines([VM, MAC].filter((m) => links[m.id]));
  return { router, fleet, storage };
}

const on = (machine: string) => ({ headers: { "x-danil-machine": machine } });

const WS_W = { workspaces: [{ id: "w" }], active: "w" };

test("a machine of another contract shows outdated in its slice and the page still answers with the others", async () => {
  const vm = fakeLink({ list_workspaces: WS_W, list_live_sessions: [row("t1")] });
  const mac = fakeLink({}, "online", true);
  const { router, fleet } = web({ cmp_vm: vm, cmp_mac: mac });
  await router.handle("list_workspaces");
  const rows = (await router.handle("list_live_sessions", { project: "", open: [] })) as { id: string }[];
  assert.deepEqual(rows.map((r) => r.id), ["cmp_vm~t1"]);
  assert.equal(fleet.sliceStatuses().cmp_mac.status, "outdated", "its slice says outdated");
  assert.equal(fleet.power("cmp_mac"), "outdated");
  await assert.rejects(router.handle("send_message", { project: "p1", session: "cmp_mac~t1", prompt: "hola" }, on("cmp_mac")), (e: { detail: string; what: string }) => e.detail === "version_mismatch" && e.what.includes("Mac de Ana"));
});

test("a message to a task of the VM that is off wakes it and is delivered; to the Mac that is off it says so by name, showing the last", async () => {
  const vm = fakeLink({ send_message: "t9" }, "offline");
  const mac = fakeLink({ load_session: ({ id }: Args) => ({ id, turns: [{ id: "u1" }] }) }, "online");
  const { router } = web({ cmp_vm: vm, cmp_mac: mac });
  await router.handle("list_workspaces");
  const sent = await router.handle("send_message", { project: "p1", session: "cmp_vm~t1", prompt: "hola" }, on("cmp_vm"));
  assert.equal(sent, "cmp_vm~t9");
  assert.deepEqual(vm.calls.filter((c) => c.command === "send_message").map((c) => [c.args.session, c.workspace]), [["t1", "w"]], "delivered with its own id and the envelope's workspace");

  // La Mac se leyó encendida y después se apagó: su tarea sigue a la vista.
  await router.handle("load_session", { project: "p1", id: "cmp_mac~t2" }, on("cmp_mac"));
  mac.setState("offline");
  const seen = (await router.handle("load_session", { project: "p1", id: "cmp_mac~t2" }, on("cmp_mac"))) as { id: string };
  assert.equal(seen.id, "cmp_mac~t2", "the last it said is still visible");
  await assert.rejects(router.handle("send_message", { project: "p1", session: "cmp_mac~t2", prompt: "hola" }, on("cmp_mac")), (e: { detail: string; what: string }) => {
    assert.equal(e.detail, "machine_off");
    assert.match(e.what, /Mac de Ana está sin conexión/);
    return true;
  });
  assert.equal(mac.calls.filter((c) => c.command === "send_message").length, 0, "nothing was sent to it");
});

test("a read to a VM that is starting keeps machine_starting detail without surfacing waking text", async () => {
  const vm = fakeLink({ list_surfaces: [] }, "starting");
  const { router } = web({ cmp_vm: vm });
  await router.handle("list_workspaces");
  await assert.rejects(
    router.handle("list_surfaces"),
    (e: { detail: string; what: string }) => e.detail === "machine_starting" && !/Encendiendo/.test(e.what),
  );
});

test("the start answer of the control plane reads as started, failed or not startable", () => {
  assert.equal(startedOf({ kind: "ok", value: { state: "starting" } }), true);
  assert.equal(startedOf({ kind: "error", status: 409, code: "not_remotely_startable" }), "not_startable");
  assert.equal(startedOf({ kind: "error", status: 409, code: "start_failed" }), false);
  assert.equal(startedOf({ kind: "license" }), false);
});

test("on the web a prefixed task id goes to that machine when the call has no machine header", async () => {
  const vm = fakeLink({ task_history: { branch: "vm" } });
  const mac = fakeLink({ task_history: { branch: "mac" } });
  const { router } = web({ cmp_vm: vm, cmp_mac: mac });
  try {
    await router.handle("list_workspaces");
    const seen = await router.handle("task_history", { project: "p1", id: "cmp_mac~t2" }) as { branch: string };
    assert.equal(seen.branch, "mac");
    assert.deepEqual(mac.calls.filter((c) => c.command === "task_history").map((c) => c.args.id), ["t2"]);
    assert.equal(vm.calls.filter((c) => c.command === "task_history").length, 0);
  } finally {
    router.close();
  }
});

test("on the web a login follows the account id's machine, not the workspace lead", async () => {
  const account = (id: string, plan: string) => ({ id, identity: "ana", plan, authenticated_at: 1 });
  const vm = fakeLink({
    list_workspaces: WS_W,
    list_accounts: { accounts: [account("a1", "personal")], active: null },
    login_account: null,
  });
  const mac = fakeLink({
    list_workspaces: WS_W,
    list_accounts: { accounts: [account("a2", "team")], active: null },
    login_account: null,
  });
  const { router } = web({ cmp_vm: vm, cmp_mac: mac });
  try {
    await router.handle("list_workspaces");
    const list = await router.handle("list_accounts", { provider: "claude" }) as { accounts: { id: string }[] };
    const team = list.accounts.find((a) => a.id.startsWith("cmp_mac~"));
    assert.ok(team, "the Team card keeps the Mac's id");
    await router.handle("login_account", { provider: "claude", id: team.id, mode: "tuberia" });
    assert.deepEqual(mac.calls.filter((c) => c.command === "login_account").map((c) => c.args.id), ["a2"]);
    assert.equal(vm.calls.filter((c) => c.command === "login_account").length, 0);
  } finally {
    router.close();
  }
});

test("web Git from an offline machine stays stale for fan and scoped reads", async () => {
  const mac = fakeLink({ list_workspaces: WS_W, list_session_git: { task: { kind: "branch", branch: "feature", head: "head", stale: false, pull_known: true, pull: { number: 371, state: "merged", head_sha: "head" } } } });
  const { router } = web({ cmp_mac: mac });
  await router.handle("list_workspaces");
  const args = { project: "p", remote: false, priority: ["cmp_mac~task"] };
  await router.handle("list_session_git", args);
  mac.setState("offline");
  try {
    for (const options of [undefined, on("cmp_mac")]) {
      const rows = await router.handle("list_session_git", args, options) as Record<string, { stale: boolean }>;
      assert.equal(rows["cmp_mac~task"].stale, true);
    }
  } finally { router.close(); }
});

test("desktop keeps a machine's known task rows while a new open list is pending, then accepts an empty answer", async () => {
  const vm = fakeLink({ list_live_sessions: [row("t1", "Remote B")] });
  const fleet = new Fleet({ self: "cmp_home", connect: () => vm, deadlines: { read: 200, action: 200, intent: 400 } });
  fleet.setMachines([VM]);
  const router = createRouter({ self: "cmp_home", fleet, native: async (command) =>
    command === "list_workspaces" ? { workspaces: [{ id: "w" }], active: "w" } : [row("local")] });
  await router.handle("list_workspaces");
  const envelope = { machine: "cmp_vm", workspace: "w", command: "list_live_sessions", args: { project: "p1", open: [] } };
  await fleet.read(envelope);
  const ids = (rows: unknown) => (rows as { id: string }[]).map((r) => r.id);
  assert.deepEqual(ids(await router.handle("list_live_sessions", envelope.args)), ["local", "cmp_vm~t1"]);

  const pending = new Map<string, (value: { value: unknown; cached: null }) => void>();
  vm.call = (_id, _command, workspace, _folder, args) => new Promise((resolve) => {
    pending.set(JSON.stringify([workspace, (args as Args).project]), resolve);
  });
  const opened = { project: "p1", open: ["cmp_vm~t1"] };
  const listed = (await router.handle("list_live_sessions", opened)) as { id: string; machine_status?: string }[];
  assert.deepEqual(ids(listed), ["local", "cmp_vm~t1"], "a missing slice is not an empty task list");
  assert.equal(listed[1].machine_status, "cached", "the previous observation is marked saved");
  assert.deepEqual(ids(await router.handle("list_live_sessions", { ...opened, project: "p2" })), ["local"], "another folder cannot inherit these rows");
  assert.deepEqual(ids(await router.handle("list_live_sessions", opened, { headers: { "x-danil-workspace": "w2" } })), ["local"], "another workspace cannot inherit these rows");
  const completed = fleet.read({ ...envelope, args: opened });
  pending.get(JSON.stringify(["w", "p1"]))!({ value: [], cached: null });
  await completed;
  assert.deepEqual(ids(await router.handle("list_live_sessions", opened)), ["local"], "a successful empty response removes the old rows");
  for (const finish of pending.values()) finish({ value: [], cached: null });
  router.close();
});

test("web publishes available slices while a cold machine is still pending, then announces late data", async () => {
  const slow = fakeLink({});
  const pending: { command: string; resolve: (answer: { value: unknown; cached: null }) => void }[] = [];
  slow.call = (_id, command) => new Promise(resolve => { pending.push({ command, resolve }); });
  const fast = fakeLink({ list_workspaces: { workspaces: [{ id: "w" }], active: "w" }, list_live_sessions: [row("fast")], list_projects: [] });
  const fleet = new Fleet({ self: null, connect: info => info.id === VM.id ? slow : fast, deadlines: { read: 2000 } });
  fleet.setMachines([VM, MAC]);
  const changes: string[] = [];
  const router = createRouter({ self: null, fleet, native: null, registry: async () => REGISTRY as never, onSlices: batch => changes.push(...batch) });
  try {
    const started = Date.now();
    await router.handle("list_workspaces");
    const initial = await router.handle("list_live_sessions", { project: "p1", open: [] }) as { id: string }[];
    assert.ok(Date.now() - started < 800, "the slow machine's deadline is outside the initial render");
    assert.deepEqual(initial.map(r => r.id), ["cmp_mac~fast"]);
    const listing = pending.find(read => read.command === "list_workspaces")!;
    listing.resolve({ value: { workspaces: [{ id: "w" }], active: "w" }, cached: null });
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.ok(changes.includes("workspaces"));
    const whileSlow = await router.handle("list_live_sessions", { project: "p1", open: [] }) as { id: string }[];
    assert.deepEqual(whileSlow.map(r => r.id), ["cmp_mac~fast"]);
    const tasks = pending.find(read => read.command === "list_live_sessions")!;
    tasks.resolve({ value: [row("late")], cached: null });
    await new Promise(resolve => setTimeout(resolve, 250));
    assert.ok(changes.includes("sessions"));
    const retained = await router.handle("list_live_sessions", { project: "p1", open: ["cmp_vm~late"] }) as { id: string }[];
    assert.ok(retained.some(r => r.id === "cmp_vm~late"), "a pending open slice retains the machine's last rows");
    const latest = pending.filter(read => read.command === "list_live_sessions").at(-1)!;
    latest.resolve({ value: [], cached: null });
    await new Promise(resolve => setTimeout(resolve, 0));
    const empty = await router.handle("list_live_sessions", { project: "p1", open: ["cmp_vm~late"] }) as { id: string }[];
    assert.ok(!empty.some(r => r.id === "cmp_vm~late"), "a confirmed empty response clears the old slice");
  } finally {
    for (const read of pending) read.resolve({ value: [], cached: null });
    router.close();
  }
});

test("web history forwards its cursor to the host and preserves its bounded page", async () => {
  const mac = fakeLink({ load_session: ({ history_request }: Args) => ({
    id: "t1", turns: [{ id: "a", text: "last" }],
    history: { version: 1, revision: "r1", start: 5, end: 6, total: 7, has_more: true },
    requested: history_request,
  }) });
  const { router } = web({ cmp_mac: mac });
  try {
    const page = await router.handle("load_history", { project: "p1", id: "cmp_mac~t1", before: 6 }, on("cmp_mac")) as { history: { start: number }; requested: unknown };
    assert.equal(page.history.start, 5);
    assert.deepEqual(mac.calls[0].args.history_request, { version: 1, before: 6, revision: null });
    assert.equal(mac.calls[0].command, "load_session");
    assert.equal(mac.calls[0].args.id, "t1");
  } finally { router.close(); }
});

for (const [before, after] of [[["t1"], []], [[], ["t1"]]] as const) test("runtime authority waits for a new answer instead of returning the saved active slice " + before.length, async () => {
  const answers: Record<string, unknown> = { list_active_turns: [...before] };
  const vm = fakeLink(answers), { router, fleet } = web({ cmp_vm: vm });
  await router.handle("list_workspaces");
  await fleet.read({ machine: "cmp_vm", workspace: "w", command: "list_active_turns", args: { workspace: "w" } });
  let answer!: (value: string[]) => void, began!: () => void;
  const started = new Promise<void>(done => { began = done; });
  const call = vm.call;
  vm.call = (id, command, workspace, folder, args, timeout) => command !== "list_active_turns" ? call(id, command, workspace, folder, args, timeout)
    : new Promise<{ value: unknown; cached: null }>(done => { began(); answer = value => done({ value, cached: null }); });
  let resolved = false; const reading = router.handle("list_active_turns", { workspace: "w" }).then(value => { resolved = true; return value; });
  await started; const premature = resolved;
  answer([...after]); assert.deepEqual(await reading, after.map(id => "cmp_vm~" + id));
  assert.equal(premature, false, "a stored positive or negative is not current execution authority"); router.close();
});

test("an unavailable member makes the aggregate unknown instead of an incomplete idle list", async () => {
  const vm = fakeLink({ list_active_turns: [] }), mac = fakeLink({ list_active_turns: ["t1"] });
  const { router, fleet } = web({ cmp_vm: vm, cmp_mac: mac }); await router.handle("list_workspaces");
  await fleet.read({ machine: "cmp_mac", workspace: "w", command: "list_active_turns", args: { workspace: "w" } });
  mac.setState("offline");
  await assert.rejects(router.handle("list_active_turns", { workspace: "w" })); router.close();
});

test("execution authority retains an unknown registered member until that member's own listing settles", async () => {
  const vm = fakeLink({ list_active_turns: ["running-on-cold-vm"] });
  const mac = fakeLink({ list_workspaces: { workspaces: [{ id: "w" }], active: "w" }, list_active_turns: [] });
  let finish!: (answer: { value: unknown; cached: null }) => void;
  const call = vm.call;
  vm.call = (id, command, workspace, folder, args, timeout) => command === "list_workspaces"
    ? new Promise(resolve => { finish = resolve; }) : call(id, command, workspace, folder, args, timeout);
  const { router, fleet } = web({ cmp_vm: vm, cmp_mac: mac });
  try {
    await router.handle("list_workspaces");
    assert.deepEqual(fleet.membersOf("w"), ["cmp_vm", "cmp_mac"]);
    assert.deepEqual(await router.handle("list_active_turns", { workspace: "w" }), ["cmp_vm~running-on-cold-vm"]);
    const settled = fleet.read({ machine: "cmp_vm", workspace: null, command: "list_workspaces", args: {} });
    finish({ value: { workspaces: [{ id: "other" }], active: "other" }, cached: null }); await settled;
    assert.deepEqual(fleet.membersOf("w"), ["cmp_mac"], "a known negative listing overrides registry membership");
    assert.deepEqual(await router.handle("list_active_turns", { workspace: "w" }), []);
  } finally { router.close(); }
});

test("a live read asks the machine again instead of sharing a read on its way, wakes the VM, and never answers from a copy", async () => {
  let queue = ["old"]; const slow: (() => void)[] = [];
  const vm = fakeLink({ load_queue: () => queue }), mac = fakeLink({ load_queue: () => queue });
  const call = vm.call, woken: string[] = [];
  vm.call = (id, command, ...rest) => {
    const answer = call(id, command, ...rest);
    return command === "load_queue" && !slow.length ? new Promise(resolve => slow.push(() => resolve(answer))) : answer;
  };
  const { router } = web({ cmp_vm: vm, cmp_mac: mac }, undefined, async (id) => { woken.push(id); vm.setState("online"); return true; });
  const live = (machine: string) => ({ headers: { "x-danil-machine": machine, "x-danil-live": "1" } });
  try {
    await router.handle("list_workspaces");
    const shown = router.handle("load_queue", { project: "p1", session: "cmp_vm~t1" }, on("cmp_vm")); await new Promise(done => setTimeout(done, 5));
    queue = ["old", "new"];
    assert.deepEqual(await router.handle("load_queue", { project: "p1", session: "cmp_vm~t1" }, live("cmp_vm")), ["old", "new"]);
    slow[0](); await shown;
    vm.setState("offline");
    assert.deepEqual(await router.handle("load_queue", { project: "p1", session: "cmp_vm~t1" }, live("cmp_vm")), ["old", "new"]); assert.deepEqual(woken, ["cmp_vm"]);
    await router.handle("load_queue", { project: "p1", session: "cmp_mac~t2" }, on("cmp_mac")); mac.setState("offline");
    await assert.rejects(router.handle("load_queue", { project: "p1", session: "cmp_mac~t2" }, live("cmp_mac")), (e: { detail: string }) => e.detail === "machine_off");
    // Una sesión detenida se reintenta, como al guardar: si no, la cola no podría escribirse hasta «Reintentar».
    let stopped = true; mac.blocked = () => (stopped ? "machine_unreachable" : null); mac.retry = () => { stopped = false; mac.setState("online"); return true; };
    assert.deepEqual(await router.handle("load_queue", { project: "p1", session: "cmp_mac~t2" }, live("cmp_mac")), ["old", "new"]);
  } finally { router.close(); }
});

test("a live read the relay answers from its copy starts the VM and asks once more, and an awake one never starts it", async () => {
  const vm = fakeLink({ load_queue: ["fresh"] }), call = vm.call, woken: string[] = [];
  let off = true;
  // La VM se apagó y su `state` llega detrás de la respuesta: el relay contesta su copia.
  vm.call = (id, command, ...rest) => {
    if (command !== "load_queue" || !off) return call(id, command, ...rest);
    vm.setState("offline");
    return Promise.resolve({ value: ["stale"], cached: { updated_at: "2026-12-29T00:00:00Z" } });
  };
  const { router } = web({ cmp_vm: vm }, undefined, async (id) => { woken.push(id); off = false; vm.setState("online"); return true; });
  const ask = (live: string) => router.handle("load_queue", { project: "p1", session: "cmp_vm~t1" }, { headers: { "x-danil-machine": "cmp_vm", "x-danil-live": live } });
  const isOff = (e: { detail: string }) => e.detail === "machine_off";
  try {
    await router.handle("list_workspaces");
    await assert.rejects(ask("awake"), isOff); await assert.rejects(ask("awake"), isOff); assert.deepEqual(woken, []);
    vm.setState("online"); assert.deepEqual(await ask("1"), ["fresh"]); assert.deepEqual(woken, ["cmp_vm"]);
    assert.deepEqual(await ask("awake"), ["fresh"]);
  } finally { router.close(); }
});

/** El motor por el relay: sin `workspace` en el sobre no hay activo ni política (`active_opt` de `danil-engine`). */
function freeRouterWeb() {
  const calls: { machine: string; command: string; workspace: string | null; args: Args }[] = [];
  const policyOf = (workspace: string) => ({
    workspace_id: workspace, version: 3, providers: ["kilo", "vercel", "reflection"], lines: ["Texto"],
    acceptance_ref: "", enabled: false, terms: [], accepted: false, authority: "platform" as const,
  });
  const listing = (workspace: string | null) => ({
    workspaces: ["w1", "w2"].map((id) => ({ id, name: id })), active: workspace,
    free_model_policy: workspace ? policyOf(workspace) : null,
  });
  const link = (machine: string): Link => ({
    state: () => "online", start() {}, close() {}, subscribe() {}, onState: () => () => {}, onEvents: () => () => {},
    async call(_id, command, workspace, _folder, args) {
      calls.push({ machine, command, workspace, args: args as Args });
      return { value: command === "workspaces_startup" || command === "list_workspaces" ? listing(workspace) : {}, cached: null };
    },
  });
  const fleet = new Fleet({ self: null, connect: (info) => link(info.id) });
  fleet.setMachines(["vm_a", "vm_b"].map((id) => ({
    id, name: id, wakes: true, kind: "organization", organizationId: "org", context: "ctx", linked: new Set(["w1", "w2"]),
  })));
  const router = createRouter({ self: null, native: null, fleet, contextInfo: (context) => (context === "ctx" ? { org: "org", plan: "team" } : null),
    catalogWorkspaces: () => ["w1", "w2"].map((id) => ({ id, name: id, org: "org" })) });
  const open = (id: string) => router.handle("set_active_workspace", { id }, { headers: { "x-danil-context": "ctx" } });
  return { router, calls, policyOf, open };
}

test("on the web a startup scoped to a workspace and a machine keeps its workspace and brings the Free Router policy", async () => {
  const { router, calls, policyOf, open } = freeRouterWeb();
  try {
    await open("w1");
    calls.length = 0;
    const value = (await router.handle("workspaces_startup", {}, freeModelScope({ workspace_id: "w2", destination_machine: "vm_b" }))) as { active: unknown; free_model_policy: unknown };
    assert.deepEqual(calls.map((c) => [c.machine, c.command, c.workspace]), [["vm_b", "workspaces_startup", "w2"]]);
    assert.equal(value.active, "w2");
    assert.deepEqual(value.free_model_policy, policyOf("w2"));
    assert.equal(router.activeWorkspace(), "w1", "reading another workspace does not switch the page");
  } finally {
    router.close();
  }
});

test("on the web a startup without headers still asks every machine without a workspace", async () => {
  const { router, calls, open } = freeRouterWeb();
  try {
    await open("w1");
    calls.length = 0;
    const context = { headers: { "x-danil-context": "ctx" } };
    const value = (await router.handle("workspaces_startup", {}, context)) as { workspaces: { id: string }[]; active: unknown };
    assert.deepEqual(calls.filter((c) => c.command === "workspaces_startup").map((c) => [c.machine, c.workspace]).sort(), [["vm_a", null], ["vm_b", null]]);
    assert.deepEqual(value.workspaces.map((w) => w.id).sort(), ["w1", "w2"]);
    assert.equal(value.active, "w1");

    // Con máquina y sin workspace no se inventa el de la página.
    calls.length = 0;
    await router.handle("workspaces_startup", {}, { headers: { "x-danil-machine": "vm_a" } });
    assert.deepEqual(calls.map((c) => [c.machine, c.workspace]), [["vm_a", null]]);
  } finally {
    router.close();
  }
});

test("on the web list_workspaces never carries a workspace, even with the header", async () => {
  const { router, calls, open } = freeRouterWeb();
  try {
    await open("w1");
    calls.length = 0;
    await router.handle("list_workspaces", {}, freeModelScope({ workspace_id: "w1", destination_machine: "vm_a" }));
    await router.handle("list_workspaces", {}, { headers: { "x-danil-context": "ctx", "x-danil-workspace": "w1" } });
    const listed = calls.filter((c) => c.command === "list_workspaces");
    assert.ok(listed.length >= 3);
    assert.deepEqual([...new Set(listed.map((c) => c.workspace))], [null]);
  } finally {
    router.close();
  }
});

test("on the web loadFreeModelPolicy reads the policy of the open workspace through the router", async () => {
  const { router, policyOf, open } = freeRouterWeb();
  setMachineRoute((command, args, options) => router.handle(command, args as Args, options));
  setDisplayWorkspaceContext("ctx");
  try {
    await open("w1");
    const lead = ((await router.handle("machine_list")) as { id: string; active: boolean }[]).find((m) => m.active)?.id;
    assert.ok(lead);
    assert.deepEqual(await loadFreeModelPolicy(), { ...policyOf("w1"), destination_machine: lead });
    assert.deepEqual(await loadFreeModelPolicy({ workspace_id: "w2", destination_machine: "vm_b" }, true), { ...policyOf("w2"), destination_machine: "vm_b" });
  } finally {
    setMachineRoute(null);
    setDisplayWorkspaceContext(null);
    router.close();
  }
});

test("on the web every Free Router order reaches the organization machine of its policy with its workspace", async () => {
  const { router, calls, open } = freeRouterWeb();
  setMachineRoute((command, args, options) => router.handle(command, args as Args, options));
  setDisplayWorkspaceContext("ctx");
  try {
    await open("w1");
    calls.length = 0;
    const scope = freeModelScope({ workspace_id: "w2", destination_machine: "vm_b" });
    const engine = freeRouterEngine(scope);
    const workspace = "w2";
    await engine("set_free_router_union", { workspace, platformAccount: "1", org: "org_test", sub: "user_test" });
    await engine("free_router_binding", { workspace });
    await engine("prove_free_router_binding", { workspace, nonce: "n" });
    await engine("set_free_router_grant", { workspace, token: "t" });
    await engine("clear_free_router_grant", { workspace });
    await engine("release_free_router_owner", { sub: "user_test", workspaces: [workspace] });
    await router.handle("list_models", { provider: "opencode" }, scope);
    await router.handle("set_provider_consent", { provider: "opencode", accepted: true }, scope);
    // Tras una escritura el router relee por detrás la lista de una máquina que aún no la dio: no es del pase.
    assert.deepEqual(calls.filter((c) => c.command !== "list_workspaces").map((c) => [c.command, c.machine, c.workspace]), [
      "set_free_router_union", "free_router_binding", "prove_free_router_binding", "set_free_router_grant",
      "clear_free_router_grant", "release_free_router_owner", "list_models", "set_provider_consent",
    ].map((command) => [command, "vm_b", "w2"]));
  } finally {
    setMachineRoute(null);
    setDisplayWorkspaceContext(null);
    router.close();
  }
});

test("on the web a machine whose workspace list excludes the target workspace refuses workspace-scoped reads even with an explicit machine header", async () => {
  const vm = fakeLink({ list_workspaces: { workspaces: [{ id: "wx1", name: "Cloud" }], active: "wx1" }, list_providers: [{ id: "codex" }] }, "offline");
  const laptop = fakeLink({ list_workspaces: { workspaces: [{ id: "w_other", name: "Local" }], active: "w_other" }, list_providers: [{ id: "claude" }] }, "online");
  const { router } = web({ cmp_vm: vm, cmp_mac: laptop });
  try {
    await router.handle("list_workspaces");
    await assert.rejects(
      router.handle("list_providers", {}, { headers: { "x-danil-machine": "cmp_mac", "x-danil-workspace": "wx1" } }),
      (e: { detail?: string }) => e.detail === "workspace_missing",
    );
    assert.deepEqual(
      laptop.calls.filter((c) => c.workspace === "wx1").map((c) => c.command),
      [],
      "personal PC without wx1 must never be queried for wx1",
    );
  } finally {
    router.close();
  }
});

test("in an organization catalog a non-hosted PC with an unread workspace list probes list_workspaces first instead of falsely rejecting", async () => {
  const hostedVm: MachineInfo = { id: "cmp_vm", name: "Nube", wakes: true, kind: "organization", hosted: true, organizationId: "org_x" };
  const pcWithWs: MachineInfo = { id: "cmp_pc_ok", name: "PC Con WS", wakes: false, kind: "organization", hosted: false, organizationId: "org_x" };
  const pcWithoutWs: MachineInfo = { id: "cmp_pc_no", name: "PC Sin WS", wakes: false, kind: "organization", hosted: false, organizationId: "org_x" };
  const links = {
    cmp_vm: fakeLink({ list_workspaces: { workspaces: [{ id: "wx1", name: "Cloud" }], active: "wx1" } }, "offline"),
    cmp_pc_ok: fakeLink({
      list_workspaces: { workspaces: [{ id: "wx1", name: "Cloud" }], active: "wx1" },
      load_session: { id: "t1", turns: [] },
      list_providers: [{ id: "claude" }],
    }, "online"),
    cmp_pc_no: fakeLink({
      list_workspaces: { workspaces: [{ id: "w_other", name: "Local" }], active: "w_other" },
      list_providers: [{ id: "claude" }],
    }, "online"),
  };
  const fleet = new Fleet({ self: null, connect: (info) => links[info.id as keyof typeof links], storage: memoryStorage(), deadlines: { read: 40, action: 200, intent: 400 } });
  const router = createRouter({ self: null, fleet, native: null, organizationCatalog: true });
  fleet.setMachines([hostedVm, pcWithWs, pcWithoutWs]);
  try {
    // Lists are intentionally unread (`null`) before these explicit machine calls.
    assert.equal(fleet.lists("cmp_pc_ok", "wx1"), null);
    assert.equal(fleet.lists("cmp_pc_no", "wx1"), null);

    const session = await router.handle("load_session", { project: "p1", id: "t1" }, { headers: { "x-danil-machine": "cmp_pc_ok", "x-danil-workspace": "wx1" } }) as { id: string };
    assert.equal(session.id, "cmp_pc_ok~t1");
    const providers = await router.handle("list_providers", {}, { headers: { "x-danil-machine": "cmp_pc_ok", "x-danil-workspace": "wx1" } }) as { id: string }[];
    assert.deepEqual(providers.map((p) => p.id), ["claude"]);

    await assert.rejects(
      router.handle("list_providers", {}, { headers: { "x-danil-machine": "cmp_pc_no", "x-danil-workspace": "wx1" } }),
      (e: { detail?: string }) => e.detail === "workspace_missing",
    );
    assert.deepEqual(
      links.cmp_pc_no.calls.filter((c) => c.workspace === "wx1").map((c) => c.command),
      [],
      "non-hosting PC must still never receive wx1 reads after probing list_workspaces",
    );
  } finally {
    router.close();
  }
});

test("a read to a starting VM updates both what and status.what to calm non-waking copy", async () => {
  const vm = fakeLink({ list_surfaces: [] }, "starting");
  const { router } = web({ cmp_vm: vm });
  try {
    await router.handle("list_workspaces");
    await assert.rejects(
      router.handle("list_surfaces"),
      (e: { detail: string; what: string; status: Parameters<typeof formatStatusPhrase>[0] }) => {
        const rendered = formatStatusPhrase(e.status, "es");
        return e.detail === "machine_starting"
          && e.what.length > 0
          && !/Encendiendo/.test(e.what)
          && rendered.length > 0
          && !/Encendiendo/.test(rendered);
      },
    );
  } finally {
    router.close();
  }
});

test("progressive reads skip duplicate wire RPCs within REFRESH_GAP and re-read after writes, events, or registryChanged", async () => {
  let sessions = [row("t1")];
  let workspaces = [{ id: "w", name: "Uno" }];
  const vm = fakeLink({
    list_workspaces: () => ({ workspaces, active: "w" }),
    list_live_sessions: () => sessions,
    send_message: "t2",
  });
  const { router } = web({ cmp_vm: vm });
  const count = (command: string) => vm.calls.filter((c) => c.command === command).length;
  try {
    await router.handle("list_workspaces");
    await router.handle("list_workspaces");
    assert.equal(count("list_workspaces"), 1, "immediate second list_workspaces reuses fresh slice");

    router.registryChanged();
    workspaces = [{ id: "w", name: "Dos" }];
    await router.handle("list_workspaces");
    assert.equal(count("list_workspaces"), 2, "registryChanged invalidates listing read gap");

    await router.handle("list_live_sessions", { project: "", open: [] });
    await router.handle("list_live_sessions", { project: "", open: [] });
    assert.equal(count("list_live_sessions"), 1, "immediate second list_live_sessions reuses fresh slice");

    sessions = [row("t1"), row("t2")];
    router.events("cmp_vm", [{ name: "session", payload: { id: "t2" } }]);
    const afterEvent = (await router.handle("list_live_sessions", { project: "", open: [] })) as { id: string }[];
    assert.equal(count("list_live_sessions"), 2, "session event invalidates progressive read gap");
    assert.deepEqual(afterEvent.map((r) => r.id), ["cmp_vm~t1", "cmp_vm~t2"]);

    sessions = [row("t1"), row("t2"), row("t3")];
    await router.handle("send_message", { project: "p1", session: "cmp_vm~t1", prompt: "hola" }, on("cmp_vm"));
    const afterWrite = (await router.handle("list_live_sessions", { project: "", open: [] })) as { id: string }[];
    assert.equal(count("list_live_sessions"), 3, "remote write invalidates progressive read gap");
    assert.deepEqual(afterWrite.map((r) => r.id), ["cmp_vm~t1", "cmp_vm~t2", "cmp_vm~t3"]);
  } finally {
    router.close();
  }
});
