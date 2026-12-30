/**
 * La flota con sesiones de relay falsas: la máquina sale solo del sobre, toda
 * espera tiene tope, una máquina que no contesta conserva su rebanada y nunca
 * se inventa una lista vacía.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { CallResult, DeferredFrame, EngineInfo, EventsPage } from "../../features/machines/src/model/relay-frames.ts";
import { INTENT_COMMANDS, isDeferrable, type MachineState } from "../../platform-client/src/machine.ts";
import { classOf, encodeEvent, Fleet, type FleetError, type Link, type MachineInfo, memberKey, PASSIVE, SLICES_KEY, type Slice, SliceBook } from "../src/index.ts";

type Answer = unknown | ((args: Record<string, unknown>) => unknown);
/** `errors`: what the relay answers the next calls, in order, before answering normally. */
type FakeOptions = { state?: MachineState; answers?: Record<string, Answer>; delay?: number; cachedAt?: string | null; error?: string; errors?: string[] };

/** Una sesión de relay en memoria: contesta de `answers`, tarda `delay` y vence como `RelaySession` (`io/timeout`). */
function fakeLink(options: FakeOptions = {}) {
  let state: MachineState = options.state ?? "online";
  const calls: { id: string; command: string; workspace: string | null; args: Record<string, unknown>; timeout?: number }[] = [];
  const stateListeners = new Set<(s: MachineState) => void>();
  const eventListeners = new Set<(p: EventsPage) => void>();
  const engineListeners = new Set<(e: EngineInfo) => void>();
  const blockedListeners = new Set<(b: "license_required" | "machine_stopped" | null) => void>();
  let stopped: "license_required" | "machine_stopped" | null = null;
  let retries = 0;
  let closed = false;
  const subscribed: (number | null)[] = [];
  const deferredListeners = new Set<(f: DeferredFrame) => void>();
  let queue: DeferredFrame = { actions: [], done: [] };
  const link: Link & { calls: typeof calls; setState(s: MachineState): void; push(p: EventsPage): void; hello(contract: string): void; block(b: "license_required" | "machine_stopped" | null): void; retries(): number; closed(): boolean; subscribed: typeof subscribed; options: FakeOptions; queueFrame(f: DeferredFrame): void } = {
    calls,
    deferred: () => queue,
    onDeferred(l) {
      deferredListeners.add(l);
      return () => void deferredListeners.delete(l);
    },
    queueFrame(f) {
      queue = f;
      for (const l of deferredListeners) l(f);
    },
    subscribed,
    options,
    state: () => state,
    setState(s) {
      state = s;
      for (const l of stateListeners) l(s);
    },
    push(p) {
      for (const l of eventListeners) l(p);
    },
    hello(contract, service_features?: string[]) {
      for (const l of engineListeners) l({ contract, host_version: null, service_features });
    },
    onEngine(l) {
      engineListeners.add(l);
      return () => void engineListeners.delete(l);
    },
    block(b) {
      stopped = b;
      for (const l of blockedListeners) l(b);
    },
    blocked: () => stopped,
    onBlocked(l) {
      blockedListeners.add(l);
      return () => void blockedListeners.delete(l);
    },
    retry() {
      retries += 1;
      link.block(null);
    },
    retries: () => retries,
    closed: () => closed,
    call(id, command, workspace, _folder, args, timeout) {
      calls.push({ id, command, workspace, args: args as Record<string, unknown>, timeout });
      return new Promise<CallResult>((resolve, reject) => {
        const answer = options.answers?.[command];
        const value = typeof answer === "function" ? (answer as (a: Record<string, unknown>) => unknown)(args as Record<string, unknown>) : answer;
        if (state !== "online") {
          // Como el relay: una acción ligera se guarda en la cola sin encender.
          if (isDeferrable(command)) {
            const queued_at = new Date().toISOString();
            link.queueFrame({ actions: [...queue.actions, { id, command, workspace, folder: null, args, queued_at }], done: [] });
            return resolve({ value: null, cached: null, deferred: { queued_at } });
          }
          // Como el relay: un intent enciende la VM y se entrega con su `hello`.
          if (INTENT_COMMANDS.has(command)) {
            link.setState("starting");
            return void setTimeout(() => {
              link.setState("online");
              resolve({ value: value ?? null, cached: null });
            }, 20);
          }
          if (options.cachedAt && answer !== undefined) return resolve({ value, cached: { updated_at: options.cachedAt } });
          return reject({ code: "machine_off" });
        }
        const once = options.errors?.shift();
        if (once) return reject({ code: once });
        if (options.error) return reject({ code: options.error });
        const delay = options.delay ?? 0;
        if (timeout !== undefined && delay > timeout) return void setTimeout(() => reject({ code: "io", detail: "timeout" }), timeout);
        setTimeout(() => resolve({ value: value ?? null, cached: null }), delay);
      });
    },
    onState(l) {
      stateListeners.add(l);
      return () => void stateListeners.delete(l);
    },
    onEvents(l) {
      eventListeners.add(l);
      return () => void eventListeners.delete(l);
    },
    subscribe(after) {
      subscribed.push(after);
    },
    start() {},
    close() {
      closed = true;
    },
  };
  return link;
}

type FakeLink = ReturnType<typeof fakeLink>;

const VM: MachineInfo = { id: "cmp_vm", name: "Danil VM", wakes: true };
const MAC: MachineInfo = { id: "cmp_mac", name: "Mac de Ana", wakes: false };
const row = (id: string, title = `Tarea ${id}`) => ({ id, title, updated_at: 0 });

function memoryStorage(seed: Record<string, string> = {}) {
  const items = new Map(Object.entries(seed));
  return { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k), items };
}

function setup(links: Record<string, FakeOptions>, machines: MachineInfo[] = [VM, MAC], extra: Partial<ConstructorParameters<typeof Fleet>[0]> = {}) {
  const made: Record<string, FakeLink[]> = {};
  const changes: string[] = [];
  const fleet = new Fleet({
    self: "cmp_home",
    connect: (info) => {
      const link = fakeLink(links[info.id] ?? {});
      (made[info.id] ??= []).push(link);
      return link;
    },
    deadlines: { read: 40, action: 200, intent: 400 },
    onChange: (m) => changes.push(m),
    ...extra,
  });
  fleet.setMachines(machines);
  const link = (id: string) => made[id]?.at(-1) as FakeLink;
  return { fleet, made, link, changes };
}

const local = (value: unknown): Slice => ({ machine: "cmp_home", status: "ok", has: true, value, at: Date.now() });

test("a VM off with no copy adds nothing, and nobody answering is no answer, never an empty list", async () => {
  const { fleet } = setup({ cmp_vm: { state: "stopped" }, cmp_mac: { delay: 10_000, answers: { list_live_sessions: [row("t2")] } } });
  const read = (machine: string) => fleet.read({ machine, workspace: "w", command: "list_live_sessions", args: { project: "p1" } });
  const [vm, mac] = await Promise.all([read("cmp_vm"), read("cmp_mac")]);
  assert.deepEqual([vm.status, vm.has], ["off", false]);
  assert.deepEqual([mac.status, mac.has], ["no_answer", false]);
  assert.equal(fleet.merge("list_live_sessions", [vm, mac], "w"), undefined, "nothing to show is not []");
  assert.equal(fleet.merge("list_projects", [vm, mac], "w"), undefined);
  assert.deepEqual(fleet.merge("list_live_sessions", [local([row("t1")]), vm, mac], "w"), [row("t1")], "the window's own slice still paints");
});

test("a VM that turns off is asked once more for the relay's copy, newer than what was read while it ran", async () => {
  const answers: Record<string, Answer> = { load_session: { turns: ["pregunta"] } };
  const { fleet, link } = setup({ cmp_vm: { cachedAt: "2026-10-24T10:00:00Z", answers } }, [VM]);
  const read = () => fleet.read({ machine: "cmp_vm", workspace: "w", command: "load_session", args: { id: "t1" } });
  assert.equal((await read()).status, "ok");
  // La respuesta terminó sin que nadie la leyera y la VM dejó su copia al apagarse.
  answers.load_session = { turns: ["pregunta", "respuesta"] };
  link("cmp_vm").setState("stopped");
  const off = await read();
  assert.deepEqual([off.status, off.value], ["cached", { turns: ["pregunta", "respuesta"] }]);
  assert.equal(off.at, Date.parse("2026-10-24T10:00:00Z"));
  const calls = link("cmp_vm").calls.length;
  assert.equal((await read()).status, "cached");
  assert.equal(link("cmp_vm").calls.length, calls, "once asked, the copy here answers again without the network");
});

