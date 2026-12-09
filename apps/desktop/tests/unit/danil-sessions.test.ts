import assert from "node:assert/strict";
import { test } from "node:test";
import m2_assert from 'node:assert/strict';
import { Fleet, type MachineInfo } from '../../../../packages/fleet/src/index.ts';
import { danilAvailable, danilAvailableContext, danilMachines, isDanilWorkspace, listedOf, noteListing, readDanil, readDanilContext, setDanilFleet } from '../../../../packages/features/machines/src/queries/danil-source.ts';

{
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
