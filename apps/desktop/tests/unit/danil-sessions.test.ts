import assert from "node:assert/strict";
import { test } from "node:test";
import m2_assert from 'node:assert/strict';
import { Fleet, type MachineInfo } from '../../../../packages/fleet/src/index.ts';
import { danilAvailable, danilAvailableContext, danilMachines, isDanilWorkspace, listedOf, noteListing, readDanil, readDanilContext, setDanilFleet } from '../../../../packages/features/machines/src/queries/danil-source.ts';

{
/**
 * Una sesión de Danil por cuenta contra un motor simulado (`__TAURI_INTERNALS__`):
 * leer las sesiones, elegir la cuenta de un workspace, sus errores y el motor
 * anterior que no las trae.
 */

type Call = { command: string; args: Record<string, unknown> | undefined };
type Reply = (args: Record<string, unknown> | undefined) => unknown;

function engine(replies: Record<string, Reply>) {
  const calls: Call[] = [];
  (globalThis as { window?: unknown }).window = {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args?: Record<string, unknown>) => {
        calls.push({ command, args });
        const reply = replies[command];
        if (!reply) throw { what: { clave: "shell.service.command" }, detail: "command" };
        return reply(args);
      },
    },
  };
  return calls;
}

const sessions = () => import("../../../../packages/features/settings/src/queries/danil-sessions.ts");

const ALBERTO = {
  account: "u_alberto",
  email: "alberto@danil.ai",
  name: "Alberto Ceballos",
  photo: null,
  computer_id: "cmp_a",
  computer_name: "Mac de Alberto",
  default: true,
  workspaces: ["w1", "w2"],
  status: "connected" as const,
  online: true,
};
const FUNDACION = {
  ...ALBERTO,
  account: "u_fdb",
  email: "alberto@dondebanco.org",
  name: "Alberto",
  computer_id: "cmp_b",
  default: false,
  workspaces: ["w3"],
  online: false,
};
const PENDING = {
  account: null,
  email: null,
  name: null,
  photo: null,
  computer_id: null,
  default: false,
  workspaces: [],
  status: "pending" as const,
  online: false,
  user_code: "WDJB-MJHT",
  verification_uri_complete: "https://app.danil.ai/terminus/connect?code=WDJB-MJHT",
};

test("an engine without danil_sessions reads as null, so the window keeps the single account", async () => {
  engine({});
  const { readSessions, readWorkspaceAccount } = await sessions();
  assert.equal(await readSessions(), null);
  assert.equal(await readWorkspaceAccount("w1"), null);
});

test("the sessions split into signed-in accounts and the sign-in in progress", async () => {
  const { connectedSessions, pendingSession, defaultSession, sessionOf } = await sessions();
  const list = [ALBERTO, FUNDACION, PENDING] as never;
  assert.deepEqual(connectedSessions(list).map((s) => s.account), ["u_alberto", "u_fdb"]);
  assert.equal(pendingSession(list)?.user_code, "WDJB-MJHT");
  assert.equal(defaultSession(list)?.account, "u_alberto");
  assert.equal(sessionOf(list, "cmp_b")?.account, "u_fdb", "a session is also named by its computer");
  assert.equal(sessionOf(list, "u_nadie"), null);
  assert.equal(defaultSession([{ ...FUNDACION }])?.account, "u_fdb", "without a flagged default, the first signed-in one");
});

test("the account picker offers the signed-in accounts, the default first, and keeps a signed-out current one", async () => {
  const { accountChoices } = await sessions();
  const list = [FUNDACION, ALBERTO, PENDING];
  assert.deepEqual(
    accountChoices(list, { account: "u_fdb", email: "alberto@dondebanco.org", signed_in: true, linked: true }),
    [
      { value: "u_alberto", label: "alberto@danil.ai", signedIn: true },
      { value: "u_fdb", label: "alberto@dondebanco.org", signedIn: true },
    ],
  );
  const choices = accountChoices([ALBERTO], { account: "u_ytw", email: "alberto@yucatantechweek.mx", signed_in: false, linked: false });
  assert.deepEqual(choices.at(-1), { value: "u_ytw", label: "alberto@yucatantechweek.mx", signedIn: false });
});