test("merged rows say their machine and the state of its slice;the window's rows stay as they are", async () => {
  const { fleet } = setup({ cmp_vm: { answers: { list_live_sessions: [{ ...row("t1"), updated_at: 5 }] } } }, [VM]);
  const vm = await fleet.read({ machine: "cmp_vm", workspace: "w", command: "list_live_sessions", args: { project: "p1" } });
  const merged = fleet.merge("list_live_sessions", [local([{ ...row("t1"), updated_at: 1 }]), vm], "w") as Record<string, unknown>[];
  assert.deepEqual(merged.map((r) => [r.id, r.machine ?? null, r.machine_status ?? null, r.machine_on ?? null]), [["cmp_vm~t1", "cmp_vm", "ok", true], ["t1", null, null, null]]);
});

test("a delegated task of another machine names its launcher with the same prefix as the ids, so the list hides it under it", async () => {
  const rows = [{ ...row("l"), updated_at: 2 }, { ...row("d"), updated_at: 1, launched_by: "l", launcher_available: true }, { ...row("s"), parent: "l" }];
  const { fleet } = setup({ cmp_vm: { answers: { list_live_sessions: rows } } }, [VM]);
  const vm = await fleet.read({ machine: "cmp_vm", workspace: "w", command: "list_live_sessions", args: { project: "p1" } });
  const merged = fleet.merge("list_live_sessions", [vm], "w") as Record<string, unknown>[];
  assert.deepEqual(merged.map((r) => [r.id, r.launched_by ?? null, r.parent ?? null]), [["cmp_vm~l", null, null], ["cmp_vm~d", "cmp_vm~l", null], ["cmp_vm~s", null, "cmp_vm~l"]]);
  const mine = fleet.merge("list_live_sessions", [local(rows)], "w") as Record<string, unknown>[];
  assert.equal(mine[1].launched_by, "l", "the window's own rows keep their ids");
});

test("workspace members come from the account registry, not from whoever answered last", () => {
  const { fleet } = setup({}, [VM, MAC]);
  fleet.setRegistry([{ id: "w", name: "W", projects: [], computers: ["cmp_home", "cmp_vm"] } as never]);
  assert.deepEqual(fleet.membersOf("w"), ["cmp_vm"]);
  assert.deepEqual(fleet.membersOf("w9"), [], "a workspace the account does not have has no remote members");
  fleet.setRegistry(null);
  fleet.setMachines([{ ...VM, linked: new Set(["w"]) }, { ...MAC, linked: new Set(["w2"]) }]);
  assert.deepEqual(fleet.membersOf("w"), ["cmp_vm"], "without a registry, the links say it");
  fleet.setRegistry([{ id: "w", name: "W", projects: [], computers: ["cmp_home"] } as never]);
  assert.deepEqual(fleet.membersOf("w2"), ["cmp_mac"], "a workspace outside the registry that a machine's row lists is still that machine's");
});

test("regression: an organization workspace goes only to the machines that serve it, never to a personal VM that lists no links", () => {
  const org = { id: "fqgx1w8m", name: "Danil Workspace" };
  const endpoint: MachineInfo = { id: "cmp_nube", name: "Nube IA", wakes: false, linked: new Set<string>(), organization: { id: "org_01", workspaces: [org] } };
  const { fleet } = setup({}, [VM, endpoint, MAC]);
  assert.deepEqual(fleet.membersOf(org.id), ["cmp_nube"], "without a registry, a machine with no link list does not serve it");
  assert.deepEqual(fleet.membersOf("w"), ["cmp_vm", "cmp_mac"], "a workspace no organization serves keeps today's rule");
  fleet.setMachines([VM, endpoint, { ...MAC, child: true }]);
  fleet.setRegistry([{ id: "w", name: "W", projects: [], computers: ["cmp_vm"] } as never]);
  assert.deepEqual(fleet.membersOf(org.id), ["cmp_nube"], "with a registry, a child machine does not take it either");
  assert.deepEqual(fleet.membersOf("w"), ["cmp_vm", "cmp_mac"]);
});

test("rows from /v1/machines: an added workspace goes only to its organization's machine once it lists it, never to a personal one", () => {
  const org: MachineInfo = { id: "cmp_org", name: "Servidor Acme", wakes: false, kind: "organization", organizationId: "org_A" };
  const other: MachineInfo = { id: "cmp_orgB", name: "Servidor Beta", wakes: false, kind: "organization", organizationId: "org_B" };
  const personal: MachineInfo = { id: "cmp_vm", name: "Danil VM", wakes: true, kind: "personal" };
  const { fleet, changes } = setup({}, [personal, org, other]);
  assert.equal(fleet.available("org_A"), null, "before its machine answers, the source is not settled");
  assert.deepEqual(fleet.membersOf("ws_acme"), ["cmp_vm", "cmp_org", "cmp_orgB"], "unknown yet: today's rule");
  changes.length = 0;
  fleet.setListing("cmp_org", [{ id: "ws_acme", name: "Acme" }, { id: "ws_ops", name: "Ops" }]);
  assert.deepEqual(changes, ["cmp_org"]);
  assert.deepEqual(fleet.membersOf("ws_acme"), ["cmp_org"], "once listed, only the organization's machine");
  assert.deepEqual(fleet.available("org_A"), [{ id: "ws_acme", name: "Acme" }, { id: "ws_ops", name: "Ops" }]);
  assert.equal(fleet.available("org_B"), null, "another organization stays unsettled");
  fleet.setListing("cmp_vm", [{ id: "ws_acme", name: "Acme" }]);
  assert.deepEqual(fleet.membersOf("ws_acme"), ["cmp_org"], "a personal machine listing it does not serve it");
  assert.deepEqual(fleet.organizationMachines("org_A"), ["cmp_org"]);
  fleet.setListing("cmp_org", []);
  assert.deepEqual(fleet.available("org_A"), [], "an empty answer is settled and empty");
  fleet.setMachines([personal, other]);
  assert.equal(fleet.available("org_A"), null, "a machine that leaves takes its listing with it");
});

test("a list_workspaces read of an organization machine becomes its listing, and listeners hear it", async () => {
  const org: MachineInfo = { id: "cmp_org", name: "Servidor Acme", wakes: false, kind: "organization", organizationId: "org_A" };
  const { fleet } = setup({ cmp_org: { answers: { list_workspaces: { workspaces: [{ id: "ws_acme", name: "Acme" }, { id: "ws_ops" }], active: "ws_acme" } } } }, [org]);
  const heard: string[] = [];
  const stop = fleet.onListing((machine) => heard.push(machine));
  await fleet.read({ machine: "cmp_org", workspace: null, command: "list_workspaces" });
  assert.deepEqual(fleet.available("org_A"), [{ id: "ws_acme", name: "Acme" }, { id: "ws_ops", name: "ws_ops" }]);
  assert.deepEqual(heard, ["cmp_org"]);
  stop();
  fleet.setListing("cmp_org", []);
  assert.deepEqual(heard, ["cmp_org"], "after stop, nothing more is heard");
});

test("regression: a workspace a personal machine lists never goes to the organization machine that does not list it", () => {
  const org: MachineInfo = { id: "cmp_org", name: "Danil Server", wakes: false, kind: "organization", organizationId: "org_A" };
  const personal: MachineInfo = { id: "cmp_vm", name: "Danil VM", wakes: false, kind: "personal" };
  const { fleet } = setup({}, [org, personal]);
  fleet.setListing("cmp_org", [{ id: "ws_acme", name: "Acme" }]);
  fleet.setListing("cmp_vm", [{ id: "mine", name: "Mía" }]);
  assert.deepEqual(fleet.membersOf("mine"), ["cmp_vm"], "only the machine that lists it");
  assert.deepEqual(fleet.membersOf("ws_acme"), ["cmp_org"]);
  assert.deepEqual(fleet.membersOf("unknown"), ["cmp_vm"], "an organization machine whose list is known does not take what it does not list");
});

