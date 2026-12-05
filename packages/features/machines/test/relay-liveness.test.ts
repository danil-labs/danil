import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { Fleet } from "../src/model/fleet/fleet.ts";
import { relayLink } from "../src/model/fleet/fleet-types.ts";
import type { SocketLike } from "../src/model/relay-frames.ts";
import { RelaySession } from "../src/queries/relay.ts";

/** Un WebSocket como el del navegador: `close()` pasa a CLOSING y el evento `close` llega después. */
class FakeWS implements SocketLike {
  static all: FakeWS[] = [];
  readyState = 0;
  protocol = "danil.machine-session.v1";
  sent: { type: string; id?: string }[] = [];
  closeCalls: number[] = [];
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  private fired = false;
  constructor() { FakeWS.all.push(this); }
  send(data: string) { if (this.readyState !== 1) throw new Error("send on a socket that is not open"); this.sent.push(JSON.parse(data)); }
  close(code = 1005) {
    this.closeCalls.push(code);
    if (this.readyState >= 2) return;
    this.readyState = 2;
    setTimeout(() => this.drop(code), 50);
  }
  drop(code = 1006) { if (this.fired) return; this.fired = true; this.readyState = 3; this.onclose?.({ code }); }
  open() { this.readyState = 1; this.onopen?.({}); }
  msg(frame: object) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  static live() { return FakeWS.all.filter((s) => s.readyState < 2); }
}

let tickets = 0;
const admission = async () => ({ url: "wss://connect.example/v1/machines/m1/session", ticket: `t${++tickets}`, protocol: "danil.machine-session.v1" });
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const tick = async (ms: number, step = 100) => { for (let t = 0; t < ms; t += step) { mock.timers.tick(Math.min(step, ms - t)); await flush(); } };
const session = (extra: Partial<ConstructorParameters<typeof RelaySession>[0]> = {}) =>
  new RelaySession({ endpoint: "connect.example", computerId: "m1", getAdmission: admission, random: () => 1, ...extra } as ConstructorParameters<typeof RelaySession>[0], () => new FakeWS());
/** Una sesión abierta, con `online` y estable (el backoff ya volvió a cero). */
async function online(relay: RelaySession) {
  relay.start();
  await flush();
  const ws = FakeWS.all.at(-1)!;
  ws.open();
  ws.msg({ type: "state", state: "online" });
  await tick(10_000, 1_000);
  return ws;
}

test.beforeEach(() => { FakeWS.all = []; tickets = 0; mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_700_000_000_000 }); });
test.afterEach(() => mock.timers.reset());

test("a half-open socket is declared dead within 2 × 10 s pings, and what was in flight fails with machine_lost instead of waiting", async () => {
  const relay = session();
  const ws = await online(relay);
  const links: boolean[] = [];
  relay.onLink((open) => links.push(open));
  // La red muere en silencio: ningún frame llega y el socket sigue OPEN.
  const start = Date.now();
  const action = relay.call("a1", "send_message", "w", null, {}, 60_000).then(() => "ok", (e: { code: string; detail?: string }) => `${e.code}/${e.detail}`);
  let detected = -1;
  for (let i = 0; i < 40 && detected < 0; i++) { await tick(1_000, 1_000); if (ws.closeCalls.length) detected = Date.now() - start; }
  assert.ok(detected > 0 && detected <= 30_000, `detected after ${detected} ms`);
  assert.deepEqual(ws.closeCalls, [4000]);
  assert.equal(await action, "machine_lost/link_down", "no 60 s wait on a dead socket");
  assert.deepEqual(links, [false]);
  assert.equal(relay.reconnecting(), true);
  relay.close();
});

test("a frame within the pong deadline keeps the socket", async () => {
  const relay = session();
  const ws = await online(relay);
  for (let i = 0; i < 6; i++) { await tick(10_000, 1_000); ws.msg({ type: "pong", t: Date.now() }); }
  assert.deepEqual(ws.closeCalls, []);
  assert.equal(relay.reconnecting(), false);
  relay.close();
});

test("a server close (1006) fails sent calls at once; calls made while down go out on reopen with their id", async () => {
  const relay = session();
  const first = await online(relay);
  const sent = relay.call("r1", "list_workspaces", null, null, {}, 15_000).then(() => "ok", (e: { code: string }) => e.code);
  first.drop(1006);
  assert.equal(await sent, "machine_lost");
  assert.equal(relay.reconnecting(), true);
  const queued = relay.call("r2", "list_workspaces", null, null, {}, 15_000);
  await tick(1_000);
  const second = FakeWS.all.at(-1)!;
  assert.notEqual(second, first);
  second.open();
  assert.equal(relay.reconnecting(), false);
  assert.deepEqual(second.sent.filter((m) => m.type === "call").map((m) => m.id), ["r2"], "the dropped call is not resent blindly");
  second.msg({ type: "result", id: "r2", value: { ok: true } });
  assert.deepEqual((await queued).value, { ok: true });
  relay.close();
});