test("a workspace talks as its account; signed out, as nobody", async () => {
  const { sessionForWorkspace, syncLine } = await sessions();
  const list = [ALBERTO, FUNDACION];
  assert.equal(sessionForWorkspace(list, { account: "u_fdb", email: null, signed_in: true, linked: true })?.computer_id, "cmp_b");
  assert.equal(sessionForWorkspace(list, null)?.computer_id, "cmp_a", "an engine that cannot say falls back to the default");
  assert.equal(sessionForWorkspace(list, { account: "u_ytw", email: "a@ytw.mx", signed_in: false, linked: false }), null);
  assert.equal(sessionForWorkspace([], { account: null, email: null, signed_in: false, linked: false }), null);

  assert.deepEqual(syncLine({ account: "u_fdb", email: "alberto@dondebanco.org", signed_in: true, linked: true }, list), {
    kind: "synced",
    email: "alberto@dondebanco.org",
  });
  assert.deepEqual(syncLine({ account: "u_fdb", email: null, signed_in: true, linked: true }, list), {
    kind: "synced",
    email: "alberto@dondebanco.org",
  }, "the email comes from the session when the map has none");
  assert.deepEqual(syncLine({ account: "u_fdb", email: "alberto@dondebanco.org", signed_in: true, linked: false }, list), {
    kind: "unlinked",
    email: "alberto@dondebanco.org",
  }, "signed in but not joined (workspace_id_taken) is not called synced");
  assert.deepEqual(syncLine({ account: "u_ytw", email: "a@ytw.mx", signed_in: false, linked: false }, list), { kind: "unsynced", email: "a@ytw.mx" });
  assert.deepEqual(syncLine(null, list), { kind: "unsynced", email: null });
  assert.deepEqual(syncLine({ account: null, email: null, signed_in: false, linked: false }, list), { kind: "none" }, "nobody chose an account");
});

test("the other machines of the person follow the open workspace's account, or the default session when it is of no account", async () => {
  const { railSession } = await sessions();
  const list = [ALBERTO, FUNDACION];
  assert.equal(railSession(list, { account: "u_fdb", email: null, signed_in: true, linked: true })?.computer_id, "cmp_b");
  assert.equal(railSession(list, { account: null, email: null, signed_in: false, linked: false })?.computer_id, "cmp_a", "a local workspace of no account");
  assert.equal(railSession(list, { account: "u_ytw", email: "a@ytw.mx", signed_in: false, linked: false }), null, "an account signed out here does not talk as another");
  assert.equal(railSession([], { account: null, email: null, signed_in: false, linked: false }), null, "no session at all: nobody");
});

test("adding an account starts the flow with add and opens the approval page", async () => {
  const calls = engine({
    danil_connect_start: () => ({ state: "pending", user_code: "WDJB-MJHT", verification_uri_complete: "https://app.danil.ai/terminus/connect?code=WDJB-MJHT" }),
    open_external: () => null,
  });
  const { addAccount } = await sessions();
  await addAccount();
  assert.deepEqual(calls[0], { command: "danil_connect_start", args: { add: true } });
  assert.equal(calls[1].args?.target, "https://app.danil.ai/terminus/connect?code=WDJB-MJHT");
  await addAccount(" Mac ");
  assert.deepEqual(calls[2].args, { name: "Mac", add: true });
});