test("an action to an own machine that is off fails at once with machine_off; to a VM it wakes it first", async () => {
  const woken: string[] = [];
  const { fleet, link } = setup({ cmp_vm: { state: "stopped", answers: { set_session_stage: null, send_message: "t1" } }, cmp_mac: { state: "offline" } }, [VM, MAC], {
    wake: async (machine) => {
      woken.push(machine);
      setTimeout(() => link(machine).setState("online"), 20);
      return true;
    },
  });
  await assert.rejects(fleet.call({ machine: "cmp_mac", workspace: "w", command: "send_message", args: { project: "p1" } }), (e: FleetError) => e.code === "machine_off" && !e.canWake);
  assert.equal(link("cmp_mac").calls.length, 0, "nothing tries to start the person's own machine");

  await fleet.call({ machine: "cmp_vm", workspace: "w", command: "set_session_stage", args: { project: "p1", id: "cmp_vm~t1", stage: null } });
  assert.deepEqual(woken, ["cmp_vm"], "a non-intent action starts the VM through the control plane first");
  assert.equal(link("cmp_vm").calls.at(-1)?.timeout, 200);
});

test("a machine whose engine speaks another contract is marked outdated and cleared by its next compatible hello", async () => {
  const { fleet, link } = setup({ cmp_vm: { error: "version_mismatch" } }, [VM], { compatible: (c) => (c ? c === "mine" : null) });
  const slice = await fleet.read({ machine: "cmp_vm", workspace: "w", command: "list_projects", args: {} });
  assert.equal(slice.status, "outdated");
  assert.equal(fleet.power("cmp_vm"), "outdated");
  await assert.rejects(fleet.call({ machine: "cmp_vm", workspace: "w", command: "send_message", args: {} }), (e: FleetError) => e.code === "version_mismatch");
  link("cmp_vm").setState("online");
  assert.equal(fleet.power("cmp_vm"), "outdated", "coming online alone says nothing about its contract");
  link("cmp_vm").hello("theirs");
  assert.equal(fleet.power("cmp_vm"), "outdated");
  link("cmp_vm").hello("mine");
  assert.equal(fleet.power("cmp_vm"), "on", "the engine caught up");
});

test("events of a workspace no machine has linked say the links are stale; one linked on another machine does not", () => {
  const unlinked: [string, string[]][] = [];
  const seen: unknown[] = [];
  const { fleet, link } = setup({ cmp_vm: {}, cmp_mac: {} }, [{ ...VM, linked: new Set(["w1"]) }, { ...MAC, linked: new Set(["w2"]) }], {
    onEvents: (_machine, events) => seen.push(...events),
    onUnlinked: (machine, workspaces) => unlinked.push([machine, workspaces]),
  });
  fleet.subscribeEvents();
  link("cmp_vm").push({ cursor: 1, events: [{ name: "workspace.changed", workspace: "w3", payload: { workspace: "w3", settings_version: 1 } }] });
  link("cmp_vm").push({ cursor: 2, events: [{ name: "chat", payload: { workspace: "w2", session: "t1" } }] });
  assert.deepEqual(unlinked, [["cmp_vm", ["w3"]]]);
  // The stale row still filters them until the list is read again.
  assert.deepEqual(seen, []);
  fleet.setMachines([{ ...VM, linked: new Set(["w1", "w3"]) }, { ...MAC, linked: new Set(["w2"]) }]);
  link("cmp_vm").push({ cursor: 3, events: [{ name: "chat", payload: { workspace: "w3", session: "t2" } }] });
  assert.deepEqual(unlinked.length, 1);
  assert.equal(seen.length, 1);
});

test("projects keep one row per id with the machines that have them, and the registry fills the rest", async () => {
  const { fleet } = setup({ cmp_vm: { answers: { list_projects: [{ id: "p1", name: "P1" }, { id: "p2", name: "P2", materialized: false, remote_url: "https://x/p2" }] } } }, [VM]);
  fleet.setRegistry([{ id: "w", name: "W", computers: ["cmp_vm"], projects: [{ id: "p3", name: "P3", remote_url: null, home_computer_id: "cmp_vm" }] } as never]);
  const vm = await fleet.read({ machine: "cmp_vm", workspace: "w", command: "list_projects", args: {} });
  const merged = fleet.merge("list_projects", [local([{ id: "p1", name: "P1" }]), vm], "w") as Record<string, unknown>[];
  assert.deepEqual(merged.map((p) => [p.id, p.machines]), [["p1", ["cmp_home", "cmp_vm"]], ["p2", []], ["p3", ["cmp_vm"]]]);
});

test("carry: a bare task id never travels to another machine, work_export wakes like an intent, and the fleet can wake a VM on request", async () => {
  const woken: string[] = [];
  const { fleet, link } = setup({ cmp_vm: { state: "stopped", answers: { work_status: { ahead: 0 } } }, cmp_mac: { state: "offline" } }, [VM, MAC], {
    wake: async (machine) => {
      woken.push(machine);
      setTimeout(() => link(machine).setState("online"), 20);
      return true;
    },
  });
  assert.equal(classOf("work_export"), "intent");
  await assert.rejects(fleet.call({ machine: "cmp_vm", workspace: "w", command: "work_status", args: { project: "p1", task: "t1" } }), (e: FleetError) => e.code === "cross_machine");
  assert.deepEqual(fleet.argsFor("cmp_vm", { task: "cmp_vm~t1", transfer: "tx-1" }), { task: "t1", transfer: "tx-1" }, "its own task goes bare; the client's transfer id is never touched");
  await assert.rejects(fleet.wake("cmp_mac"), (e: FleetError) => e.code === "machine_off" && !e.canWake, "the person's own machine is not started");
  await fleet.wake("cmp_vm");
  assert.deepEqual(woken, ["cmp_vm"]);
  assert.equal(fleet.power("cmp_vm"), "on");
  await fleet.wake("cmp_vm");
  assert.deepEqual(woken, ["cmp_vm"], "an awake machine is not started again");
});

test("without a Danil license a machine keeps its slice with a named state, asks nothing more, and «Reintentar» reopens it", async () => {
  const { fleet, link, changes } = setup({ cmp_vm: { answers: { list_live_sessions: [row("t1")] } } }, [VM]);
  const envelope = { machine: "cmp_vm", workspace: "w", command: "list_live_sessions", args: { project: "p1" } };
  await fleet.read(envelope);
  link("cmp_vm").block("license_required");
  assert.ok(changes.filter((c) => c === "cmp_vm").length >= 2, "the UI hears it");
  const before = link("cmp_vm").calls.length;
  const slice = await fleet.read(envelope);
  assert.deepEqual([slice.status, slice.value], ["license_required", [row("t1")]], "the slice stays, with its name");
  await assert.rejects(fleet.call({ machine: "cmp_vm", workspace: "w", command: "send_message", args: { project: "p1" } }), (e: FleetError) => e.code === "license_required");
  assert.equal(link("cmp_vm").calls.length, before, "nothing is sent, nothing loops");
  assert.equal(fleet.license(), "license_required");
  assert.equal(fleet.sliceStatuses().cmp_vm.status, "license_required");
  fleet.retry();
  assert.equal(link("cmp_vm").retries(), 1);
  assert.equal(fleet.license(), null);
  assert.equal((await fleet.read(envelope)).status, "ok");
});

/** Como el canal con ticket de `/v1/machines`: apagada, el borde contesta `409 machine_stopped` y la sesión se detiene sin encender nada (#883). */
function stoppedChannel(answers: Record<string, Answer>) {
  let starts = 0;
  const online: string[] = [];
  const { fleet, link } = setup({ cmp_vm: { state: "stopped", answers } }, [VM], {
    wake: async (machine) => {
      starts += 1;
      // Como `POST /start` mientras otro sigue en curso: `409 operation_in_progress`.
      if (starts > 1) return false;
      await new Promise((done) => setTimeout(done, 20));
      setTimeout(() => link(machine).setState("online"), 10);
      return true;
    },
  });
  link("cmp_vm").block("machine_stopped");
  const seen = (command: string) => () => (online.push(`${command}:${link("cmp_vm").state()}`), `${command}-ok`);
  return { fleet, link, seen, online, starts: () => starts };
}