test("Fleet: with the link down a read with a stored slice answers from it at once, and re-reads when the link reopens", async () => {
  const sessions: RelaySession[] = [];
  const resync: string[] = [];
  const fleet = new Fleet({ self: null, storage: null,
    connect: (info) => { const relay = session({ computerId: info.id }); sessions.push(relay); return relayLink(relay, () => relay.state()); },
    onEvents: (machine, events, gap) => { if (!events.length && gap) resync.push(machine); },
  });
  fleet.setMachines([{ id: "m1", name: "A", wakes: false }]);
  fleet.subscribeEvents();
  await flush();
  const ws = FakeWS.all[0];
  ws.open();
  ws.msg({ type: "state", state: "online" });
  await tick(10_000, 1_000);
  const envelope = { machine: "m1", workspace: null, command: "list_projects", args: {} };
  const read = fleet.read(envelope);
  await flush();
  const call = ws.sent.find((m) => m.type === "call")!;
  ws.msg({ type: "result", id: call.id, value: { projects: [1] } });
  assert.equal((await read).status, "ok");
  resync.length = 0; // el `online` de la sesión ya pidió una relectura
  ws.drop(1006);
  const started = Date.now();
  const fallback = await fleet.read(envelope);
  assert.equal(Date.now() - started, 0, "no wait for the 15 s read deadline");
  assert.deepEqual([fallback.status, fallback.has, fallback.value], ["no_answer", true, { projects: [1] }]);
  assert.deepEqual(resync, []);
  await tick(1_000);
  FakeWS.all.at(-1)!.open();
  assert.deepEqual(resync, ["m1"], "what was answered from the slice is read again once");
  fleet.close();
});

test("Fleet: with the link down a read without a stored slice waits for the reopen instead of failing", async () => {
  const fleet = new Fleet({ self: null, storage: null, connect: (info) => { const relay = session({ computerId: info.id }); return relayLink(relay, () => relay.state()); } });
  fleet.setMachines([{ id: "m1", name: "A", wakes: false }]);
  await flush();
  FakeWS.all[0].open();
  FakeWS.all[0].msg({ type: "state", state: "online" });
  await tick(10_000, 1_000);
  FakeWS.all[0].drop(1006);
  const read = fleet.read({ machine: "m1", workspace: null, command: "list_projects", args: {} });
  await tick(1_000);
  const next = FakeWS.all.at(-1)!;
  next.open();
  await flush();
  const call = next.sent.find((m) => m.type === "call")!;
  next.msg({ type: "result", id: call.id, value: { projects: [2] } });
  const slice = await read;
  assert.deepEqual([slice.status, slice.value], ["ok", { projects: [2] }]);
  fleet.close();
});

test("a handshake that never opens is closed after 10 s and the session keeps its backoff", async () => {
  const relay = session();
  relay.start();
  await flush();
  const stalled = FakeWS.all[0];
  await tick(9_900);
  assert.deepEqual(stalled.closeCalls, [], "not before the connect deadline");
  await tick(200);
  assert.equal(stalled.closeCalls.length, 1, "closed at the connect deadline");
  await tick(1_000);
  assert.equal(FakeWS.all.length, 2, "another handshake after the backoff, not a stuck CONNECTING");
  FakeWS.all[1].open();
  await tick(20_000, 1_000);
  assert.deepEqual(FakeWS.all[1].closeCalls, [], "an opened socket has no connect deadline");
  assert.equal(FakeWS.live().length, 1);
  relay.close();
});

test("kick on return: a drop while hidden reconnects at once instead of after the 30-60 s hidden backoff", async () => {
  let hidden = true;
  const relay = session({ isHidden: () => hidden });
  const first = await online(relay);
  first.drop(1006);
  hidden = false;
  await tick(1_000);
  assert.equal(FakeWS.all.length, 1, "the hidden backoff is still waiting");
  relay.kick();
  await flush();
  assert.equal(FakeWS.all.length, 2, "kick opens a new socket now");
  relay.kick();
  await flush();
  assert.equal(FakeWS.all.length, 2, "a kick while the handshake is in flight does not open another");
  relay.close();
});

test("kick on return probes an open socket: no frame in 5 s closes it and reconnects; an answer keeps it", async () => {
  const relay = session();
  const ws = await online(relay);
  relay.kick();
  assert.equal(ws.sent.at(-1)?.type, "ping", "an immediate ping");
  await tick(4_000);
  ws.msg({ type: "pong" });
  await tick(2_000);
  assert.deepEqual(ws.closeCalls, [], "answered in time");
  relay.kick();
  await tick(5_100);
  assert.deepEqual(ws.closeCalls, [4000], "silent for 5 s: dead");
  assert.equal(relay.reconnecting(), true);
  await tick(1_000);
  assert.equal(FakeWS.all.length, 2, "reconnects right away (backoff reset by a stable session)");
  relay.close();
});

test("bfcache: pause releases the socket without reconnecting, and kick reopens it with a fresh ticket", async () => {
  const relay = session();
  const ws = await online(relay);
  const sent = relay.call("a1", "list_workspaces", null, null, {}, 15_000).then(() => "ok", (e: { code: string }) => e.code);
  relay.pause();
  assert.deepEqual(ws.closeCalls, [1000]);
  assert.equal(await sent, "machine_lost");
  assert.equal(relay.reconnecting(), true);
  await tick(120_000, 1_000);
  assert.equal(FakeWS.all.length, 1, "a paused session does not reconnect on its own");
  const before = tickets;
  relay.kick();
  await flush();
  assert.equal(FakeWS.all.length, 2);
  assert.equal(tickets, before + 1, "a fresh ticket");
  FakeWS.all[1].open();
  assert.equal(relay.reconnecting(), false);
  relay.close();
});

test("bfcache: a retry() with a wake ticket also takes the session out of the pause", async () => {
  const relay = session();
  await online(relay);
  relay.pause();
  relay.retry({ url: "wss://connect.example/v1/machines/m1/session", ticket: "wake", protocol: "danil.machine-session.v1" });
  await flush();
  assert.equal(FakeWS.all.length, 2);
  relay.close();
});