test("default, sign out and the workspace's account name the account; the retired link is never called", async () => {
  const calls = engine({
    danil_set_default_account: () => [{ ...FUNDACION, default: true }, { ...ALBERTO, default: false }],
    danil_disconnect: () => ({ state: "disconnected", online: false }),
    danil_workspace_account: () => ({ account: "u_alberto", email: "alberto@danil.ai", signed_in: true, linked: true }),
  });
  const module = await sessions();
  const after = await module.setDefaultAccount("u_fdb");
  assert.equal(after[0].default, true);
  await module.signOutAccount("u_fdb");
  assert.equal((await module.readWorkspaceAccount("w3"))?.account, "u_alberto");
  assert.deepEqual(
    calls.map((c) => [c.command, c.args]),
    [
      ["danil_set_default_account", { account: "u_fdb" }],
      ["danil_disconnect", { account: "u_fdb" }],
      ["danil_workspace_account", { workspace: "w3" }],
    ],
  );
  assert.equal("setWorkspaceAccount" in module, false, "danil_workspace_set_account answers unsupported since E1: the window no longer has it");
  assert.equal(module.changeProblem({ account: "u_fdb", email: null, signed_in: true, linked: true }), null);
  assert.equal(module.changeProblem(null, new Error("x")), "failed");
});

test("the account that just signed in is the first connected one that was not there before", async () => {
  const { newSessionKey } = await sessions();
  const s = (account: string | null, status = "connected", computer_id: string | null = null) =>
    ({ account, email: null, name: null, photo: null, computer_id, default: false, workspaces: [], status, online: true }) as never;
  assert.equal(newSessionKey(["u_a"], [s("u_a")]), null, "the same account signing in again is not new");
  assert.equal(newSessionKey(["u_a"], [s("u_a"), s(null, "pending")]), null, "a pending one is not an account yet");
  assert.equal(newSessionKey(["u_a"], [s("u_a"), s("u_b")]), "u_b");
  assert.equal(newSessionKey([], [s(null, "connected", "cmp_x")]), "cmp_x", "without a person id, its computer names it");
  assert.equal(newSessionKey([], null), null);
});

test("a read failure never selects the legacy account model", async () => {
  const failure = { detail: "unauthorized" };
  engine({ danil_sessions: () => { throw failure; }, danil_workspace_account: () => { throw failure; } });
  const { readWorkspaceAccount } = await sessions();
  await assert.rejects(readWorkspaceAccount("w1"), (error) => error === failure);
  engine({ danil_workspace_account: () => ({}) });
  await assert.rejects(readWorkspaceAccount("w1"), { detail: "invalid_response" });
});

test("workspace machines come from that account's registry and refuse actions outside its membership", async () => {
  const { workspaceComputersSource } = await import("../../../../packages/features/machines/src/queries/workspace-computers.ts");
  const renamed: string[] = [];
  let fail = false;
  const source = {
    workspaces: async () => fail ? { kind: "unauthorized" as const } : { kind: "ok" as const, value: [
      { id: "w1", name: "One", projects: [], computers: ["cmp_a"] },
      { id: "w2", name: "Two", projects: [], computers: ["cmp_b"] },
    ] },
    list: async () => ({ kind: "ok" as const, value: [
      { computer_id: "cmp_a", state: "online", workspaces: ["w2"] },
      { computer_id: "cmp_b", state: "offline", workspaces: ["w1"] },
      { computer_id: "foreign", state: "online" },
    ] }),
    rename: async (id: string, name: string) => { renamed.push(id); return { kind: "ok" as const, value: { computer_id: id, name } }; },
    onRenamed: () => {},
  };
  const first = workspaceComputersSource(source, "w1");
  const second = workspaceComputersSource(source, "w2");
  assert.ok(first.rename && second.rename);
  assert.deepEqual(await first.list(), { kind: "ok", value: [{ computer_id: "cmp_a", state: "online", workspaces: ["w2"] }] });
  assert.deepEqual(await second.list(), { kind: "ok", value: [{ computer_id: "cmp_b", state: "offline", workspaces: ["w1"] }] });
  assert.equal((await first.rename("cmp_b", "No")).kind, "missing");
  await first.rename("cmp_a", "Yes");
  assert.deepEqual(renamed, ["cmp_a"]);
  fail = true;
  assert.deepEqual(await first.list(), { kind: "unauthorized" });
  assert.equal((await first.rename("cmp_a", "No")).kind, "missing", "a failed authority read revokes stale actions");
  fail = false;
  assert.equal((await workspaceComputersSource(source, "absent").list()).kind, "missing");
});

}