for (const command of ["send_message", "add_account"]) {
  test(`${command} to a machine whose ticket said machine_stopped starts it through the control plane first, then delivers it once`, async () => {
    const m = stoppedChannel({});
    m.link("cmp_vm").options.answers = { [command]: m.seen(command) };
    await m.fleet.call({ machine: "cmp_vm", workspace: "w", command, args: { project: "p1", session: null } });
    assert.equal(m.starts(), 1, "the channel cannot start it: the control plane does, before the call");
    assert.equal(m.link("cmp_vm").retries(), 1, "once started, the session asks for a new ticket");
    assert.deepEqual(m.online, [`${command}:online`], "delivered once, already online");
    assert.equal(m.fleet.power("cmp_vm"), "on");
  });
}

test("two intents to a stopped machine share one start and are each delivered once", async () => {
  const m = stoppedChannel({});
  m.link("cmp_vm").options.answers = { add_account: m.seen("add_account"), send_message: m.seen("send_message") };
  await Promise.all([
    m.fleet.call({ machine: "cmp_vm", workspace: "w", command: "add_account", args: {} }),
    m.fleet.call({ machine: "cmp_vm", workspace: "w", command: "send_message", args: { project: "p1", session: null } }),
  ]);
  assert.equal(m.starts(), 1, "one start per machine while one is in flight");
  assert.deepEqual(m.online.sort(), ["add_account:online", "send_message:online"]);
});

test("send_message to an off VM still starts it: it is not deferred", async () => {
  const { fleet, link } = setup({ cmp_vm: { state: "stopped", answers: { send_message: "r1" } } }, [VM]);
  await fleet.call({ machine: "cmp_vm", workspace: "w", command: "send_message", args: { project: "p1" } });
  assert.equal(link("cmp_vm").state(), "online");
  assert.deepEqual(fleet.deferred("cmp_vm"), []);
});

test("after the queue changes, a read of an off machine asks the relay again (its copy reflects the queue) once per read", async () => {
  const rows = [row("t1"), row("t2")];
  const { fleet, link } = setup({ cmp_vm: { state: "stopped", cachedAt: "2026-10-23T10:00:00Z", answers: { list_live_sessions: () => rows } } }, [VM]);
  const read = () => fleet.read({ machine: "cmp_vm", workspace: "w", command: "list_live_sessions", args: { project: "p1" } });
  await read();
  await read();
  assert.equal(link("cmp_vm").calls.length, 1, "with nothing queued, an off machine with a copy here is asked once");
  await fleet.call({ machine: "cmp_vm", workspace: "w", command: "set_task_archived", args: { project: "p1", id: "cmp_vm~t1", archived: true } });
  rows.shift();
  const after = await read();
  assert.deepEqual((after.value as { id: string }[]).map((r) => r.id), ["t2"], "the relay's copy with the queue applied");
  await read();
  assert.equal(link("cmp_vm").calls.filter((c) => c.command === "list_live_sessions").length, 2, "and then it is settled again");
});

test("AI credentials keep their machine even when their email matches", () => {
  const { fleet } = setup({ cmp_vm: { state: "online" }, cmp_mac: { state: "offline" } }, [VM, MAC], { self: null });
  const slice = (machine: string, value: unknown): Slice => ({ machine, status: "ok", has: true, value, at: 0 });
  const merged = fleet.merge("list_accounts", [
    slice("cmp_vm", { active: "a1", accounts: [{ id: "a1", identity: "Ana@Example.com" }, { id: "a2", label: "Sin correo" }] }),
    slice("cmp_mac", { active: null, accounts: [{ id: "b1", identity: "ana@example.com" }] }),
  ]) as { active: string; accounts: { id: string; label?: string; machines: { machine: string; id: string; on: boolean }[] }[] };
  assert.equal(merged.accounts.length, 3);
  assert.deepEqual(merged.accounts[0].machines, [
    { machine: "cmp_vm", id: "cmp_vm~a1", on: true },
  ]);
  assert.equal(merged.accounts[0].id, "cmp_vm~a1", "the id is the one of a machine that is on");
  assert.equal(merged.active, "cmp_vm~a1");
  assert.equal(merged.accounts[1].label, "Sin correo · Danil VM", "without an email it is named with its machine");
  assert.deepEqual(merged.accounts[2].machines, [{ machine: "cmp_mac", id: "cmp_mac~b1", on: false }]);
});

test("local desktop accounts never append '· local', custom_label is never suffixed, and fleet.name(self) uses selfName", () => {
  const { fleet } = setup({ cmp_vm: { state: "online" } }, [VM], { self: "local", selfName: () => "MacBook Pro" });
  assert.equal(fleet.name("local"), "MacBook Pro");
  const slice = (machine: string, value: unknown): Slice => ({ machine, status: "ok", has: true, value, at: 0 });
  const merged = fleet.merge("list_accounts", [
    slice("local", { active: "a1", accounts: [{ id: "a1", label: "Cuenta 1", identity: null }] }),
    slice("cmp_vm", { active: null, accounts: [
      { id: "v1", label: "Trabajo", custom_label: true, identity: null },
      { id: "v2", label: "Cuenta 2", identity: null },
    ] }),
  ]) as { active: string; accounts: { id: string; label?: string }[] };
  assert.deepEqual(
    merged.accounts.map((a) => [a.id, a.label]),
    [
      ["a1", "Cuenta 1"],
      ["cmp_vm~v1", "Trabajo"],
      ["cmp_vm~v2", "Cuenta 2 · Danil VM"],
    ],
  );
});

test("the git of the tasks of a folder: each machine gets only its own priority ids and the answers join by task", async () => {
  const { fleet, link } = setup({ cmp_vm: { answers: { list_session_git: { t1: { branch: "vm" } } } }, cmp_mac: { answers: { list_session_git: { t1: { branch: "mac" } } } } }, [VM, MAC], { self: null });
  const args = { project: "p1", priority: ["cmp_vm~t1", "cmp_mac~t1"] };
  const slices = await Promise.all(["cmp_vm", "cmp_mac"].map((machine) => fleet.read({ machine, workspace: "w", command: "list_session_git", args })));
  assert.deepEqual(link("cmp_vm").calls[0].args.priority, ["t1"]);
  assert.deepEqual(link("cmp_mac").calls[0].args.priority, ["t1"]);
  assert.deepEqual(fleet.merge("list_session_git", slices), { "cmp_vm~t1": { branch: "vm" }, "cmp_mac~t1": { branch: "mac" } });
});

test("a task of another machine can be mentioned: listed with its panel id and sent where it does not live as elsewhere", async () => {
  const candidate = (id: string, title: string) => ({ target: { kind: "task", projectId: "p1", sessionId: id }, title, projectName: "Danil", alias: "", branch: "feat/x", available: true, archived: false, updatedAt: 1 });
  const { fleet, link } = setup({ cmp_vm: { answers: { list_task_mentions: [candidate("t1", "En la VM")] } } }, [VM]);
  const vm = await fleet.read({ machine: "cmp_vm", workspace: "w", command: "list_task_mentions", args: {} });
  const merged = fleet.merge("list_task_mentions", [local([candidate("t1", "Aquí")]), vm], "w") as { target: { sessionId: string }; machine?: string }[];
  assert.deepEqual(merged.map((c) => [c.target.sessionId, c.machine ?? null]), [["t1", null], ["cmp_vm~t1", "cmp_vm"]]);

  const about = { machine_name: "vm-principal", title: "En la VM", branch: "feat/x" };
  const vmTask = { target: { kind: "task", projectId: "p1", sessionId: "cmp_vm~t1", about }, start: 0, end: 2, text: "@x" };
  const homeTask = { target: { kind: "task", projectId: "p1", sessionId: "t2", about: { machine_name: "Mac", title: "Aquí" } }, start: 3, end: 5, text: "@y" };
  const here = fleet.argsFor("cmp_home", { prompt: "@x @y", task_mentions: [vmTask, homeTask] }).task_mentions as Record<string, unknown>[];
  assert.deepEqual(here[0], { target: { kind: "task", projectId: "p1", sessionId: "t1" }, start: 0, end: 2, text: "@x", elsewhere: { machine: "cmp_vm", ...about } });
  assert.deepEqual(here[1], { target: { kind: "task", projectId: "p1", sessionId: "t2" }, start: 3, end: 5, text: "@y" }, "its own task goes bare, without what the window saw");

  await fleet.call({ machine: "cmp_vm", workspace: "w", command: "inject_message", args: { project: "p1", session: "cmp_vm~t9", prompt: "@x @y", task_mentions: [vmTask, homeTask] } });
  const sent = link("cmp_vm").calls.at(-1)?.args.task_mentions as Record<string, unknown>[];
  assert.deepEqual(sent[0], { target: { kind: "task", projectId: "p1", sessionId: "t1" }, start: 0, end: 2, text: "@x" });
  assert.deepEqual(sent[1].elsewhere, { machine: "cmp_home", machine_name: "Mac", title: "Aquí" });

  const stored = { turns: [{ task_mentions: [{ target: { kind: "task", projectId: "p1", sessionId: "t1" } }, { target: { kind: "task", projectId: "p1", sessionId: "t2" }, elsewhere: { machine: "cmp_home" } }] }] };
  const read = fleet.encode("cmp_vm", stored, "load_session") as typeof stored;
  assert.deepEqual(read.turns[0].task_mentions.map((m) => m.target.sessionId), ["cmp_vm~t1", "t2"], "a mention saved there opens the task where it lives");
  assert.deepEqual(fleet.argsFor("cmp_home", { task_mentions: read.turns[0].task_mentions }).task_mentions, [
    { target: { kind: "task", projectId: "p1", sessionId: "t1" }, elsewhere: { machine: "cmp_vm" } },
    { target: { kind: "task", projectId: "p1", sessionId: "t2" } },
  ], "sent again from the queue, each one still says where it lives");
});

test("composer taskMentions reach the receiving engine with its own ids and no UI metadata", async () => {
  const { fleet, link } = setup({ cmp_vm: { answers: { send_message: "t9" } } }, [VM]);
  const remote = { target: { kind: "task", projectId: "p1", sessionId: "cmp_vm~t1", about: { title: "VM task" } }, start: 0, end: 2, text: "@x" };
  const home = { target: { kind: "task", projectId: "p1", sessionId: "t2", about: { title: "Home task" } }, start: 3, end: 5, text: "@y" };
  await fleet.call({ machine: "cmp_vm", workspace: "w", command: "send_message", args: { project: "p1", session: "cmp_vm~t9", prompt: "@x @y", taskMentions: [remote, home] } });
  assert.deepEqual(link("cmp_vm").calls.at(-1)?.args.taskMentions, [
    { target: { kind: "task", projectId: "p1", sessionId: "t1" }, start: 0, end: 2, text: "@x" },
    { target: { kind: "task", projectId: "p1", sessionId: "t2" }, start: 3, end: 5, text: "@y", elsewhere: { machine: "cmp_home", title: "Home task" } },
  ]);
});

test("workspace context survives when only a later machine has a primary source", () => {
  const { fleet } = setup({ cmp_vm: {}, cmp_mac: {} });
  const first = { id: "w", context_root: null };
  const slices: Slice[] = [
    { ...local({ active: "w", workspaces: [first] }), machine: "cmp_vm" },
    { ...local({ active: "w", workspaces: [{ id: "w", context_root: "/lab/context", context_machine: "cmp_vm" }] }), machine: "cmp_mac" },
  ];
  for (const command of ["list_workspaces", "workspaces_startup"]) {
    const result = fleet.merge(command, slices) as { workspaces: { context_root: string | null; context_machine: string }[] };
    assert.equal(result.workspaces[0].context_root, "/lab/context");
    assert.equal(result.workspaces[0].context_machine, "cmp_mac", "the envelope owns the source, regardless of row metadata");
    assert.equal(first.context_root, null, "merging does not change a machine's saved slice");
  }
});

test("storage never wakes a machine and a slow scan is not retried", async () => {
  const off = setup({ cmp_vm: { state: "stopped" } }, [VM]);
  for (const command of ["list_storage", "reclaim_storage", "empty_build_cache", "collect_orphans"]) {
    await assert.rejects(off.fleet.call({ machine: "cmp_vm", workspace: "w", command }), (error: FleetError) => error.code === "machine_off");
  }
  assert.equal(off.link("cmp_vm").calls.length, 0);
  const slow = setup({ cmp_vm: { error: "io" } }, [VM]);
  await assert.rejects(slow.fleet.call({ machine: "cmp_vm", workspace: "w", command: "list_storage", args: { refrescar: true } }));
  assert.equal(slow.link("cmp_vm").calls.length, 1, "the scan may still be running after the transport fails");
});

test("the in-memory slice cache evicts old pages and keeps the recently used one", async () => {
  const { SliceBook } = await import("../src/slices.ts");
  const book = new SliceBook();
  for (let i = 0; i < 40; i++) {
    book.put({ machine: "mac", status: "ok", has: true, at: i, value: "x".repeat(300_000) }, String(i));
    if (i > 0) book.get("mac", "0");
  }
  assert.ok(book.get("mac", "0"));
  assert.equal(book.get("mac", "1"), null);
  assert.ok(book.get("mac", "39"));
  book.forget("mac");
  assert.equal(book.get("mac", "0"), null);
  assert.equal(book.get("mac", "39"), null);
});

/** Un relay que ya contesta en vivo aunque el último `state` de la sesión no lo dijo (2026-11-12, «Nube IA»). */
function answeringLink(state: MachineState, answers: Record<string, unknown>) {
  const link = fakeLink({ state, answers });
  link.call = (id, command, workspace, _folder, args) => {
    link.calls.push({ id, command, workspace, args: args as Record<string, unknown> });
    return Promise.resolve({ value: answers[command] ?? null, cached: null });
  };
  return link;
}

test("regression: a machine whose session last said offline or starting is on once it answers live, and the next state frame wins again", async () => {
  for (const stale of ["offline", "starting", "unknown"] as const) {
    const link = answeringLink(stale, { list_live_sessions: [row("t1")], rename_session: { ok: true } });
    const changes: string[] = [];
    let wakes = 0;
    const fleet = new Fleet({ self: "cmp_home", connect: () => link, wake: async () => { wakes++; return true; }, deadlines: { read: 40, action: 200, intent: 400 }, onChange: (m) => changes.push(m) });
    fleet.setMachines([VM]);
    assert.notEqual(fleet.power("cmp_vm"), "on", `${stale}: before any answer, the session's state`);
    const slice = await fleet.read({ machine: "cmp_vm", workspace: "w", command: "list_live_sessions", args: { project: "p1" } });
    assert.equal(slice.status, "ok");
    assert.equal(fleet.power("cmp_vm"), "on", `${stale}: a live answer corrects the power`);
    assert.ok(changes.includes("cmp_vm"), "the window repaints it");
    await fleet.call({ machine: "cmp_vm", workspace: "w", command: "rename_session", args: { id: "cmp_vm~t1", title: "x" } });
    await fleet.wake("cmp_vm");
    assert.equal(wakes, 0, `${stale}: a machine that answers is never woken`);
    link.setState("offline");
    assert.equal(fleet.power("cmp_vm"), "off", "a newer frame from the relay wins");
    link.setState("online");
    assert.equal(fleet.power("cmp_vm"), "on");
  }
});