// Merged from danil-account.test.ts
{
/**
 * La cuenta de Danil de Desk: login por el navegador contra `identity`
 * (`danil_sign_in`, `danil_session_status`, `danil_sign_out` en Rust). Una sola
 * cuenta: no hay correos para elegir ni flujo del motor. El camino real de
 * `invoke` (`__TAURI_INTERNALS__`) con respuestas simuladas.
 */

type Call = { command: string; args: Record<string, unknown> | undefined };
type Reply = (args: Record<string, unknown> | undefined) => unknown;

function window(replies: Record<string, Reply>) {
  const calls: Call[] = [];
  (globalThis as { window?: unknown }).window = {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args?: Record<string, unknown>) => {
        calls.push({ command, args });
        const reply = replies[command];
        if (!reply) throw { what: { clave: "shell.service.command" }, detail: "command" };
        return reply(args);
      },
    },
  };
  return calls;
}

const account = () => import("../../../../packages/features/settings/src/queries/danil-account.ts");
const LEGACY = ["danil_connect_start", "danil_connect_status", "danil_connect_options", "danil_disconnect", "open_external"];

test("signing in opens the system browser from Rust and never falls back to the engine flow", async () => {
  const calls = window({ danil_sign_in: () => ({ state: "connected", account: "user_1", email: "ana@danil.ai" }) });
  const { signInWithBrowser } = await account();
  const status = await signInWithBrowser(" Mac ");
  assert.equal(status.state, "connected");
  assert.deepEqual(calls.map((c) => c.command), ["danil_sign_in"]);
});

test("while the browser is open, the current state is read and nothing else opens", async () => {
  const calls = window({ danil_sign_in: () => new Promise(() => {}), danil_session_status: () => ({ state: "disconnected" }) });
  const { signInWithBrowser } = await account();
  const status = await signInWithBrowser("");
  assert.equal(status.state, "disconnected");
  assert.ok(!calls.some((c) => LEGACY.includes(c.command)), calls.map((c) => c.command).join());
});

}