/** The relay reads the disk of a VM that is off (`offline-disk-read-v1`) and answers without the `cached` mark. */
test("regression: tasks read from the disk of a stopped VM show up without marking it as on, so it can still be woken", async () => {
  for (const off of ["stopped", "suspended"] as const) {
    const link = answeringLink(off, { list_workspaces: { workspaces: [{ id: "w", name: "Product" }], active: "w" }, list_live_sessions: [row("t1")] });
    let wakes = 0;
    const fleet = new Fleet({ self: null, connect: () => link, wake: async () => { wakes++; link.setState("online"); return true; }, deadlines: { read: 40, action: 200, intent: 400 } });
    fleet.setMachines([VM]);
    await fleet.read({ machine: "cmp_vm", workspace: null, command: "list_workspaces" });
    assert.equal(fleet.lists("cmp_vm", "w"), true, `${off}: what its disk lists still says where the workspace lives`);
    const slice = await fleet.read({ machine: "cmp_vm", workspace: "w", command: "list_live_sessions", args: { project: "" } });
    assert.deepEqual([slice.has, slice.value], [true, [row("t1")]], `${off}: its tasks are listed`);
    assert.equal(fleet.power("cmp_vm"), "off", `${off}: a disk read does not turn the machine on`);
    assert.equal(slice.status, "cached", `${off}: as saved, not live`);
    await assert.rejects(fleet.call({ machine: "cmp_vm", workspace: "w", command: "check_git_host", args: { id: "github" } }), (e: FleetError) => e.code === "machine_off");
    await fleet.wake("cmp_vm");
    assert.equal(wakes, 1, `${off}: it can still be woken`);
    assert.equal(fleet.power("cmp_vm"), "on");
  }
});

test("regression: an organization endpoint is always on: no «Encender», no wake, and a stale starting never blocks it", async () => {
  const org = { id: "ws_org", name: "Danil Foundation" };
  // La fila de un endpoint dice `wakeable: true` (el plano de control enciende su servidor).
  const endpoint: MachineInfo = { id: "cmp_nube", name: "Nube IA", wakes: true, organization: { id: "org_01", workspaces: [org] } };
  const link = answeringLink("starting", { send_message: { ok: true }, create_empty_session: { id: "t9" } });
  let wakes = 0;
  const fleet = new Fleet({ self: "cmp_home", connect: () => link, wake: async () => { wakes++; return true; }, deadlines: { read: 40, action: 200, intent: 400 } });
  fleet.setMachines([endpoint]);
  assert.equal(fleet.info("cmp_nube")?.wakes, false, "never offered to be turned on");
  assert.equal(fleet.power("cmp_nube"), "on", "a stale starting is not «Encendiendo…»");
  await fleet.untilOnline("cmp_nube");
  link.setState("offline");
  assert.equal(fleet.power("cmp_nube"), "off", "only its relay saying offline turns it off");
  await assert.rejects(fleet.wake("cmp_nube"), (e: FleetError) => e.code === "machine_off" && e.canWake === false);
  await fleet.call({ machine: "cmp_nube", workspace: org.id, command: "create_empty_session", args: { project: "p1" } });
  assert.equal(wakes, 0, "no wake intent ever reaches the control plane");
  assert.deepEqual(link.calls.map((c) => c.command), ["create_empty_session"], "the action went to its relay instead of being refused as off");
  assert.equal(fleet.power("cmp_nube"), "on", "and its live answer corrected the power");
});

test("launched tasks and coordinators resolve to the same machine-qualified rows", async () => {
  const child = { folder: "p1", task: "child", title: "New child", provider: "codex" };
  const updated = Date.now();
  const { fleet, link } = setup({ cmp_vm: { answers: {
    load_session: { id: "parent", turns: [{ meta: "task_launched", from_task: child, reply_to: { folder: "p1", task: "parent" } }] },
    list_delegated_sessions: [{ id: "child", folder: "p1", title: child.title, updated_at: updated, launched_by: "parent" }],
    task_coordinator: { ...child, task: "parent" },
  } } });
  const call = (command: string, id = "cmp_vm~parent") => fleet.call({ machine: "cmp_vm", workspace: "w", command, args: { project: "p1", id } });
  const session = await call("load_session") as { turns: { from_task: typeof child; reply_to: { task: string } }[] };
  const rows = await call("list_delegated_sessions") as { id: string; machine: string; machine_on: boolean; updated_at: number }[];
  const launch = session.turns[0].from_task;
  const row = rows.find(row => row.id === launch.task);
  assert.ok(row, "the launch card must find the real child instead of an epoch-dated placeholder");
  assert.equal(row.machine, "cmp_vm");
  assert.equal(row.machine_on, true);
  assert.equal(row.updated_at, updated);
  await call("load_session", launch.task);
  assert.equal(link("cmp_vm").calls.at(-1)?.args.id, "child", "opening the card reaches the child on its machine");
  const coordinator = await call("task_coordinator") as typeof child;
  assert.equal(coordinator.task, "cmp_vm~parent");
  assert.equal(session.turns[0].reply_to.task, coordinator.task);
});

test("task references use their explicit machine, including in locally saved messages", () => {
  const { fleet } = setup({ cmp_vm: {}, cmp_mac: {} });
  const ref = (machine?: string) => ({ folder: "p1", task: "same", title: "Task", provider: "codex", ...(machine ? { machine } : {}) });
  const value = { turns: [
    { from_task: ref() }, { from_task: ref("cmp_mac") }, { from_task: ref("cmp_home") },
  ] };
  const read = (machine: string) => (fleet.encode(machine, value, "load_session") as typeof value).turns.map(turn => turn.from_task.task);
  assert.deepEqual(read("cmp_vm"), ["cmp_vm~same", "cmp_mac~same", "same"]);
  assert.deepEqual(read("cmp_home"), ["same", "cmp_mac~same", "same"]);
  const event = encodeEvent({ self: "cmp_home", on: () => true, order: ["cmp_home", "cmp_vm"], registry: null }, "cmp_vm", "chat", {
    session: "parent", turn: { meta: "task_launched", from_task: ref(), reply_to: { folder: "p1", task: "parent" } },
  }) as { session: string; turn: { from_task: { task: string }; reply_to: { task: string } } };
  assert.deepEqual([event.session, event.turn.from_task.task, event.turn.reply_to.task], ["cmp_vm~parent", "cmp_vm~same", "cmp_vm~parent"], "live launches and reloaded history use the same identity");
  assert.equal((fleet.encode("cmp_vm", ref("cmp_mac"), "task_coordinator") as ReturnType<typeof ref>).task, "cmp_mac~same");
  assert.equal((fleet.encode("cmp_home", ref(), "task_coordinator") as ReturnType<typeof ref>).task, "same");
  assert.deepEqual(fleet.encode("cmp_vm", { task: "unrelated" }), { task: "unrelated" }, "untyped task fields are not references");
});

test("an explicit journal event sequence survives ID encoding without inventing one from its page cursor", () => {
  const seen: unknown[] = [];
  const { fleet, link } = setup({ cmp_vm: {} }, [VM], { onEvents: (_machine, events) => seen.push(...events) });
  fleet.subscribeEvents();
  link("cmp_vm").push({ cursor: 99, runtime: "engine-one", events: [
    { seq: 70, name: "chat", payload: { session: "t1", kind: "delta", text: "first" } },
    { name: "chat", payload: { session: "t1", kind: "delta", text: "second" } },
  ] });
  assert.deepEqual(seen, [
    { seq: 70, name: "chat", payload: { session: "cmp_vm~t1", kind: "delta", text: "first" } },
    { name: "chat", payload: { session: "cmp_vm~t1", kind: "delta", text: "second" } },
  ]); fleet.close();
});

test("same physical machine keeps simultaneous contexts isolated for links, reads, listings and membership", async () => {
  const links = new Map<string, ReturnType<typeof fakeLink>>();
  const fleet = new Fleet({ connect: (info) => {
    const link = fakeLink({ delay: 10, answers: { list_workspaces: { workspaces: [{ id: `workspace-${info.context}`, name: info.context }] }, list_tasks: [{ id: "task", title: info.context }] } });
    links.set(info.context!, link); return link;
  } });
  const info = { id: "physical", name: "Server", wakes: false, kind: "organization", organizationId: "org" };
  fleet.setMachines([{ ...info, context: "a" }, { ...info, context: "b" }]);
  assert.equal(fleet.machines().length, 2);
  assert.equal(fleet.info("physical"), undefined);
  assert.equal(fleet.info("physical", "a")?.id, "physical");
  const query = { machine: "physical", workspace: null, command: "list_workspaces" };
  const a = fleet.read({ ...query, context: "a" });
  assert.equal(fleet.read({ ...query, context: "a" }), a);
  const b = fleet.read({ ...query, context: "b" });
  assert.notEqual(a, b);
  const [sa, sb] = await Promise.all([a, b]);
  assert.equal(sa.context, "a"); assert.equal(sb.context, "b");
  assert.deepEqual(fleet.available("org", "a")?.map((w) => w.id), ["workspace-a"]);
  assert.deepEqual(fleet.available("org", "b")?.map((w) => w.id), ["workspace-b"]);
  assert.equal(fleet.available("org"), null);
  assert.deepEqual(fleet.membersOf("workspace-a", "a"), ["physical"]);
  assert.deepEqual(fleet.membersOf("workspace-a", "b"), []);
  assert.equal(fleet.leadOf("workspace-a", "a"), "physical");
  assert.equal(fleet.leadOf("workspace-a", "b"), null);
  await assert.rejects(fleet.call(query), { code: "unknown_machine" });
  assert.equal(links.get("a")!.calls.length, 1); assert.equal(links.get("b")!.calls.length, 1);
  fleet.close();
});

test("legacy calls stay legacy even beside contextual members and saved slices cannot cross contexts", async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  const book = new SliceBook(storage);
  book.put({ machine: "physical", status: "ok", has: true, value: "legacy", at: 1 }, "query");
  book.put({ machine: "physical", context: "a", status: "ok", has: true, value: "a", at: 2 }, "query");
  book.put({ machine: "physical", context: "b", status: "ok", has: true, value: "b", at: 3 }, "query");
  book.flush();
  const restored = new SliceBook(storage);
  assert.equal(restored.get("physical", "query")?.value, "legacy");
  assert.equal(restored.get("physical", "query", "a")?.value, "a");
  assert.equal(restored.get("physical", "query", "b")?.value, "b");
  restored.forget("physical", "a");
  assert.equal(restored.get("physical", "query", "a"), null);
  assert.equal(restored.get("physical", "query", "b")?.value, "b");
  assert.equal(restored.get("physical", "query")?.value, "legacy");
  assert.equal(memberKey("physical"), "physical");
  const fleet = new Fleet({ connect: (info) => fakeLink({ answers: { list_tasks: [{ id: "t", title: info.context ?? "legacy" }] } }) });
  fleet.setMachines([{ id: "physical", name: "Legacy", wakes: false }, { id: "physical", context: "a", name: "Scoped", wakes: false }]);
  assert.deepEqual((await fleet.raw({ machine: "physical", workspace: "w", command: "list_tasks" })).value, [{ id: "t", title: "legacy" }]);
  assert.deepEqual((await fleet.raw({ machine: "physical", context: "a", workspace: "w", command: "list_tasks" })).value, [{ id: "t", title: "a" }]);
  fleet.close();
});

test("re-adding the same contextual member never inherits its removed in-flight read", async () => {
  let connects = 0;
  const fleet = new Fleet({ connect: () => fakeLink({ delay: connects++ ? 0 : 20, answers: { list_tasks: [{ id: `task-${connects}`, title: "Only this connection" }] } }) });
  const info = { id: "physical", context: "a", name: "Server", wakes: false };
  const query = { machine: "physical", context: "a", workspace: "w", command: "list_tasks" };
  fleet.setMachines([info]);
  const old = fleet.read(query);
  fleet.setMachines([]); fleet.setMachines([info]);
  const replacement = fleet.read(query);
  assert.notEqual(old, replacement);
  assert.deepEqual((await replacement).value, [{ id: "task-2", title: "Only this connection" }]);
  await assert.rejects(old, { code: "unknown_machine" });
  assert.deepEqual(fleet.peek(query)?.value, [{ id: "task-2", title: "Only this connection" }]);
  fleet.close();
});

test("closing one context prunes all its live and unlisted cached machines, facts and late failures", async () => {
  const storage = memoryStorage();
  const saved = new SliceBook(storage);
  saved.put({ machine: "not-in-inventory", context: "closed", status: "ok", has: true, value: "private", at: 1 }, "query");
  saved.flush();
  const links = new Map<string, ReturnType<typeof fakeLink>>();
  const fleet = new Fleet({ storage, connect: (info) => {
    const link = fakeLink({ answers: { list_tasks: [{ id: info.context ?? "legacy" }] } });
    links.set(memberKey(info.id, info.context), link); return link;
  } });
  const row = { id: "physical", name: "Server", wakes: false };
  fleet.setMachines([row, { ...row, context: "closed" }, { ...row, id: "second", context: "closed" }, { ...row, context: "valid" }]);
  const query = { machine: "physical", workspace: "w", command: "list_tasks" };
  await Promise.all([fleet.read(query), fleet.read({ ...query, context: "closed" }), fleet.read({ ...query, context: "valid" })]);
  fleet.flush();
  fleet.setRegistry([{ id: "private-workspace", name: "Private" }], "closed");
  let rejectLate!: (reason: unknown) => void;
  links.get(memberKey("physical", "closed"))!.call = () => new Promise((_resolve, reject) => { rejectLate = reject; });
  const late = fleet.read({ ...query, context: "closed" });
  await new Promise(resolve => setTimeout(resolve, 0));
  fleet.pruneContexts(["valid"]);
  rejectLate({ code: "license_required" });
  await assert.rejects(late, { code: "unknown_machine" });
  assert.equal(links.get(memberKey("physical", "closed"))?.closed(), true);
  assert.equal(links.get(memberKey("second", "closed"))?.closed(), true);
  assert.equal(fleet.has("physical", "closed"), false);
  assert.equal(fleet.getRegistry("closed"), null);
  assert.equal(fleet.peek({ ...query, context: "closed" }), null);
  assert.equal(new SliceBook(storage).get("not-in-inventory", "query", "closed"), null);
  assert.equal(fleet.peek(query)?.has, true);
  assert.equal(fleet.peek({ ...query, context: "valid" })?.has, true);
  fleet.close();
});

test("continuation follows each machine and stops when that machine is removed", () => {
  const { fleet, link } = setup({cmp_vm: {state: "online"}, cmp_mac: {state: "offline"}});
  assert.equal(fleet.canContinue("cmp_vm"), true);
  assert.equal(fleet.canContinue("cmp_mac"), false);
  link("cmp_mac").setState("online");
  link("cmp_vm").setState("offline");
  assert.equal(fleet.canContinue("cmp_vm"), false);
  assert.equal(fleet.canContinue("cmp_mac"), true);
  fleet.setMachines([VM]);
  assert.equal(fleet.canContinue("cmp_mac"), false);
});

/** front-req-1: el 409 `machine_stopped` del ticket avisa con el contexto de la máquina; sin él, la ventana lo cuenta como otra máquina y vuelve a pedir la lista. */