// Merged from danil-source.test.ts
{
const org: MachineInfo = { id: 'cmp_org', name: 'Servidor Acme', wakes: false, kind: 'organization', organizationId: 'org_A' };
const personal: MachineInfo = { id: 'cmp_vm', name: 'Danil VM', wakes: false, kind: 'personal' };

function fleetWith(answers: Record<string, unknown>, machines: MachineInfo[] = [personal, org]) {
  const reads: string[] = [];
  const fleet = new Fleet({ connect: () => ({}) as never });
  (fleet as unknown as { add(info: MachineInfo): void }).add = function (this: Fleet, info: MachineInfo) {
    (this as unknown as { members: Map<string, unknown> }).members.set(info.id, { info, link: { state: () => 'online' }, live: true });
  };
  fleet.read = (async (envelope: { machine: string; command: string }) => {
    reads.push(`${envelope.machine} ${envelope.command}`);
    return { machine: envelope.machine, status: 'ok', has: true, value: answers[envelope.machine], at: 0 };
  }) as Fleet['read'];
  fleet.setMachines(machines);
  return { fleet, reads };
}

test('list_workspaces answers are read tolerantly', () => {
  m2_assert.deepEqual(listedOf({ workspaces: [{ id: 'a', name: 'Acme' }, { id: 'b' }, { name: 'x' }, 3], active: 'a' }), [{ id: 'a', name: 'Acme' }, { id: 'b', name: 'b' }]);
  m2_assert.equal(listedOf(null), null);
  m2_assert.equal(listedOf({ bloqueo: {} }), null);
});

test('only the organization machine of the active organization is read, and only its answer counts', async () => {
  const { fleet, reads } = fleetWith({ cmp_org: { workspaces: [{ id: 'ws_acme', name: 'Acme' }] }, cmp_vm: { workspaces: [{ id: 'mine', name: 'Mía' }] } });
  setDanilFleet(fleet);
  m2_assert.equal(danilAvailable('org_A'), null, 'unsettled before its machine answers');
  m2_assert.deepEqual(danilMachines('org_A'), ['cmp_org']);
  await readDanil('org_A');
  m2_assert.deepEqual(reads, ['cmp_org list_workspaces'], 'a personal machine is never asked');
  m2_assert.deepEqual(danilAvailable('org_A'), [{ id: 'ws_acme', name: 'Acme' }]);
  m2_assert.equal(danilAvailable('org_B'), null);
  m2_assert.equal(danilAvailable(null), null);
  noteListing('cmp_vm', { workspaces: [{ id: 'ws_acme' }] });
  m2_assert.deepEqual(danilAvailable('org_A'), [{ id: 'ws_acme', name: 'Acme' }], 'what a personal machine lists never becomes Danil');
  setDanilFleet(null);
  m2_assert.equal(danilAvailable('org_A'), null, 'without a session nothing is Danil');
});

test('a local workspace is never Danil, so it never offers to sign in; one an organization machine lists is', async () => {
  const { fleet } = fleetWith({ cmp_org: { workspaces: [{ id: 'ws_acme', name: 'Acme' }] }, cmp_vm: { workspaces: [{ id: 'mine', name: 'Mía' }] } });
  setDanilFleet(null);
  m2_assert.equal(isDanilWorkspace('ws_acme'), false, 'without a fleet everything is local');
  setDanilFleet(fleet);
  m2_assert.equal(isDanilWorkspace('ws_acme'), false, 'unknown until its machine answers');
  await readDanil('org_A');
  noteListing('cmp_vm', { workspaces: [{ id: 'mine' }] });
  m2_assert.equal(isDanilWorkspace('ws_acme'), true);
  m2_assert.equal(isDanilWorkspace('mine'), false, 'what a personal machine lists stays local');
  m2_assert.equal(isDanilWorkspace('created_here'), false);
  setDanilFleet(null);
});

test('a context reads only the organization machine of its own organization', async () => {
  const { fleet, reads } = fleetWith({}, [
    { ...personal, context: 'a' }, { ...org, context: 'a' },
    { ...org, id: 'other-org', organizationId: 'org_B', context: 'a' },
    { ...org, id: 'other-context', organizationId: 'org_C', context: 'b' },
  ]);
  setDanilFleet(fleet);
  await readDanilContext('org_A', 'a');
  await readDanilContext('org_C', 'a');
  m2_assert.deepEqual(reads, ['cmp_org list_workspaces']);
  setDanilFleet(null);
});

test('the same machine keeps separate contextual source answers and classification', async () => {
  const reads: string[] = [];
  const fleet = new Fleet({ connect: () => ({ state: () => 'online', start() {}, close() {}, subscribe() {}, onState: () => () => {}, onEvents: () => () => {}, call: async () => ({ value: null, cached: null }) }) });
  fleet.setMachines(['a', 'b'].map(context => ({ ...org, context })));
  fleet.read = async envelope => {
    reads.push(`${envelope.machine}/${envelope.context}`);
    return {machine: envelope.machine,context: envelope.context,status:'ok',has:true,value:{workspaces:[{id: `ws_${envelope.context}`,name:`Account ${envelope.context}`}]},at:0};
  };
  setDanilFleet(fleet);
  await readDanilContext('org_A', 'b');
  m2_assert.deepEqual(reads, ['cmp_org/b']);
  m2_assert.equal(fleet.available('org_A', 'a'), null);
  m2_assert.deepEqual(fleet.available('org_A', 'b'), [{id:'ws_b',name:'Account b'}]);
  m2_assert.deepEqual(danilAvailableContext('org_A', 'b'), [{id:'ws_b',name:'Account b'}]);
  m2_assert.equal(danilAvailableContext('org_A', 'a'), null);
  m2_assert.equal(isDanilWorkspace('ws_b'),true);
  m2_assert.equal(isDanilWorkspace('ws_a'),false);
  await readDanilContext('org_A','a',true);
  noteListing('cmp_org',{workspaces:[{id:'ws_a',name:'Account a'}]},'a');
  m2_assert.deepEqual(fleet.available('org_A','b'),[{id:'ws_b',name:'Account b'}]);
  setDanilFleet(null);fleet.close();
});
}