test("startMember requests admission even when inventory says starting, fails fast on rejected ticket or terminal close, and joins in-flight wake on send_message", async () => {
  // 1. Inventory already reports `starting`, yet startMember still calls wake() to get a valid admission and bounds wait to action deadline.
  let wakeCalls = 0;
  const startingLink = fakeLink({ state: "starting" });
  const startingFleet = new Fleet({
    connect: () => startingLink,
    wake: async () => {
      wakeCalls += 1;
      return { ok: true, admission: { url: "wss://connect.danil.ai/v1/machines/cmp_vm/session", ticket: "t1" } };
    },
    deadlines: { read: 40, action: 40, intent: 5_000 },
  });
  startingFleet.setMachines([VM]);
  const startedAt = Date.now();
  await assert.rejects(startingFleet.wake("cmp_vm"), (e: FleetError) => e.code === "machine_timeout" && e.detail === "start");
  assert.equal(wakeCalls, 1, "inventory state=starting does not skip control plane wake/admission");
  assert.ok(Date.now() - startedAt < 1_000, "post-admission wait uses action deadline, never 330s/intent");
  startingFleet.close();

  // 2. If link.retry(admission) returns false (e.g. full pool), wake fails immediately without hanging.
  const fullLink = fakeLink({ state: "stopped" });
  fullLink.retry = () => false;
  const fullFleet = new Fleet({
    connect: () => fullLink,
    wake: async () => ({ ok: true, admission: { url: "wss://connect.danil.ai/v1/machines/cmp_vm/session", ticket: "t2" } }),
    deadlines: { read: 40, action: 5_000, intent: 5_000 },
  });
  fullFleet.setMachines([VM]);
  const fullStart = Date.now();
  await assert.rejects(fullFleet.wake("cmp_vm"), (e: FleetError) => e.code === "machine_off" && e.detail === "start_failed");
  assert.ok(Date.now() - fullStart < 1_000, "rejected ticket delivery fails fast");
  fullFleet.close();

  // 3. If link.onClose fires while waiting for online, wake fails immediately.
  const closeListeners = new Set<() => void>();
  const closingLink = fakeLink({ state: "stopped" });
  closingLink.onClose = (listener) => { closeListeners.add(listener); return () => void closeListeners.delete(listener); };
  const closingFleet = new Fleet({
    connect: () => closingLink,
    wake: async () => {
      setTimeout(() => { for (const listener of closeListeners) listener(); }, 5);
      return { ok: true, admission: { url: "wss://connect.danil.ai/v1/machines/cmp_vm/session", ticket: "t3" } };
    },
    deadlines: { read: 40, action: 5_000, intent: 5_000 },
  });
  closingFleet.setMachines([VM]);
  const closeStart = Date.now();
  await assert.rejects(closingFleet.wake("cmp_vm"), (e: FleetError) => e.code === "machine_lost");
  assert.ok(Date.now() - closeStart < 1_000, "terminal link close terminates wake immediately");
  closingFleet.close();

  // 3b. With an open mirror WS (`connected() === true`), `state: "online"` push resolves `wake`
  // immediately, aborts the pending `POST /tickets` poll, and does not tear down the promoted WS.
  let pushAborted = false;
  let retryCalls = 0;
  let resolveSlowWake!: (v: boolean) => void;
  const mirrorLink = fakeLink({ state: "stopped" });
  mirrorLink.connected = () => true;
  mirrorLink.retry = () => { retryCalls += 1; return true; };
  const mirrorFleet = new Fleet({
    connect: () => mirrorLink,
    wake: async (_id, _ctx, opts) => {
      opts?.signal?.addEventListener("abort", () => { pushAborted = true; }, { once: true });
      setTimeout(() => mirrorLink.setState("online"), 15);
      return await new Promise<boolean>((resolve) => { resolveSlowWake = resolve; });
    },
    deadlines: { read: 40, action: 5_000, intent: 5_000 },
  });
  mirrorFleet.setMachines([VM]);
  const pushStart = Date.now();
  await mirrorFleet.wake("cmp_vm");
  assert.ok(Date.now() - pushStart < 500, "push state:online resuelve wake al instante sin esperar Retry-After");
  assert.equal(pushAborted, true, "debe abortar el sondeo HTTP pendiente al recibir state:online");
  assert.equal(retryCalls, 0, "no debe reabrir el WS ya promovido a live");
  resolveSlowWake(false);
  mirrorFleet.close();

  // 4. An intent (send_message) arriving while auto-wake is already in flight awaits it silently instead of failing or double-waking.
  let intentWakes = 0;
  let finishWake!: () => void;
  const chatLink = fakeLink({ state: "stopped", answers: { send_message: "ok" } });
  const chatFleet = new Fleet({
    connect: () => chatLink,
    wake: async () => {
      intentWakes += 1;
      await new Promise<void>((resolve) => { finishWake = resolve; });
      chatLink.setState("online");
      return true;
    },
    deadlines: { read: 40, action: 200, intent: 5_000 },
  });
  chatFleet.setMachines([VM]);
  const autoWake = chatFleet.wake("cmp_vm");
  const send = chatFleet.call({ machine: "cmp_vm", workspace: "w", command: "send_message", args: { prompt: "hola" } });
  finishWake();
  const [_, sent] = await Promise.all([autoWake, send]);
  assert.equal(intentWakes, 1, "send_message shares the in-flight auto-wake");
  assert.equal(sent, "cmp_vm~ok");
  chatFleet.close();
});

test("send_message to a stopped VM with an open unblocked offline-mirror socket wakes via config.wake before calling the link", async () => {
  const order: string[] = [];
  const mirrorLink = fakeLink({ state: "stopped" });
  mirrorLink.call = async (_id, command) => {
    order.push(`call:${command}:${mirrorLink.state()}`);
    if (mirrorLink.state() !== "online") throw { code: "machine_off" };
    return { value: "turn_1", cached: null, deferred: null };
  };
  const fleet = new Fleet({
    self: null,
    connect: () => mirrorLink,
    wake: async () => {
      order.push("wake");
      mirrorLink.setState("online");
      return true;
    },
    deadlines: { read: 40, action: 200, intent: 5_000 },
  });
  fleet.setMachines([VM]);
  assert.equal(mirrorLink.blocked(), null, "offline-mirror socket is open and unblocked");
  const result = await fleet.call({ machine: "cmp_vm", workspace: "w", command: "send_message", args: { prompt: "hola" } });
  assert.equal(result, "cmp_vm~turn_1");
  assert.deepEqual(order, ["wake", "call:send_message:online"], "config.wake runs before send_message even on an unblocked offline-mirror socket");
  fleet.close();
});

test("Fleet.wake ignores stale hint:online while link.state() is unknown, handles CONNECTING->online push and aborts on close()", async () => {
  // 1. Stale hint="online" con link.state()==="unknown" NO debe resolver wake antes del frame real state:"online".
  const unknownLink = fakeLink({ state: "unknown" });
  let wakeFinished = false;
  let releaseWake!: (v: boolean) => void;
  const fleet1 = new Fleet({
    connect: () => unknownLink,
    wake: () => new Promise<boolean>((r) => { releaseWake = (v) => { wakeFinished = true; r(v); }; }),
    deadlines: { read: 40, action: 200, intent: 5_000 },
  });
  fleet1.setMachines([{ ...VM, state: "running" }]);
  let resolved1 = false;
  const w1 = fleet1.wake("cmp_vm").then(() => { resolved1 = true; });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(resolved1, false, "hint=online obsoleto no debe resolver wake con link.state()===unknown");
  assert.equal(wakeFinished, false);
  unknownLink.setState("online");
  await w1;
  assert.equal(resolved1, true);
  releaseWake(false);
  fleet1.close();

  // 2. Mirror inicialmente en CONNECTING (connected()===false) que abre y emite state:"online" en vuelo: resuelve por push y aborta signal.
  const connectingLink = fakeLink({ state: "stopped", connected: false });
  let abortedOnConnecting = false;
  const fleet2 = new Fleet({
    connect: () => connectingLink,
    wake: (_id, _ctx, opts) => new Promise<boolean>((resolve) => {
      opts?.signal?.addEventListener("abort", () => { abortedOnConnecting = true; resolve(false); }, { once: true });
      setTimeout(() => connectingLink.setState("online"), 15);
    }),
    deadlines: { read: 40, action: 200, intent: 5_000 },
  });
  fleet2.setMachines([VM]);
  await fleet2.wake("cmp_vm");
  assert.equal(abortedOnConnecting, true, "push state:online tras CONNECTING debe abortar signal del wake");
  fleet2.close();

  // 3. Fleet.close() aborta cualquier wake en vuelo.
  const closeLink = fakeLink({ state: "stopped" });
  let abortedOnClose = false;
  const fleet3 = new Fleet({
    connect: () => closeLink,
    wake: (_id, _ctx, opts) => new Promise<boolean>((resolve) => {
      opts?.signal?.addEventListener("abort", () => { abortedOnClose = true; resolve(false); }, { once: true });
    }),
    deadlines: { read: 40, action: 200, intent: 5_000 },
  });
  fleet3.setMachines([VM]);
  const w3 = fleet3.wake("cmp_vm").catch(() => "closed");
  await new Promise((r) => setTimeout(r, 15));
  fleet3.close();
  assert.equal(await w3, "closed");
  assert.equal(abortedOnClose, true, "Fleet.close() debe abortar signal del wake en vuelo");
});
